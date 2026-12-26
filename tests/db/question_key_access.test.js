// Migration 015: a student cannot read answer keys through a crafted bookmark, nor while
// their exam is paused near its end. Each case first shows that the hole was there.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const U = '11111111-1111-4111-8111-111111111111'; const ME = { role: 'authenticated', uid: U };
const T = (n) => `a0000000-0000-4000-8000-00000000000${n}`; const Q = (n) => `b0000000-0000-4000-8000-00000000000${n}`;
let db;
before(() => {
  if (skip) return;
  db = startPostgres(); applyMigrations(db, (f) => f < '014'); // 015 must not need 014
  db.psql(`INSERT INTO auth.users (id, email) VALUES ('${U}', 's@example.com');
    INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden, is_premium, question_count) VALUES ('${T(1)}', 'Free', 'Matematika', 'milliy_sertifikat', false, false, 2), ('${T(2)}', 'Pro', 'Matematika', 'milliy_sertifikat', false, true, 2);
    INSERT INTO questions (id, test_id, order_num, text, status, options, correct_option_index) SELECT ('b0000000-0000-4000-8000-00000000000' || g)::uuid, CASE WHEN g < 3 THEN '${T(1)}' ELSE '${T(2)}' END::uuid, g, 'q' || g, 'published', '["a","b"]', 1 FROM generate_series(1, 4) g;`);
  db.psql(`SELECT create_practice_session(ARRAY['${Q(1)}']::uuid[])`, ME);
  db.psql(`UPDATE test_sessions SET status = 'completed'`);
});
after(() => db?.stop());
const fix = () => applyMigrationFiles(db, (f) => f >= '015' && f < '016');
const readable = () => Number(db.psql('SELECT count(*) FROM questions', ME)[0]);

test('015', { skip }, async (t) => {
  await t.test('a bookmark opens no question', () => {
    assert.equal(readable(), 0);
    db.psql(`INSERT INTO bookmarks (id, user_id, question_id) VALUES ('${Q(1)}', '${U}', '${Q(1)}')`, ME);
    assert.equal(readable(), 4, 'the hole: the whole bank, Pro questions included');
    fix();
    assert.equal(readable(), 0);
    db.psql(`DELETE FROM bookmarks`, ME);
    db.psql(`INSERT INTO bookmarks (user_id, question_id) VALUES ('${U}', '${Q(1)}')`, ME);
    db.psql(`UPDATE bookmarks SET id = question_id`, ME);
    assert.equal(readable(), 0, 'nor one changed afterwards');
  });

  await t.test('keys stay sealed during a pause that outlasts the clock', () => {
    db.psql(`SELECT create_exam_session('${T(1)}')`, ME);
    const at = (paused, left) => db.psql(`UPDATE test_sessions SET paused_at = ${paused === null ? 'NULL' : `now() - interval '${paused} s'`}, expires_at = now() + interval '${left} s' WHERE session_type = 'exam';
      SELECT answer_key_locked_for('${U}', '${T(1)}')`)[0];
    assert.equal(at(null, 30), 't');
    assert.equal(at(200, -100), 't', 'paused with 100 s left');
    assert.equal(at(null, -61), 'f', 'over: open again');
    assert.equal(at(4000, -3900), 'f', 'a pause counts only as long as it is allowed');
  });

  await t.test('running it again changes nothing', () => { fix(); assert.equal(readable(), 0); });
});
