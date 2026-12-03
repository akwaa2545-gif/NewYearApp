from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import http.cookiejar
import json
from pathlib import Path
import random
import sqlite3
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

import app
from tests.temp_directory_cleanup import cleanup_test_directory
from tests.test_app import test_config as fixture_config


class PlinkoDrawTests(unittest.TestCase):
    def setUp(self):
        self.temp = TemporaryDirectory(dir=app.ROOT / 'data')
        self.addCleanup(cleanup_test_directory, self.temp)
        database = patch.object(app, 'DB_PATH', Path(self.temp.name) / 'test.db')
        database.start()
        self.addCleanup(database.stop)
        app.init_db()
        self.gift = app.save_prize({'name': 'Special Gift from MD'}, 'test')['id']
        self.motorcycle = app.save_prize({'name': 'Yamaha Grand Filano Hybrid 2026 Motorcycle'}, 'test')['id']
        for name in [f'Fixture reward {i}' for i in range(2, 10)]:
            app.save_prize({'name': name}, 'test')
        self.watch = app.save_prize({'name': 'Apple Watch Series 12 GPS'}, 'test')['id']

    def employees(self, *ids):
        app.import_employees([(code, f'Synthetic {index}', 'Rehearsal')
                              for index, code in enumerate(ids)], 'test')

    def check_in(self, *ids):
        with app.db_connection() as db:
            tokens = [db.execute('SELECT qr_token FROM employees WHERE employee_id=?', (code,)).fetchone()[0]
                      for code in ids]
        for token in tokens:
            self.assertEqual(app.scan_action(token, 'checkin', 'test')[1], 'done')

    def start(self):
        return app.start_plinko_draw(self.gift, 'test')['draw']

    def drop(self, draw):
        return app.drop_plinko_digit(draw['id'], draw['round'], 'test')['draw']

    def test_no_checked_in_employee_and_other_reward_unaffected(self):
        self.employees('0100000')
        self.assertEqual(app.get_plinko_state()['eligible_count'], 0)
        with self.assertRaises(app.PlinkoDrawError) as error:
            self.start()
        self.assertEqual(error.exception.code, 'no_eligible')
        with self.assertRaises(app.PlinkoDrawError):
            app.start_plinko_draw(self.watch, 'test')
        self.check_in('0100000')
        self.assertEqual(app.draw_configured_prize(self.watch, 'test')[1], 'drawn')
        self.assertEqual(app.draw_configured_prize(self.gift, 'test')[1], 'plinko_required')

    def test_explicit_assignment_survives_rename_and_order_change(self):
        self.assertEqual(app.get_plinko_state()['prize_id'], self.gift)
        app.update_settings({'arcade_game_assignments': {'plinko': self.gift}}, 'admin')
        app.save_prize({'id': self.gift, 'name': 'Renamed MD award'}, 'test')
        with app.db_connection() as db:
            app.set_setting(db, 'reward_order', [self.watch, self.gift], 'test')
        self.assertEqual(app.get_projector_state()['plinko_prize_id'], self.gift)
        with self.assertRaises(ValueError):
            app.update_settings({'arcade_game_assignments': {'plinko': 9999}}, 'admin')
        app.update_settings({'arcade_game_assignments': {}}, 'admin')
        self.assertIsNone(app.get_plinko_state()['prize_id'])

    def test_only_configured_major_prizes_use_arcade_games_even_with_legacy_assignments(self):
        iphone = app.save_prize({'name': 'iPhone 18 Pro Max'}, 'test')['id']
        with app.db_connection() as db:
            app.set_setting(db, 'arcade_game_assignments',
                            {'plinko': self.motorcycle, 'lucky_wheel': iphone, 'lucky_doors': self.gift}, 'legacy')
        self.assertEqual(app.get_projector_state()['arcade_game_assignments'],
                         {'plinko': self.gift, 'lucky_wheel': iphone, 'lucky_dice': self.motorcycle})
        self.employees('0100000', '2000000')
        self.check_in('0100000', '2000000')
        self.assertEqual(app.draw_configured_prize(self.motorcycle, 'test')[1], 'dice_required')
        self.assertEqual(app.draw_configured_prize(self.watch, 'test')[1], 'drawn')
        self.assertEqual(app.draw_configured_prize(iphone, 'test')[1], 'wheel_required')
        with self.assertRaises(app.PlinkoDrawError):
            app.start_plinko_draw(iphone, 'test')
        with self.assertRaises(app.PlinkoDrawError):
            app.start_plinko_draw(self.gift, 'test', 'lucky_wheel')
        for invalid in ({'lucky_doors': self.gift}, {'plinko': self.motorcycle}, {'lucky_wheel': self.motorcycle},
                        {'lucky_dice': iphone}, {'lucky_dice': self.gift}):
            with self.assertRaises(ValueError):
                app.update_settings({'arcade_game_assignments': invalid}, 'admin')

    def test_standard_reels_keep_private_positional_options_from_the_draw_snapshot(self):
        eligible = ('0014329', '1396543', '2481507', '9705186', '9829071')
        late = '7555555'
        self.employees(*eligible, late, '6666666')
        self.check_in(*eligible)
        with patch.object(app.secrets, 'randbelow', return_value=4) as secure:
            winner, status = app.draw_configured_prize(self.watch, 'test')
            secure.assert_called_once_with(len(eligible))
        self.assertEqual(status, 'drawn')
        self.assertEqual(winner['employee_id'], eligible[4])
        expected_options = [sorted(set(column)) for column in zip(*eligible)]
        self.check_in(late)
        state = app.get_projector_state()
        self.assertEqual(state['draw_digit_options'], expected_options)
        self.assertEqual(state['draw_employee_id'], winner['employee_id'])
        for code in eligible[:-1]:
            self.assertNotIn(code, json.dumps(state))
        with app.db_connection() as db:
            saved = db.execute('''SELECT e.employee_id FROM lucky_draw_winners w
                                  JOIN employees e ON e.id=w.employee_id WHERE w.prize_id=?''', (self.watch,)).fetchall()
            self.assertEqual([row[0] for row in saved], [winner['employee_id']])
            app.set_setting(db, 'projector_show_employee_id', False, 'test')
            db.execute("UPDATE lucky_draw_presentation SET phase='winner_announced'")
        hidden = app.get_projector_state()
        self.assertFalse(hidden.get('draw_digit_options'))
        self.assertFalse(hidden['winner'].get('draw_digit_options'))
        self.assertNotIn(winner['employee_id'], json.dumps(hidden))

    def test_dice_rolls_are_atomic_groups_from_one_private_saved_employee(self):
        game = 'lucky_dice'
        employees = ('0012345', '9705432', '9815076')
        self.employees(*employees, '9100000')
        self.check_in(*employees)
        previous_model = app.save_prize({'name': 'Grand Filano Hybrid 2025 Motorcycle'}, 'test')['id']
        self.assertEqual(app.get_projector_state()['dice_prize_id'], self.motorcycle)
        with self.assertRaises(ValueError):
            app.update_settings({'arcade_game_assignments': {game: previous_model}}, 'test')
        with patch.object(app.secrets, 'randbelow', return_value=2) as ticket:
            with ThreadPoolExecutor(max_workers=2) as pool:
                starts = list(pool.map(lambda _: app.start_plinko_draw(self.motorcycle, 'test', game)['draw'], range(2)))
            draw = starts[0]
            self.assertEqual(draw, starts[1])
            self.assertEqual(draw['eligible_count'], len(employees))
            self.assertIsNone(draw['winner'])
            target = employees[2]
            self.assertNotIn(target, json.dumps(draw))
            self.assertTrue(app.get_projector_state()['dice_active'])
            self.assertEqual(app.draw_configured_prize(self.watch, 'test')[1], 'draw_in_progress')
            with self.assertRaisesRegex(app.PlinkoDrawError, 'in progress'):
                self.start()
            self.check_in('9100000')
            for offset, end in ((0, 2), (2, 4), (4, 7)):
                with self.assertRaises(app.PlinkoDrawError) as skipped:
                    app.drop_plinko_digit(draw['id'], offset + 2, 'test', game)
                self.assertEqual(skipped.exception.code, 'round_conflict')
                with self.assertRaises(app.PlinkoDrawError) as wrong_game:
                    app.drop_plinko_digit(draw['id'], offset, 'test', 'lucky_wheel')
                self.assertEqual(wrong_game.exception.code, 'invalid_round')
                with ThreadPoolExecutor(max_workers=3) as pool:
                    rolls = list(pool.map(lambda _: app.drop_plinko_digit(draw['id'], offset, 'test', game)['draw'], range(3)))
                draw = rolls[0]
                self.assertTrue(all(retry == draw for retry in rolls))
                self.assertEqual(draw['round'], end)
                self.assertEqual(draw['prefix'], target[:end])
                self.assertEqual(app.get_plinko_state(game)['draw'], draw)
                self.assertEqual(app.start_plinko_draw(self.motorcycle, 'test', game)['draw'], draw)
                for i in range(offset, end):
                    step = draw['rounds'][i]
                    self.assertEqual(step['index'], i)
                    self.assertEqual(step['selected_digit'], target[i])
                    self.assertEqual([slot['digit'] for slot in step['slots']], sorted({code[i] for code in employees}))
                if end < 7:
                    self.assertIsNone(draw['winner'])
                    self.assertNotIn(target, json.dumps(draw))
                    with app.db_connection() as db:
                        self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 0)
            ticket.assert_called_once_with(len(employees))
        self.assertEqual(draw['winner']['employee_id'], target)
        self.assertEqual(draw['winner']['department'], 'Rehearsal')
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 1)
        with self.assertRaises(app.PlinkoDrawError) as odd:
            app.drop_plinko_digit(draw['id'], 1, 'test', game)
        self.assertEqual(odd.exception.code, 'invalid_round')

    def test_dice_preserves_leading_zero_and_rejects_unchecked_employees(self):
        self.employees('0123456', '9700001')
        game = 'lucky_dice'
        self.assertFalse(app.get_plinko_state(game)['can_start'])
        with self.assertRaises(app.PlinkoDrawError) as empty:
            app.start_plinko_draw(self.motorcycle, 'test', game)
        self.assertEqual(empty.exception.code, 'no_eligible')
        self.check_in('0123456')
        draw = app.start_plinko_draw(self.motorcycle, 'test', game)['draw']
        for offset, end in ((0, 2), (2, 4), (4, 7)):
            draw = app.drop_plinko_digit(draw['id'], offset, 'test', game)['draw']
            self.assertEqual(draw['round'], end)
        self.assertEqual(draw['winner']['employee_id'], '0123456')
        for stale_offset in (0, 2, 4, 6):
            self.assertEqual(app.drop_plinko_digit(draw['id'], stale_offset, 'test', game)['draw'], draw)

    def test_six_saved_dice_digits_finish_on_the_original_winner_once(self):
        game = 'lucky_dice'
        target = '9708642'
        self.employees(target)
        self.check_in(target)
        draw = app.start_plinko_draw(self.motorcycle, 'test', game)['draw']
        for offset in (0, 2):
            draw = app.drop_plinko_digit(draw['id'], offset, 'test', game)['draw']
        # Reproduce an existing six-digit draw saved by the previous 2/2/2/1 release.
        history = draw['rounds'] + [
            {'index': i, 'slots': [{'digit': target[i]}], 'selected_digit': target[i],
             'forced': True, 'remaining_count': 1, 'drawn_at': draw['started_at']} for i in (4, 5)]
        with app.db_connection() as db:
            db.execute('UPDATE plinko_draws SET rounds_json=? WHERE id=?', (json.dumps(history), draw['id']))
        restored = app.get_plinko_state(game)['draw']
        self.assertEqual(restored['prefix'], target[:6])
        with patch.object(app.secrets, 'randbelow', side_effect=AssertionError('Winner already selected')):
            self.assertEqual(app.drop_plinko_digit(draw['id'], 4, 'test', game)['draw'], restored)
            self.assertEqual(app.start_plinko_draw(self.motorcycle, 'test', game)['draw'], restored)
            with ThreadPoolExecutor(max_workers=3) as pool:
                rolls = list(pool.map(lambda _: app.drop_plinko_digit(draw['id'], 6, 'test', game)['draw'], range(3)))
            completed = rolls[0]
            self.assertTrue(all(roll == completed for roll in rolls))
            self.assertEqual(completed['winner']['employee_id'], target)
            self.assertEqual(completed['rounds'][:-1], history)
            self.assertEqual(app.get_plinko_state(game)['draw'], completed)
            for stale_offset in (0, 2, 4, 6):
                self.assertEqual(app.drop_plinko_digit(draw['id'], stale_offset, 'test', game)['draw'], completed)
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 1)

    def test_wheel_reveals_saved_id_using_each_positions_full_eligible_pool(self):
        iphone = app.save_prize({'name': 'iPhone 18 Pro Max'}, 'test')['id']
        eligible = ('0012345', '0112345', '2772346')
        self.employees(*eligible, '9899999')
        self.check_in(*eligible)
        game = 'lucky_wheel'
        with patch.object(app.secrets, 'randbelow', return_value=0) as secure:
            draw = app.start_plinko_draw(iphone, 'test', game)['draw']
            secure.assert_called_once_with(len(eligible))
            self.assertTrue(app.get_projector_state()['wheel_active'])
            self.assertFalse(app.get_projector_state()['plinko_active'])
            self.assertEqual(app.draw_configured_prize(self.watch, 'test')[1], 'draw_in_progress')
            self.check_in('9899999')
            # The second-position 7 remains visible even after the first digit reveals 0.
            for index, options in enumerate(('02', '017', '17', '2', '3', '4', '56')):
                self.assertEqual([slot['digit'] for slot in draw['slots']], list(options))
                self.assertIsNone(draw['winner'])
                self.assertEqual(app.start_plinko_draw(iphone, 'test', game)['draw'], draw)
                self.assertEqual(app.get_plinko_state(game)['draw'], draw)
                self.assertIsNone(app.get_plinko_state()['draw'])
                draw = app.drop_plinko_digit(draw['id'], index, 'test', game)['draw']
                self.assertEqual(draw['prefix'], eligible[0][:index + 1])
                self.assertEqual(app.drop_plinko_digit(draw['id'], index, 'test', game)['draw'], draw)
            secure.assert_called_once_with(len(eligible))
        self.assertEqual(draw['winner']['employee_id'], eligible[0])
        self.assertEqual(len(draw['rounds']), 7)
        self.assertEqual(app.get_plinko_state(game)['draw'], draw)
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 1)

    def test_upgrade_retires_old_watch_round_without_awarding_it(self):
        self.employees('0100000', '2000000')
        self.check_in('0100000', '2000000')
        with patch.object(app, 'plinko_prize_id', return_value=self.watch):
            legacy = app.start_plinko_draw(self.watch, 'test')['draw']
        state = app.get_projector_state()
        self.assertFalse(state['plinko_active'])
        self.assertEqual(state['phase'], 'ready_for_next')
        with self.assertRaises(app.PlinkoDrawError):
            self.drop(legacy)
        with app.db_connection() as db:
            app.set_projector_state(db, 'preparing', 'test', prize='Synthetic regular prize')
        self.assertEqual(app.get_projector_state()['phase'], 'preparing')
        self.assertEqual(self.start()['prize_id'], self.gift)
        with app.db_connection() as db:
            archived = db.execute('SELECT status,winner_id FROM plinko_draws WHERE id=?', (legacy['id'],)).fetchone()
            self.assertEqual(tuple(archived), ('blocked', None))
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 0)

    def test_winner_is_saved_once_and_revealed_in_order_after_refresh_and_retries(self):
        eligible = ('0104050', '0900030', '1001000', '2200000')
        late = '6666666'
        self.employees(*eligible, late)
        with app.db_connection() as db, self.assertRaises(sqlite3.IntegrityError):
            db.execute("INSERT INTO employees(employee_id,name,qr_token) VALUES ('0104050','Duplicate','duplicate-token')")
        self.check_in(*eligible)
        options = [[{'digit': digit} for digit in sorted(set(column))] for column in zip(*eligible)]
        preview = app.get_plinko_state()
        self.assertIsNone(preview['draw'])
        self.assertEqual(preview['slots'], options[0])
        with patch.object(app.secrets, 'randbelow', return_value=1) as secure:
            with ThreadPoolExecutor(max_workers=3) as executor:
                starts = list(executor.map(lambda _: self.start(), range(3)))
            secure.assert_called_once_with(len(eligible))
        draw = starts[0]
        self.assertTrue(all(retry == draw for retry in starts))
        self.assertEqual(draw['eligible_count'], len(eligible))
        self.assertEqual(draw['rounds'], [])
        self.assertIsNone(draw['winner'])
        with app.db_connection() as db:
            row = db.execute('SELECT candidates_json FROM plinko_draws WHERE id=?', (draw['id'],)).fetchone()
            snapshot = json.loads(row['candidates_json'])
            self.assertEqual(set(snapshot['candidates']), set(eligible))
            self.assertEqual(snapshot['slots_by_position'], options)
            expected = snapshot['selected_code']
            self.assertEqual(expected, eligible[1])
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 0)
        self.assertNotIn(expected, json.dumps(draw))
        self.check_in(late)
        with patch.object(app.secrets, 'randbelow', side_effect=AssertionError('Winner already selected')):
            for index in range(7):
                self.assertIsNone(draw['winner'])
                self.assertEqual(draw['round'], index)
                self.assertEqual(draw['slots'], options[index])
                result = self.drop(draw)
                self.assertEqual(result['prefix'], expected[:index + 1])
                self.assertEqual(self.drop(draw), result)
                self.assertEqual(app.get_plinko_state()['draw'], result)
                self.assertEqual(self.start(), result)
                draw = result
        self.assertEqual(draw['status'], 'completed')
        self.assertEqual(draw['winner']['employee_id'], expected)
        self.assertEqual(draw['winner']['department'], 'Rehearsal')
        self.assertEqual([step['selected_digit'] for step in draw['rounds']], list(expected))
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 1)

    def test_single_eligible_employee_still_reveals_one_digit_per_request(self):
        self.employees('0012345')
        self.check_in('0012345')
        draw = self.start()
        with patch.object(app.secrets, 'randbelow', side_effect=AssertionError('Reveal must not randomize')):
            with ThreadPoolExecutor(max_workers=4) as executor:
                for index in range(7):
                    results = list(executor.map(self.drop, [draw] * 4))
                    self.assertTrue(all(retry == results[0] for retry in results))
                    draw = results[0]
                    self.assertEqual(draw['prefix'], '0012345'[:index + 1])
        self.assertEqual(draw['winner']['employee_id'], '0012345')
        with app.db_connection() as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM lucky_draw_winners').fetchone()[0], 1)

    def test_one_uniform_employee_ticket_per_eligible_id_even_with_shared_prefixes(self):
        eligible = ('0789901', '0789912', '9876543')
        self.employees(*eligible, '4560007')
        self.check_in(*eligible)
        outcomes = []
        for ticket in range(len(eligible)):
            # Each ticket starts with the same synthetic pool and no previous award.
            fresh = Path(self.temp.name) / f'ticket-{ticket}.db'
            with app.db_connection() as original, closing(sqlite3.connect(fresh)) as copy:
                original.backup(copy)
            with patch.object(app, 'DB_PATH', fresh), patch.object(app.secrets, 'randbelow', return_value=ticket) as secure:
                draw = self.start()
                secure.assert_called_once_with(len(eligible))
                for _ in range(7):
                    draw = self.drop(draw)
                outcomes.append(draw['winner']['employee_id'])
                secure.assert_called_once_with(len(eligible))
        self.assertCountEqual(outcomes, eligible)

    def check_legacy_prefix_draw(self, prize_id, game):
        self.employees('0123456', '0987654', '2123456')
        self.check_in('0123456', '0987654', '2123456')
        draw = app.start_plinko_draw(prize_id, 'test', game)['draw']
        with app.db_connection() as db:
            candidates = dict(db.execute('SELECT employee_id,id FROM employees ORDER BY id'))
            first = {'index': 0, 'slots': app.plinko_slots(candidates, 0), 'selected_digit': '0',
                     'forced': False, 'remaining_count': 2, 'drawn_at': draw['started_at']}
            db.execute('UPDATE plinko_draws SET candidates_json=?, rounds_json=? WHERE id=?',
                       (json.dumps(candidates), json.dumps([first]), draw['id']))
        recovered = app.get_plinko_state(game)['draw']
        self.assertEqual(recovered['prefix'], '0')
        self.assertEqual([slot['digit'] for slot in recovered['slots']], ['1', '9'])
        with patch.object(app.secrets, 'randbelow', return_value=1) as secure:
            completed = app.drop_plinko_digit(draw['id'], 1, 'test', game)['draw']
            secure.assert_called_once_with(2)
        self.assertEqual(completed['winner']['employee_id'], '0987654')

    def test_legacy_active_plinko_prefix_draw_resumes_with_original_weighted_rules(self):
        self.check_legacy_prefix_draw(self.gift, 'plinko')

    def test_legacy_active_wheel_prefix_draw_resumes_with_original_weighted_rules(self):
        iphone = app.save_prize({'name': 'iPhone 18 Pro Max'}, 'test')['id']
        self.check_legacy_prefix_draw(iphone, 'lucky_wheel')

    def test_legacy_md_winner_first_snapshot_preserves_board_and_saved_winner(self):
        target = '0102030'
        self.employees(target, '3210000')
        self.check_in(target, '3210000')
        draw = self.start()
        slots = [{'digit': d} for d in '0123']
        with app.db_connection() as db:
            candidates = dict(db.execute('SELECT employee_id,id FROM employees ORDER BY id'))
            legacy = {'version': 2, 'candidates': candidates, 'selected_code': target, 'slots': slots}
            first = {'index': 0, 'slots': slots, 'selected_digit': '0', 'forced': False,
                     'remaining_count': 1, 'drawn_at': draw['started_at']}
            db.execute('UPDATE plinko_draws SET candidates_json=?, rounds_json=? WHERE id=?',
                       (json.dumps(legacy), json.dumps([first]), draw['id']))
        with patch.object(app.secrets, 'randbelow', side_effect=AssertionError('Already selected')):
            draw = app.get_plinko_state()['draw']
            for index in range(1, 7):
                self.assertEqual(draw['slots'], slots)
                self.assertEqual(draw['prefix'], target[:index])
                draw = self.drop(draw)
        self.assertEqual(draw['winner']['employee_id'], target)

    def test_existing_exclusions_and_overlap(self):
        self.employees('8010008', '0100000', '1000000')
        self.check_in('8010008')
        awarded = app.draw_configured_prize(self.watch - 1, 'test')[0]
        self.assertTrue(awarded)
        with app.db_connection() as db:
            app.set_projector_state(db, 'winner_announced', 'test', awarded)
        self.check_in('0100000', '1000000')
        with app.db_connection() as db:
            db.execute("UPDATE employees SET checked_in_at=NULL WHERE employee_id='0100000'")
        started = self.start()
        self.assertEqual(started['eligible_count'], 2)
        self.assertEqual([slot['digit'] for slot in started['slots']], ['0', '1'])
        with app.db_connection() as db:
            saved = json.loads(db.execute('SELECT candidates_json FROM plinko_draws').fetchone()[0])
            self.assertEqual(set(saved['candidates']), {'0100000', '1000000'})
        self.assertEqual(app.draw_configured_prize(self.watch - 1, 'test')[1], 'draw_in_progress')
        with self.assertRaisesRegex(app.PlinkoDrawError, 'in progress'):
            app.draw_winner('Legacy reward', 'test')

    def test_statistical_fairness_over_uneven_prefix_tree(self):
        candidates = {code: position for position, code in enumerate(
            ('0000000', '0100000', '1000000', '1100000', '1110000', '1120000', '2000000'))}
        rng = random.Random(2027)
        wins = dict.fromkeys(candidates, 0)
        with patch.object(app.secrets, 'randbelow', side_effect=rng.randrange):
            for _ in range(14000):
                prefix = ''
                while len(prefix) < 7:
                    slots = app.plinko_slots([code for code in candidates if code.startswith(prefix)], len(prefix))
                    prefix += app.choose_plinko_digit(slots)
                wins[prefix] += 1
        for total in wins.values():
            self.assertLess(abs(total - 2000), 160, wins)

    def test_revoked_checkin_blocks_award_and_next_snapshot_includes_new_arrival(self):
        self.employees('0100000', '2000000')
        self.check_in('0100000')
        first = self.start()
        self.check_in('2000000')
        app.remove_attendance({'scope': 'one', 'employee_id': '0100000', 'reason': 'Correction',
                               'confirmation': 'REMOVE', 'expected_count': 2}, 'test')
        blocked = first
        for _ in range(7):
            if blocked['status'] != 'active':
                break
            blocked = self.drop(blocked)
        self.assertEqual(blocked['status'], 'blocked')
        self.assertIsNone(blocked['winner'])
        self.assertEqual(self.drop(first), blocked)
        second = self.start()
        self.assertNotEqual(second['id'], first['id'])
        for _ in range(7):
            second = self.drop(second)
        self.assertEqual(second['winner']['employee_id'], '2000000')

    def test_existing_id_display_setting_and_invalid_format_are_respected(self):
        self.employees('STAFF-ONE', '0100000')
        self.check_in('STAFF-ONE', '0100000')
        with self.assertRaises(app.PlinkoDrawError) as error:
            self.start()
        self.assertEqual(error.exception.code, 'unsupported_employee_id')
        app.update_settings({'projector_show_employee_id': False}, 'test')
        self.assertFalse(app.get_plinko_state()['can_start'])
        with self.assertRaises(app.PlinkoDrawError) as error:
            self.start()
        self.assertEqual(error.exception.code, 'employee_ids_hidden')

    def test_an_existing_md_award_prevents_an_extra_award(self):
        self.employees('0100000', '2000000')
        self.check_in('0100000', '2000000')
        with app.db_connection() as db:
            legacy, _ = app._draw_with_db(db, None, 'test', prize_id=self.gift)
            app.set_projector_state(db, 'winner_announced', 'test', legacy)
        self.assertFalse(app.get_plinko_state()['can_start'])
        self.assertIn('fully drawn', app.get_plinko_state()['start_message'])
        with self.assertRaises(app.PlinkoDrawError) as error:
            self.start()
        self.assertEqual(error.exception.code, 'prize_exhausted')

    def test_http_endpoints_require_session_and_csrf_and_recover_after_reopen(self):
        self.employees('0100000')
        self.check_in('0100000')
        server = app.make_server('127.0.0.1', 0, fixture_config())
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        client = build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))

        def request(path, data=None, csrf=None):
            headers = {'Content-Type': 'application/json'}
            if csrf:
                headers['X-CSRF-Token'] = csrf
            req = Request(f'http://127.0.0.1:{server.server_port}' + path,
                          data=json.dumps(data).encode() if data is not None else None, headers=headers)
            try:
                with client.open(req, timeout=4) as response:
                    return response.status, json.load(response)
            except HTTPError as error:
                return error.code, json.load(error)

        self.assertEqual(request('/api/plinko')[0], 401)
        status, user = request('/api/login', {'password': 'safestaffpass'})
        self.assertEqual(status, 200)
        self.assertEqual(request('/api/plinko/start', {'prize_id': self.gift}, user['csrf'])[0], 403)
        status, viewer = request('/api/plinko')
        self.assertEqual(status, 200)
        self.assertFalse(viewer['can_start'])
        self.assertIsNone(viewer['draw'])
        status, user = request('/api/login', {'password': 'verystrongadminpass', 'admin_only': True})
        self.assertEqual(status, 200)
        csrf = user['csrf']
        self.assertEqual(request('/api/draw', {'prize_id': self.gift}, csrf)[1]['code'], 'plinko_required')
        status, state = request('/api/plinko/start', {'prize_id': self.gift}, csrf)
        self.assertEqual(status, 200)
        self.assertEqual(request('/api/plinko')[1], state)
        self.assertTrue(request('/api/projector/state')[1]['plinko_active'])
        active = state['draw']
        for index in range(7):
            status, completed = request('/api/plinko/drop', {'draw_id': active['id'], 'round': index}, csrf)
            self.assertEqual(status, 200)
            self.assertEqual(completed['draw']['prefix'], '0100000'[:index + 1])
        self.assertEqual(completed['draw']['winner']['employee_id'], '0100000')
        self.assertEqual(request('/api/plinko')[1], completed)
        self.assertEqual(request('/api/projector/state')[1]['phase'], 'winner_announced')


if __name__ == '__main__':
    unittest.main()
