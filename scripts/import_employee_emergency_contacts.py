"""Import emergency contacts into a private table outside the attendance replica.

Dry-run validates the CSV and prints counts. Use --commit and an existing SQLite
file or supply the SQL Server connection over stdin with --connection-stdin.
"""
from __future__ import annotations

import argparse
from contextlib import closing
import csv
import json
from pathlib import Path
import re
import sqlite3
import sys

if __package__ in (None, ''):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from eventdesk_storage.schema import validate_schema


HEADERS = (
    'รหัสพนักงาน', 'ชื่อบุคคลที่ติดต่อได้ในกรณีฉุกเฉิน',
    'ความสัมพันธ์', 'เบอร์โทรผู้ติดต่อกรณีฉุกเฉิน',
)
PLACEHOLDERS = frozenset(('', '#N/A', 'N/A', 'NA', 'NULL', '-', '--', '0', '?'))
MAX_SOURCE_BYTES = 16 * 1024 * 1024
MAX_FIELD_LENGTH = 160


class ContactImportError(ValueError):
    pass


def _contact_text(value):
    value = re.sub(r'[\t\r\n]+', ' ', value).strip()
    if value.upper() in PLACEHOLDERS:
        return ''
    if len(value.encode('utf-16-le')) // 2 > MAX_FIELD_LENGTH or re.search(r'[\x00-\x1f\x7f]', value):
        raise ContactImportError('The CSV contains an invalid contact field.')
    return value


def read_contacts(source):
    contacts = {}
    seen = set()
    blank = 0
    try:
        if source.stat().st_size > MAX_SOURCE_BYTES:
            raise ContactImportError('The contact CSV is too large.')
        with source.open(encoding='utf-8-sig', newline='') as stream:
            reader = csv.DictReader(stream, strict=True)
            headers = reader.fieldnames or []
            if not set(HEADERS) <= set(headers) or len(headers) != len(set(headers)):
                raise ContactImportError('The CSV needs the employee ID and all three emergency contact columns.')
            for row in reader:
                if None in row or any(row[field] is None for field in HEADERS):
                    raise ContactImportError('The CSV contains an incomplete row.')
                details = tuple(_contact_text(row[field]) for field in HEADERS[1:])
                employee_id = row[HEADERS[0]].strip()
                if employee_id or any(details):
                    if not re.fullmatch(r'[0-9]{1,7}', employee_id):
                        raise ContactImportError('The CSV contains an invalid employee ID.')
                    employee_id = employee_id.zfill(7)
                    if employee_id in seen:
                        raise ContactImportError('The CSV contains a duplicate employee ID.')
                    seen.add(employee_id)
                if any(details):
                    contacts[employee_id] = details
                else:
                    blank += 1
    except (OSError, UnicodeError, csv.Error):
        raise ContactImportError('Cannot read the contact CSV as UTF-8.') from None
    return contacts, blank


def _save_contacts(cursor, contacts, *, employees, target):
    available = {row[0] for row in cursor.execute(f'SELECT employee_id FROM {employees}')}
    previous = {row[0]: tuple(row[1:]) for row in
                cursor.execute(f'SELECT employee_id, name, relationship, phone FROM {target}')}
    saved = unchanged = unmatched = 0
    for employee_id, details in contacts.items():
        if employee_id not in available:
            unmatched += 1
        elif details == previous.get(employee_id):
            unchanged += 1
        else:
            if employee_id in previous:
                cursor.execute(f'UPDATE {target} SET name=?, relationship=?, phone=? WHERE employee_id=?',
                               (*details, employee_id))
            else:
                cursor.execute(f'INSERT INTO {target} (name, relationship, phone, employee_id) VALUES (?,?,?,?)',
                               (*details, employee_id))
            saved += 1
    return {'saved': saved, 'unchanged': unchanged, 'unmatched': unmatched}


def import_sqlite(database, contacts):
    uri = database.resolve().as_uri() + '?mode=rw'
    try:
        with closing(sqlite3.connect(uri, uri=True, timeout=15)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('''CREATE TABLE IF NOT EXISTS employee_emergency_contacts (
                employee_id TEXT NOT NULL PRIMARY KEY,
                name TEXT NOT NULL, relationship TEXT NOT NULL, phone TEXT NOT NULL)''')
            return _save_contacts(db.cursor(), contacts, employees='employees',
                                  target='employee_emergency_contacts')
    except sqlite3.Error:
        raise ContactImportError('The SQLite contact import could not be committed.') from None


def import_sql_server(connection_string, schema, contacts):
    try:
        import pyodbc
    except ImportError:
        raise ContactImportError('Install the SQL Server dependencies before importing.') from None

    schema = validate_schema(schema)
    target = f'[{schema}].[employee_emergency_contacts]'
    try:
        with closing(pyodbc.connect(connection_string, autocommit=False, timeout=5)) as db:
            db.timeout = 15
            with closing(db.cursor()) as cursor:
                lock = cursor.execute(
                    "DECLARE @result INT; EXEC @result=sys.sp_getapplock @Resource=?,"
                    " @LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=15000; SELECT @result",
                    ('eventdesk:' + schema,)).fetchone()
                if not lock or lock[0] < 0:
                    raise ContactImportError('The SQL event database is busy.')
                cursor.execute(f"""IF OBJECT_ID(N'{target}', N'U') IS NULL
                    CREATE TABLE {target} (
                        employee_id NVARCHAR(128) COLLATE Latin1_General_100_BIN2 NOT NULL PRIMARY KEY,
                        name NVARCHAR({MAX_FIELD_LENGTH}) NOT NULL,
                        relationship NVARCHAR({MAX_FIELD_LENGTH}) NOT NULL,
                        phone NVARCHAR({MAX_FIELD_LENGTH}) NOT NULL)""")
                result = _save_contacts(cursor, contacts, employees=f'[{schema}].[employees]', target=target)
            db.commit()
            return result
    except pyodbc.Error:
        raise ContactImportError('The SQL Server contact import could not be committed.') from None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    target = parser.add_mutually_exclusive_group()
    target.add_argument('--sqlite-db', type=Path)
    target.add_argument('--connection-stdin', action='store_true')
    parser.add_argument('--schema', default='eventdesk')
    parser.add_argument('--commit', action='store_true')
    options = parser.parse_args(argv)
    try:
        contacts, blank = read_contacts(options.source)
        result = {'mode': 'dry-run', 'contacts': len(contacts), 'blank': blank}
        if options.commit:
            if options.sqlite_db:
                saved = import_sqlite(options.sqlite_db, contacts)
            elif options.connection_stdin:
                validate_schema(options.schema)
                data = sys.stdin.buffer.read(65537)
                if len(data) > 65536 or not (connection := data.decode('utf-8').strip()):
                    raise ContactImportError('Invalid protected SQL connection input.')
                saved = import_sql_server(connection, options.schema, contacts)
            else:
                raise ContactImportError('Choose --sqlite-db or --connection-stdin with --commit.')
            result = {**result, **saved, 'mode': 'committed'}
        print(json.dumps(result, sort_keys=True))
    except (ValueError, OSError) as error:
        message = str(error) if isinstance(error, ContactImportError) else 'Invalid import input.'
        print(json.dumps({'error': message}), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
