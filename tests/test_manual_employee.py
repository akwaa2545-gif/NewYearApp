"""Manual employee creation uses isolated databases and HTTP sessions."""
import http.cookiejar
from contextlib import contextmanager
import json
from pathlib import Path
import secrets
import sqlite3
import sys
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app
from tests.temp_directory_cleanup import cleanup_test_directory


def new_employee(**changes):
    return {'employee_id': '12345', 'name': 'Test Employee', 'department': 'IT',
            'position': 'ENGINEER', 'eligible_for_draw': True, **changes}


class ManualEmployeeTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory(dir=app.ROOT / 'data')
        self.original = app.DB_PATH
        app.DB_PATH = Path(self.temp.name) / 'test.db'
        app.init_db()

    def tearDown(self):
        app.DB_PATH = self.original
        cleanup_test_directory(self.temp)

    def test_create_employee_wristband_participant_and_audit_without_checkin(self):
        result = app.add_employee(new_employee(), 'test.admin')
        self.assertEqual(result['state'], 'added')
        self.assertEqual(result['person']['employee_id'], '0012345')
        self.assertEqual(result['person']['extra']['position'], 'ENGINEER')
        self.assertIsNone(result['person']['checked_in_at'])
        self.assertTrue(result['eligible_for_draw'])
        with app.db_connection() as db:
            employee = db.execute('SELECT * FROM employees').fetchone()
            self.assertEqual(app.normalize_token(employee['qr_token']), employee['qr_token'])
            self.assertEqual(app.active_wristband(db, employee['id'])['status'], 'not_issued')
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_participants WHERE active=1').fetchone()[0], 1)
            self.assertEqual(app.get_setting('manual_lucky_participant_ids', [], db), ['0012345'])
            self.assertEqual(db.execute("SELECT COUNT(*) FROM audit_logs WHERE action='employee.created'").fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT COUNT(*) FROM event_checkins').fetchone()[0], 0)

    def test_duplicate_normalized_id_does_not_change_existing_employee(self):
        app.add_employee(new_employee(), 'admin')
        with self.assertRaisesRegex(ValueError, 'already exists'):
            app.add_employee(new_employee(employee_id='0012345', name='Overwrite'), 'admin')
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT name FROM employees').fetchone()[0], 'Test Employee')
            self.assertEqual(db.execute('SELECT COUNT(*) FROM employees').fetchone()[0], 1)

    def test_managers_are_excluded_and_cannot_be_added_through_draw_menu(self):
        for index, position in enumerate(('MANAGER I - IT', 'sr.technical manager - EE', 'Managing Director')):
            result = app.add_employee(new_employee(employee_id=f'M{index}', position=position), 'admin')
            self.assertFalse(result['eligible_for_draw'])
            with self.assertRaisesRegex(ValueError, '[Mm]anager'):
                app.add_lucky_participant(f'M{index}', 'admin')
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_participants WHERE active=1').fetchone()[0], 0)

    def test_explicit_nonparticipant_stays_out_but_can_check_in(self):
        result = app.add_employee(new_employee(eligible_for_draw=False), 'admin')
        self.assertFalse(result['eligible_for_draw'])
        with app.db_connection() as db:
            token = db.execute('SELECT qr_token FROM employees').fetchone()[0]
        self.assertEqual(app.scan_action(token, 'checkin', 'staff')[1], 'done')
        self.assertEqual(app.get_stats()['eligible'], 0)

    def test_validation_rejects_malformed_values_without_writes(self):
        invalid = [None, [], {'employee_id': '123'}, new_employee(employee_id=''),
                   new_employee(employee_id='1 2'), new_employee(employee_id='x' * 51),
                   new_employee(employee_id=123), new_employee(employee_id='a\x00b'),
                   new_employee(name=''), new_employee(name='x' * 201), new_employee(name=[]),
                   new_employee(name='Test\nName'), new_employee(position=''),
                   new_employee(position='x' * 201), new_employee(position={}),
                   new_employee(department=3), new_employee(department='x' * 201),
                   new_employee(eligible_for_draw='false'), new_employee(eligible_for_draw=1)]
        for data in invalid:
            with self.subTest(data=data), self.assertRaises(ValueError):
                app.add_employee(data, 'admin')
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM employees').fetchone()[0], 0)

    def test_limit_and_failure_leave_no_partial_employee(self):
        with patch.object(app, 'MAX_EMPLOYEES', 0), self.assertRaisesRegex(ValueError, 'limit'):
            app.add_employee(new_employee(), 'admin')
        with patch.object(app, 'audit', side_effect=RuntimeError('audit failed')):
            with self.assertRaisesRegex(RuntimeError, 'audit failed'):
                app.add_employee(new_employee(), 'admin')
        with app.db_connection() as db:
            for table in ('employees', 'wristbands', 'lucky_draw_participants'):
                self.assertEqual(db.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0], 0)

    def test_creation_preserves_legacy_draw_eligibility(self):
        app.import_employees([('OLD1', 'Existing Person', 'Ops')], 'admin')
        with app.db_connection() as db:
            token = db.execute('SELECT qr_token FROM employees').fetchone()[0]
        app.scan_action(token, 'checkin', 'staff')
        self.assertEqual(app.get_stats()['eligible'], 1)
        app.add_employee(new_employee(eligible_for_draw=False), 'admin')
        self.assertEqual(app.get_stats()['eligible'], 1)
        with app.db_connection() as db:
            self.assertEqual(db.execute("SELECT name FROM employees WHERE employee_id='OLD1'").fetchone()[0], 'Existing Person')

    def test_default_draw_choice_optional_department_and_legacy_manager_exclusion(self):
        app.import_employees([('OLD1', 'Existing Manager', 'Ops')], 'admin')
        with app.db_connection() as db:
            db.execute('UPDATE employees SET extra_json=?', (json.dumps({'position': 'MANAGER I - IT'}),))
            old_id = db.execute('SELECT id FROM employees').fetchone()[0]
            db.execute('INSERT INTO lucky_draw_participants (employee_id,active,added_at) VALUES (?,1,?)',
                       (old_id, app.now()))
            app.set_setting(db, 'manual_lucky_participant_ids', ['OLD1'], 'admin')
        result = app.add_employee({'employee_id': 'NEW', 'name': 'New Person', 'position': 'Engineer'}, 'admin')
        self.assertTrue(result['eligible_for_draw'])
        self.assertEqual(result['person']['department'], '')
        with app.db_connection() as db:
            active = {r[0] for r in db.execute('SELECT e.employee_id FROM employees e JOIN lucky_draw_participants p ON p.employee_id=e.id WHERE p.active=1')}
            self.assertEqual(active, {'NEW'})
            self.assertEqual(app.get_setting('manual_lucky_participant_ids', [], db), ['NEW'])

    def test_json_reload_preserves_new_employee_and_eligible_participation(self):
        app.import_employees([('OLD1', 'Original', 'Ops')], 'admin')
        with app.db_connection() as db:
            app.set_setting(db, 'lucky_participants_configured', True, 'admin')
        app.add_employee(new_employee(), 'admin')
        app.add_employee(new_employee(employee_id='NEW2', eligible_for_draw=False), 'admin')
        source = Path(self.temp.name) / 'employees.json'
        source.write_text(json.dumps({'employees': [dict(employee_id='OLD1', name='Original', eligible_for_draw=False)]}), encoding='utf-8')
        app.seed_employees_from_json(source)
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM employees').fetchone()[0], 3)
            active = {r[0] for r in db.execute('SELECT e.employee_id FROM employees e JOIN lucky_draw_participants p ON p.employee_id=e.id WHERE p.active=1')}
            self.assertEqual(active, {'0012345'})

    def test_creation_works_with_hosted_sqlite_adapter(self):
        from cloudflare.sqlite_adapter import SQLiteConnection, TransactionState
        from tests.test_cloudflare_sqlite_adapter import FakeSQL
        sql = FakeSQL()
        self.addCleanup(sql.database.close)
        transaction = TransactionState()
        @contextmanager
        def connection():
            db = SQLiteConnection(sql, transaction_state=transaction)
            db.row_factory = sqlite3.Row
            try:
                yield db
            finally:
                db.close()
        with patch.object(app, 'db_connection', connection):
            app.init_db()
            result = app.add_employee(new_employee(), 'admin')
            self.assertEqual(result['person']['employee_id'], '0012345')
            self.assertTrue(result['eligible_for_draw'])
        self.assertLessEqual(max(sql.parameter_counts), 100)
        self.assertFalse(transaction.rollback_requested)


class ManualEmployeeAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = TemporaryDirectory(dir=app.ROOT / 'data')
        cls.original = app.DB_PATH
        app.DB_PATH = Path(cls.temp.name) / 'web.db'
        def credential(password, salt):
            return {'salt': salt, 'hash': app.password_hash(password, salt)}
        config = {'event_name': 'Test', 'secret': '12' * 32,
                  'admin_password': credential('test-admin', 'ab' * 16),
                  'staff_password': credential('test-staff', 'cd' * 16)}
        cls.server = app.make_server('127.0.0.1', 0, config)
        cls.base = f'http://127.0.0.1:{cls.server.server_port}'
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=5)
        app.DB_PATH = cls.original
        cleanup_test_directory(cls.temp)

    def session(self):
        return build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def request(self, client, path, data, csrf=None):
        headers = {'Content-Type': 'application/json'}
        if csrf:
            headers['X-CSRF-Token'] = csrf
        request = Request(self.base + path, data=json.dumps(data).encode(), headers=headers)
        try:
            response = client.open(request)
        except HTTPError as error:
            response = error
        with response:
            return response.code, json.loads(response.read())

    def test_admin_only_csrf_creation_duplicate_and_lookup(self):
        self.assertEqual(self.request(self.session(), '/api/admin/employees', new_employee())[0], 401)
        staff = self.session()
        _, profile = self.request(staff, '/api/login', {'password': 'test-staff'})
        self.assertEqual(self.request(staff, '/api/admin/employees', new_employee(), profile['csrf'])[0], 403)
        admin = self.session()
        _, profile = self.request(admin, '/api/login', {'password': 'test-admin'})
        self.assertEqual(self.request(admin, '/api/admin/employees', new_employee())[0], 403)
        code, result = self.request(admin, '/api/admin/employees', new_employee(), profile['csrf'])
        self.assertEqual(code, 201)
        self.assertEqual(result['person']['employee_id'], '0012345')
        self.assertTrue(result['eligible_for_draw'])
        self.assertEqual(self.request(admin, '/api/admin/employees', new_employee(), profile['csrf'])[0], 400)
        code, result = self.request(admin, '/api/lookup', {'employee_id': '12345'}, profile['csrf'])
        self.assertEqual(code, 200)
        self.assertEqual(result['person']['name'], 'Test Employee')
        self.assertIsNone(result['person']['checked_in_at'])

    def test_event_details_update_is_admin_only_and_visible_during_staff_lookup(self):
        path = '/api/admin/employees/event-details'
        payload = {'employees': [
            {'employee_id': '7654321', 'shift': ' B ', 'car_route': '????',
             'vehicle_registration': '30-1234', 'pickup_point': '#N/A'},
            {'employee_id': '7654322', 'shift': 'Day'},
        ]}
        staff, admin = self.session(), self.session()
        _, staff_profile = self.request(staff, '/api/login', {'password': 'test-staff'})
        _, admin_profile = self.request(admin, '/api/login', {'password': 'test-admin'})
        self.assertEqual(self.request(staff, path, payload, staff_profile['csrf'])[0], 403)
        self.assertEqual(self.request(admin, path, payload)[0], 403)
        self.assertEqual(self.request(admin, '/api/admin/employees', new_employee(employee_id='7654321'),
                                      admin_profile['csrf'])[0], 201)
        status, result = self.request(admin, path, payload, admin_profile['csrf'])
        self.assertEqual(status, 200)
        self.assertEqual(result, {'updated': 1, 'unchanged': 0, 'missing': 1})
        self.assertEqual(self.request(admin, path, payload, admin_profile['csrf'])[1],
                         {'updated': 0, 'unchanged': 1, 'missing': 1})
        _, found = self.request(staff, '/api/lookup', {'employee_id': '7654321'}, staff_profile['csrf'])
        self.assertEqual(found['person']['name'], 'Test Employee')
        self.assertEqual(found['person']['department'], 'IT')
        self.assertEqual(found['person']['extra']['position'], 'ENGINEER')
        self.assertIsNone(found['person']['checked_in_at'])
        self.assertEqual(found['person']['extra']['event_details'], {
            'shift': 'B', 'car_route': 'N/A', 'vehicle_registration': '30-1234', 'pickup_point': 'N/A',
        })
        self.assertEqual(self.request(staff, '/api/lookup', {'employee_id': '7654322'}, staff_profile['csrf'])[0], 404)
        payload['employees'][0]['emergency_phone'] = '0000000000'
        self.assertEqual(self.request(admin, path, payload, admin_profile['csrf'])[0], 400)

    def test_emergency_contact_is_available_to_scanners_with_an_automatic_session(self):
        route = '/api/employees/emergency-contact'
        path = route + '?employee_id=7654323'
        contact = {'name': 'Sample Contact', 'relationship': 'Parent', 'phone': '0800000000'}
        admin, staff, public_staff = self.session(), self.session(), self.session()
        _, admin_profile = self.request(admin, '/api/login', {'password': 'test-admin'})
        _, staff_profile = self.request(staff, '/api/login', {'password': 'test-staff'})
        with patch.dict('os.environ', {'PARTY_OPEN_STAFF': '1'}):
            status, public_profile = self.request(public_staff, '/api/staff-session', {})
        self.assertEqual(status, 200)
        accounts = {}
        for role in ('checkin_staff', 'verification_staff', 'lucky_draw_operator'):
            username = 'contact-' + role.replace('_', '-')
            password = secrets.token_urlsafe(24)
            app.create_user({'username': username, 'display_name': 'Sample Account',
                             'role': role, 'password': password}, 'test.admin')
            client = self.session()
            status, profile = self.request(client, '/api/login', {'username': username, 'password': password})
            self.assertEqual(status, 200)
            accounts[role] = (client, profile)

        def get(client, relative_path):
            try:
                response = client.open(self.base + relative_path, timeout=5)
            except HTTPError as error:
                response = error
            with response:
                return response.code, json.loads(response.read()), response.headers.get('Cache-Control')

        self.assertEqual(get(admin, path)[:2], (200, {'contact': None}))
        self.assertEqual(self.request(admin, '/api/admin/employees', new_employee(employee_id='7654323'),
                                      admin_profile['csrf'])[0], 201)
        with app.db_connection() as db:
            db.execute('''CREATE TABLE employee_emergency_contacts (
                employee_id TEXT PRIMARY KEY, name TEXT, relationship TEXT, phone TEXT)''')
            db.execute('INSERT INTO employee_emergency_contacts VALUES (?,?,?,?)',
                       ('7654323', *contact.values()))
            db.execute('INSERT INTO employee_emergency_contacts VALUES (?,?,?,?)',
                       ('7654324', *contact.values()))

        for client, expected in ((self.session(), 401), (accounts['verification_staff'][0], 403),
                                 (accounts['lucky_draw_operator'][0], 403)):
            code, result, cache = get(client, path)
            self.assertEqual(code, expected)
            self.assertNotIn('contact', result)
            self.assertEqual(cache, 'no-store')
        checkin, checkin_profile = accounts['checkin_staff']
        for client in (admin, checkin, staff, public_staff):
            self.assertEqual(get(client, path), (200, {'contact': contact}, 'no-store'))
        self.assertEqual(get(public_staff, route + '?employee_id=7654324')[:2], (200, {'contact': None}))
        invalid_queries = ('', '?employee_id=123', '?employee_id=7654323&employee_id=7654324',
                           '?employee_id=%D9%A7765432', '?employee_id=7654323&other=')
        for query in invalid_queries:
            with self.subTest(query=query):
                self.assertEqual(get(public_staff, route + query)[0], 400)
        for client, profile in ((staff, staff_profile), (admin, admin_profile), (checkin, checkin_profile),
                                (public_staff, public_profile)):
            code, result = self.request(client, '/api/lookup', {'employee_id': '7654323'}, profile['csrf'])
            self.assertEqual(code, 200)
            self.assertNotIn('contact', result['person'])
            self.assertNotIn(contact['phone'], json.dumps(result))
        self.assertEqual(self.request(checkin, '/api/logout', {}, checkin_profile['csrf'])[0], 200)
        self.assertEqual(get(checkin, path)[0], 401)

    def test_open_staff_contact_session_ends_on_logout(self):
        path = '/api/employees/emergency-contact?employee_id=0000001'
        jar = http.cookiejar.CookieJar()
        client = build_opener(HTTPCookieProcessor(jar))

        def get(relative_path, headers=None):
            request = Request(self.base + relative_path, headers=headers or {})
            try:
                response = client.open(request, timeout=5)
            except HTTPError as error:
                response = error
            with response:
                return response.code, json.loads(response.read())

        with patch.dict('os.environ', {'PARTY_OPEN_STAFF': '1'}):
            status, public = self.request(client, '/api/staff-session', {})
        self.assertEqual(status, 200)
        self.assertEqual(public['role'], 'staff')
        self.assertEqual(get('/api/me')[1]['role'], 'staff')
        self.assertEqual(get(path), (200, {'contact': None}))

        cookie = next(item for item in jar if item.name == 'party_session')
        self.assertEqual(self.request(client, '/api/logout', {}, public['csrf'])[0], 200)
        previous_cookie = {'Cookie': f'{cookie.name}={cookie.value}'}
        self.assertFalse(get('/api/me', previous_cookie)[1]['authenticated'])
        self.assertEqual(get(path, previous_cookie)[0], 401)


if __name__ == '__main__':
    unittest.main()
