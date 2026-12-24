// Database regression tests for atomic exam submission (migration 004) - phase 2, item 7.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const TEST = 'a0000000-0000-4000-8000-000000000001';
const Q1 = 'b0000000-0000-4000-8000-000000000001';
const Q2 = 'b0000000-0000-4000-8000-000000000002';

let db;
const attemptsJson = JSON.stringify([
  { test_id: TEST, question_id: Q1, user_answer: '0', is_correct: true, points_earned: 1.1 },
  { test_id: TEST, question_id: Q2, user_answer: null, is_correct: false, points_earned: 0 },
]);
const finalize = (sid, uid = USER, opts = { role: 'service_role' }) =>
  db.tryPsql(`SELECT public.finalize_exam_submission('${sid}', '${uid}', 1.1, '${attemptsJson}'::jsonb);`, opts);
// Mirrors create_exam_session: at most one in-progress exam per user (idx_one_active_exam).
const newSession = (expiresSql, type = 'exam') => db.psql(`
  UPDATE public.test_sessions SET status = 'abandoned' WHERE user_id = '${USER}' AND status = 'in_progress';
  INSERT INTO public.test_sessions (user_id, test_id, status, session_type, expires_at)
  VALUES ('${USER}', ${type === 'exam' ? `'${TEST}'` : 'NULL'}, 'in_progress', '${type}', ${expiresSql}) RETURNING id;`)[0];

describe('finalize_exam_submission', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    db.psql(`
      INSERT INTO auth.users (id, email) VALUES ('${USER}', 'u@example.com'), ('${OTHER}', 'o@example.com');
      INSERT INTO public.mock_tests (id, title, subject, is_hidden) VALUES ('${TEST}', 'T', 'Tarix', false);
      INSERT INTO public.questions (id, test_id, order_num, text, status, options, correct_option_index) VALUES
        ('${Q1}', '${TEST}', 1, 'q1', 'published', '["a","b"]', 0), ('${Q2}', '${TEST}', 2, 'q2', 'published', '["a","b"]', 1);`);
  });
  after(() => db && db.stop());

  test('completes the session, stores the score and every attempt in one call', () => {
    const sid = newSession(`now() + interval '1 hour'`);
    const r = finalize(sid);
    assert.equal(r.ok, true, r.err);
    assert.deepEqual(r.out, ['2']);
    assert.deepEqual(db.psql(`SELECT status || ',' || score FROM public.test_sessions WHERE id = '${sid}';`), ['completed,1.1']);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.attempts WHERE user_id = '${USER}';`), ['2']);
    assert.deepEqual(db.psql(`SELECT user_answer FROM public.attempts WHERE question_id = '${Q1}';`), ['0']);
  });

  test('a second submission of the same session is rejected and writes nothing', () => {
    const sid = newSession(`now() + interval '1 hour'`);
    assert.equal(finalize(sid).ok, true);
    const before = db.psql(`SELECT count(*) FROM public.attempts;`);
    const again = finalize(sid);
    assert.equal(again.ok, false);
    assert.match(again.err, /already submitted/);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.attempts;`), before);
  });

  test('another user cannot finalize someone else’s session', () => {
    const sid = newSession(`now() + interval '1 hour'`);
    assert.equal(finalize(sid, OTHER).ok, false);
    assert.deepEqual(db.psql(`SELECT status FROM public.test_sessions WHERE id = '${sid}';`), ['in_progress']);
  });

  test('custom-test (practice) sessions without an expiry can be submitted', () => {
    const sid = newSession('NULL', 'practice');
    const r = finalize(sid);
    assert.equal(r.ok, true, r.err);
    // attempts keep the question's own test_id even though the session has none
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.attempts WHERE test_id IS NULL;`), ['0']);
  });

  test('a timer auto-submit arriving shortly after the deadline is accepted', () => {
    const sid = newSession(`now() - interval '20 seconds'`);
    assert.equal(finalize(sid).ok, true);
  });

  test('a submission well past the deadline is rejected', () => {
    const sid = newSession(`now() - interval '10 minutes'`);
    const r = finalize(sid);
    assert.equal(r.ok, false);
    assert.match(r.err, /expired/);
  });

  test('if an attempt row is invalid, nothing is written (all or nothing)', () => {
    const sid = newSession(`now() + interval '1 hour'`);
    const bad = JSON.stringify([{ test_id: TEST, question_id: 'b0000000-0000-4000-8000-00000000dead', is_correct: true, points_earned: 1 }]);
    const r = db.tryPsql(`SELECT public.finalize_exam_submission('${sid}', '${USER}', 1, '${bad}'::jsonb);`, { role: 'service_role' });
    assert.equal(r.ok, false);
    assert.deepEqual(db.psql(`SELECT status FROM public.test_sessions WHERE id = '${sid}';`), ['in_progress']);
  });

  test('students (authenticated) and anonymous visitors cannot call it to write their own score', () => {
    const sid = newSession(`now() + interval '1 hour'`);
    for (const role of ['authenticated', 'anon']) {
      const r = finalize(sid, USER, { role, uid: USER });
      assert.equal(r.ok, false);
      assert.match(r.err, /permission denied/);
    }
  });
});
