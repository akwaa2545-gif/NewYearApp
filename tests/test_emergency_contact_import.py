import csv
import json
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from scripts import import_employee_emergency_contacts as importer


class EmergencyContactImportTests(unittest.TestCase):
    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / 'source.csv'
        self.database = self.root / 'event.sqlite'
        with closing(sqlite3.connect(self.database)) as db:
            db.execute('CREATE TABLE employees (employee_id TEXT PRIMARY KEY)')
            db.executemany('INSERT INTO employees VALUES (?)', [('0012345',), ('0012346',)])
            db.commit()

    def write_csv(self, rows):
        with self.source.open('w', encoding='utf-8-sig', newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow((
                'รหัสพนักงาน', 'ชื่อบุคคลที่ติดต่อได้ในกรณีฉุกเฉิน',
                'ความสัมพันธ์', 'เบอร์โทรผู้ติดต่อกรณีฉุกเฉิน',
            ))
            writer.writerows(rows)

    def test_preview_only_prints_counts_and_does_not_touch_database(self):
        self.write_csv([('12345', 'สมมติ', 'แม่', '0810000000')])
        result = subprocess.run([
            sys.executable, str(Path(importer.__file__)), '--source', str(self.source),
            '--sqlite-db', str(self.database),
        ], check=True, text=True, capture_output=True)
        self.assertEqual(json.loads(result.stdout), {'mode': 'dry-run', 'contacts': 1, 'blank': 0})
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute('SELECT name FROM sqlite_master WHERE type=\'table\'').fetchall(),
                             [('employees',)])

    def test_import_preserves_unicode_and_phone_text_and_skips_unmatched(self):
        self.write_csv([
            ('12345', 'สมมติ\nตัวอย่าง', 'แม่', '0810000000'),
            ('0012346', '#N/A', '-', ''),
            ('12347', 'Unmatched', 'Sibling', '+66 810000001'),
        ])
        contacts, blank = importer.read_contacts(self.source)
        self.assertEqual(blank, 1)
        expected = {'saved': 1, 'unchanged': 0, 'unmatched': 1}
        self.assertEqual(importer.import_sqlite(self.database, contacts), expected)
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute('SELECT * FROM employee_emergency_contacts').fetchall(),
                             [('0012345', 'สมมติ ตัวอย่าง', 'แม่', '0810000000')])
        self.assertEqual(importer.import_sqlite(self.database, contacts),
                         {'saved': 0, 'unchanged': 1, 'unmatched': 1})

    def test_second_import_updates_matching_contact_only(self):
        importer.import_sqlite(self.database, {
            '0012345': ('Sample', 'Sibling', '+66 810000000'),
            '0012346': ('Please preserve', '', '123456789'),
        })
        importer.import_sqlite(self.database, {'0012345': ('Sample', '', '')})
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute('SELECT * FROM employee_emergency_contacts ORDER BY employee_id').fetchall(),
                             [('0012345', 'Sample', '', ''), ('0012346', 'Please preserve', '', '123456789')])

    def test_duplicate_canonical_id_and_bad_id_rejected_without_values(self):
        for rows in (
            [('12345', 'Sample name', '', ''), ('0012345', 'Another name', '', '')],
            [('wrong ID', 'Sample name', '', '')],
        ):
            with self.subTest(rows=len(rows)):
                self.write_csv(rows)
                with self.assertRaises(importer.ContactImportError) as context:
                    importer.read_contacts(self.source)
                self.assertNotIn(rows[0][0], str(context.exception))
                self.assertNotIn('Sample name', str(context.exception))

    def test_missing_target_cannot_create_a_database(self):
        missing = self.root / 'missing.sqlite'
        with self.assertRaises(importer.ContactImportError):
            importer.import_sqlite(missing, {'0012345': ('Sample', '', '')})
        self.assertFalse(missing.exists())

    def test_write_failure_rolls_back_all_contacts(self):
        importer.import_sqlite(self.database, {'0012345': ('Original', '', '')})
        with closing(sqlite3.connect(self.database)) as db:
            db.execute("""CREATE TRIGGER reject_contact BEFORE INSERT ON employee_emergency_contacts
                          BEGIN SELECT RAISE(ABORT, 'Private contact value'); END""")
            db.commit()
        with self.assertRaises(importer.ContactImportError) as context:
            importer.import_sqlite(self.database, {
                '0012345': ('Changed', '', ''), '0012346': ('Sample', '', ''),
            })
        self.assertNotIn('Private contact value', str(context.exception))
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute('SELECT name FROM employee_emergency_contacts').fetchall(),
                             [('Original',)])


if __name__ == '__main__':
    unittest.main()
