"""Verify deployment artifacts contain only runtime code and public assets."""
import base64
import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
import zipfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cloudflare.build_bundle import CHUNK_BYTES, build_bundle


class BuildBundleTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / 'project'
        self.output = self.root / 'data' / 'cloudflare-deploy'
        (self.root / 'cloudflare').mkdir(parents=True)
        (self.root / 'static' / 'assets').mkdir(parents=True)
        (self.root / 'data').mkdir()
        (self.root / 'app.py').write_text('RUNTIME = True\n', encoding='utf-8')
        (self.root / 'cloudflare' / 'worker.py').write_text('ENTRYPOINT = True\n', encoding='utf-8')
        for name in ('__init__.py', 'crypto_compat.py', 'handler_adapter.py',
                     'hosted_storage.py', 'qr_image.py', 'sqlite_adapter.py',
                     'event_primary.py', 'event_runtime.py', 'event_policy.py', 'replica.py', 'sql_online.py',
                     'read_proxy.py', 'direct_api.py'):
            (self.root / 'cloudflare' / name).write_text('RUNTIME_ADAPTER = True\n', encoding='utf-8')
        metadata = self.root / 'eventdesk_storage'
        metadata.mkdir()
        (metadata / '__init__.py').write_text('METADATA_ONLY = True\n')
        (metadata / 'schema.py').write_text('TABLES = {}\n')
        (metadata / 'table_catalog.json').write_text('{}')
        (metadata / 'connection.py').write_text('PRIVATE_SQL_DRIVER = True\n')
        (self.root / 'static' / 'index.html').write_text('<h1>Public app</h1>', encoding='utf-8')
        self.picture = bytes(range(256)) * ((CHUNK_BYTES // 256) + 2)
        (self.root / 'static' / 'assets' / 'photo.png').write_bytes(self.picture)
        self.packages = {}
        for name in ('qrcode', 'openpyxl', 'et_xmlfile'):
            folder = Path(temporary.name) / 'dependencies' / name
            folder.mkdir(parents=True)
            (folder / '__init__.py').write_text('PACKAGE = True\n', encoding='utf-8')
            (folder / 'native.pyd').write_bytes(b'not-python')
            (folder / '__pycache__').mkdir()
            (folder / '__pycache__' / '__init__.pyc').write_bytes(b'bytecode')
            self.packages[name] = folder

    def build(self):
        return build_bundle(self.root, self.output, self.packages)

    def test_modules_and_vendor_exclude_private_state_and_native_libraries(self):
        secret = 'private-employee-and-password-marker'
        (self.root / 'data' / 'config.json').write_text(secret)
        (self.root / 'data' / 'employees.json').write_text(secret)
        (self.root / 'data' / 'local-credentials.txt').write_text(secret)
        (self.root / 'cloudflare' / 'credentials.py').write_text(secret)
        result = self.build()
        self.assertEqual(set(result['modules']), {'worker.py', 'app.py', 'vendor.zip'})
        self.assertEqual((self.output / 'worker.py').read_text(), 'ENTRYPOINT = True\n')
        self.assertEqual((self.output / 'app.py').read_text(), 'RUNTIME = True\n')
        with zipfile.ZipFile(self.output / 'vendor.zip') as archive:
            names = set(archive.namelist())
            self.assertIn('cloudflare/crypto_compat.py', names)
            self.assertIn('qrcode/__init__.py', names)
            self.assertIn('openpyxl/__init__.py', names)
            self.assertIn('et_xmlfile/__init__.py', names)
            self.assertTrue(all(name.endswith('.py') or name == 'eventdesk_storage/table_catalog.json' for name in names))
            self.assertNotIn('cloudflare/worker.py', names)
            self.assertNotIn('cloudflare/credentials.py', names)
            self.assertIn('cloudflare/event_runtime.py', names)
            self.assertIn('cloudflare/sql_online.py', names)
            self.assertIn('cloudflare/read_proxy.py', names)
            self.assertIn('cloudflare/direct_api.py', names)
            self.assertIn('eventdesk_storage/table_catalog.json', names)
            self.assertNotIn('eventdesk_storage/connection.py', names)
            self.assertFalse(any(secret.encode() in archive.read(name) for name in names))

    def test_asset_chunks_reconstruct_public_binary_and_use_cloudflare_keys(self):
        result = self.build()
        manifest = json.loads((self.output / 'static-manifest.json').read_text())
        image = manifest['assets/photo.png']
        digest = hashlib.sha256(self.picture).hexdigest()
        self.assertEqual(image['keys'], [digest + ':0', digest + ':1'])
        self.assertEqual(image['size'], len(self.picture))
        self.assertEqual(image['type'], 'image/png')
        chunks = {item['key']: self.output / item['file'] for item in result['asset_chunks']}
        self.assertEqual(b''.join(chunks[key].read_bytes() for key in image['keys']), self.picture)
        self.assertTrue(all(':' not in path.name for path in chunks.values()))
        self.assertTrue(all(path.stat().st_size <= CHUNK_BYTES for path in chunks.values()))
        self.assertEqual(set(manifest), {'index.html', 'assets/photo.png'})

    def test_existing_migration_artifacts_are_preserved_and_build_is_repeatable(self):
        self.output.mkdir(parents=True)
        snapshot = self.output / 'migration-snapshot.sqlite3'
        snapshot.write_bytes(b'keep-private-snapshot')
        self.build()
        vendor = (self.output / 'vendor.zip').read_bytes()
        manifest = (self.output / 'static-manifest.json').read_bytes()
        self.build()
        self.assertEqual(snapshot.read_bytes(), b'keep-private-snapshot')
        self.assertEqual((self.output / 'vendor.zip').read_bytes(), vendor)
        self.assertEqual((self.output / 'static-manifest.json').read_bytes(), manifest)

    def test_large_manifest_builds_free_plan_bindings_and_reconstructs_asset_map(self):
        for number in range(130):
            asset = self.root / 'static' / 'assets' / f'sample-{number}.png'
            asset.write_bytes(f'public fixture {number}'.encode())
        manifest = self.build()['static_manifest']
        bindings = json.loads((self.output / 'static-manifest-bindings.json').read_text())
        self.assertEqual(set(bindings), {'STATIC_MANIFEST', 'STATIC_MANIFEST_CONTINUATION'})
        self.assertTrue(all(len(value.encode('ascii')) <= 5120 for value in bindings.values()))
        encoded = bindings['STATIC_MANIFEST'] + bindings['STATIC_MANIFEST_CONTINUATION']
        self.assertEqual(json.loads(zlib.decompress(base64.b64decode(encoded[5:]))), manifest)
        self.assertEqual((self.output / 'static-manifest-binding.txt').read_text(), encoded)

    def test_small_manifest_uses_only_the_original_binding(self):
        self.build()
        bindings = json.loads((self.output / 'static-manifest-bindings.json').read_text())
        self.assertEqual(bindings, {'STATIC_MANIFEST': (self.output / 'static-manifest-binding.txt').read_text()})

    def test_projector_assets_are_required_and_have_portable_mime_types(self):
        static = self.root / 'static'
        (static / 'projector.html').write_text('<title>Projector</title>', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'Missing required projector assets: projector-audio.js'):
            self.build()
        expected = {
            'projector-audio.js': 'text/javascript; charset=utf-8',
            'projector-energy.js': 'text/javascript; charset=utf-8',
            'assets/ceremony-hall.webp': 'image/webp',
            'assets/ceremony-fireworks.mp4': 'video/mp4',
            'assets/ceremony-medal.svg': 'image/svg+xml',
            'assets/ceremony-podium.webp': 'image/webp',
            'assets/overview-podium.webp': 'image/webp',
            'weighted-wheel.js': 'text/javascript; charset=utf-8',
            'plinko-board.js': 'text/javascript; charset=utf-8',
            'plinko-stage.js': 'text/javascript; charset=utf-8',
            'plinko.css': 'text/css',
            'plinko-stage.css': 'text/css',
            'lucky-spin-board.js': 'text/javascript; charset=utf-8',
            'saikoro.css': 'text/css',
            'assets/saikoro-cabinet.svg': 'image/svg+xml',
            'assets/lucky-spin-lever.svg': 'image/svg+xml',
            'assets/lucky-wheel-cabinet.png': 'image/png',
            'assets/lucky-doors-cabinet.png': 'image/png',
            'ceremony.css': 'text/css',
            'assets/prize-rank-ribbon.png': 'image/png',
            'assets/md-best-prize-medal.png': 'image/png',
            'assets/tokin-projector-logo.png': 'image/png',
            'assets/nameplate/cinzel-variable.ttf': 'font/ttf',
            'assets/nameplate/pridi-semibold.ttf': 'font/ttf',
            'assets/audio/festival-loop.wav': 'audio/wav',
            'assets/audio/slot-machine-random-wheel.wav': 'audio/wav',
            'assets/audio/payout-award-ding.wav': 'audio/wav',
            'assets/audio/victory.wav': 'audio/wav',
            'assets/audio/lucky-spin-lever.wav': 'audio/wav',
            'assets/audio/lucky-spin-brake.wav': 'audio/wav',
            'assets/audio/lucky-wheel-tick.wav': 'audio/wav',
            'assets/audio/plinko-peg.wav': 'audio/wav',
        }
        for key in expected:
            path = static / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(key.encode())
        manifest = self.build()['static_manifest']
        self.assertEqual({key: manifest[key]['type'] for key in expected}, expected)
        font = static / 'fonts/chuck-noon.ttf'
        font.parent.mkdir()
        font.write_bytes(b'test font')
        self.assertEqual(self.build()['static_manifest']['fonts/chuck-noon.ttf']['type'], 'font/ttf')

    def test_output_cannot_be_written_into_public_static_files(self):
        with self.assertRaisesRegex(ValueError, 'static'):
            build_bundle(self.root, self.root / 'static' / 'deployment', self.packages)

    def test_checkin_chime_is_bundled_as_mpeg_audio(self):
        path = 'assets/audio/checkin-success.mp3'
        audio = self.root / 'static' / path
        audio.parent.mkdir()
        content = b'ID3-test-audio'
        audio.write_bytes(content)
        result = self.build()
        entry = result['static_manifest'][path]
        self.assertEqual(entry['type'], 'audio/mpeg')
        chunks = {item['key']: self.output / item['file'] for item in result['asset_chunks']}
        self.assertEqual(b''.join(chunks[key].read_bytes() for key in entry['keys']), content)


if __name__ == '__main__':
    unittest.main()
