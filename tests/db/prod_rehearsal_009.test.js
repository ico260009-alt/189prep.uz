// Production rehearsal for migration 009 on a production-shaped 008 database:
//   1. applying 009 changes no existing row (checksums of every pre-009 column of every table),
//   2. the API that runs in production today (create_exam_session, finalize_exam_submission,
//      check_practice_answer) keeps working on a 009 database, so the migration can ship
//      before the new API,
//   3. sessions left in progress before 009 are picked up by the new expiry sweep,
//   4. rollback_009.sql returns every pre-009 row unchanged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const PRO = '22222222-2222-4222-8222-222222222222';
const FREE = '11111111-1111-4111-8111-111111111111';
const T = 'a0000000-0000-4000-8000-000000000001';
const TA = 'a0000000-0000-4000-8000-000000000002';
const SR = { role: 'service_role' };

let db;
let columns; // table -> pre-009 column list
const one = (sql, opts) => db.psql(sql, opts)[0];

// md5 of every row of every public table, over the columns that existed before 009 only.
function checksums() {
  return Object.fromEntries(Object.entries(columns).map(([t, cols]) => [t,
    one(`SELECT md5(coalesce(string_agg(r::text, ',' ORDER BY r::text), '')) || ':' || count(*) FROM (SELECT ${cols} FROM public.${t}) r`)]));
}

before(() => {
  if (skip) return;
  db = startPostgres();
  applyMigrations(db, (f) => f < '009');
  db.psql(`
    INSERT INTO auth.users (id, email)
      SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'u' || g || '@example.com' FROM generate_series(1, 62) g;
    INSERT INTO auth.users (id, email) VALUES ('${PRO}', 'pro@example.com'), ('${FREE}', 'free@example.com');
    UPDATE public.profiles SET subscription_tier = 'pro', subscription_until = now() + interval '20 days' WHERE id = '${PRO}';
    INSERT INTO public.mock_tests (id, title, subject, exam_system, duration_minutes, is_premium, is_hidden) VALUES
      ('${T}', 'DTM', 'Matematika', 'dtm', 180, false, false),
      ('${TA}', 'Paper 1', 'Matematika', 'alevel', 110, false, false);
    INSERT INTO public.questions (id, test_id, order_num, text, status, question_type, options, correct_option_index, correct_answer_text)
      SELECT ('b0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${T}', g, 'q' || g, 'published',
             (ARRAY['mcq','mcq','written','matching','multipart_ab','essay'])[1 + g % 6],
             '["a","b","c","d"]', g % 4, CASE WHEN g % 6 = 2 THEN '2,5' END
      FROM generate_series(1, 30) g;
    -- 50 completed, 5 abandoned, 4 still running and 3 past their deadline but never submitted
    INSERT INTO public.test_sessions (user_id, test_id, status, session_type, score, started_at, completed_at, expires_at)
      SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, '${T}',
             CASE WHEN g <= 50 THEN 'completed' WHEN g <= 55 THEN 'abandoned' ELSE 'in_progress' END, 'exam',
             CASE WHEN g <= 50 THEN g * 1.7 END,
             now() - interval '5 hours', CASE WHEN g <= 50 THEN now() - interval '3 hours' END,
             CASE WHEN g <= 55 THEN now() - interval '2 hours' WHEN g <= 59 THEN now() + interval '1 hour' ELSE now() - interval '1 hour' END
      FROM generate_series(1, 62) g WHERE g <= 60 OR g = 62;
    INSERT INTO public.attempts (user_id, test_id, question_id, user_answer, is_correct, points_earned)
      SELECT s.user_id, s.test_id, q.id, '1', q.order_num % 2 = 0, CASE WHEN q.order_num % 2 = 0 THEN 1.7 ELSE 0 END
      FROM public.test_sessions s CROSS JOIN public.questions q WHERE s.status = 'completed';
    INSERT INTO public.bookmarks (user_id, question_id)
      SELECT ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, ('b0000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid
      FROM generate_series(1, 7) g;`);
  const rows = db.psql(`SELECT table_name || '|' || string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') GROUP BY table_name`);
  columns = Object.fromEntries(rows.map((r) => r.split('|')));
});
after(() => db?.stop());

let original;
test('applying 009 to a production-shaped database changes no existing row', { skip }, () => {
  original = checksums();
  assert.ok(Number(original.attempts.split(':')[1]) > 1000, 'seeded attempts');
  applyMigrationFiles(db, (f) => f.startsWith('009'));
  assert.deepEqual(checksums(), original);
  // New summary columns start empty on old rows; old results keep their scores.
  assert.equal(one(`SELECT count(*) FROM public.test_sessions WHERE submit_reason IS NOT NULL OR max_score IS NOT NULL`), '0');
  assert.equal(one(`SELECT count(*) FROM public.attempts WHERE session_id IS NOT NULL`), '0');
});

test('the API in production today keeps working on a 009 database', { skip }, () => {
  // start-exam (user client) and submit-exam (service role, migration 004)
  const sid = one(`SELECT public.create_exam_session('${T}');`, { role: 'authenticated', uid: PRO });
  assert.match(sid, /^[0-9a-f-]{36}$/);
  const q = one(`SELECT id FROM public.questions WHERE test_id = '${T}' ORDER BY order_num LIMIT 1`);
  db.psql(`SELECT public.finalize_exam_submission('${sid}', '${PRO}', 3.4,
    '[{"question_id":"${q}","test_id":"${T}","user_answer":"1","is_correct":true,"points_earned":3.4}]'::jsonb, 60);`, SR);
  assert.equal(one(`SELECT status || '|' || score FROM public.test_sessions WHERE id = '${sid}'`), 'completed|3.4');
  // A second start abandons nothing that is completed; the lifecycle trigger allows the old flow.
  const sid2 = one(`SELECT public.create_exam_session('${T}');`, { role: 'authenticated', uid: PRO });
  assert.notEqual(sid2, sid);
  assert.equal(one(`SELECT status FROM public.test_sessions WHERE id = '${sid}'`), 'completed');
});

test('sessions left running before 009 are graded by the expiry sweep, not lost', { skip }, () => {
  const late = '00000000-0000-4000-8000-000000000062';
  const ids = db.psql(`SELECT public.list_expired_exam_sessions('${late}', 60);`, SR);
  assert.equal(ids.length, 1);
  db.psql(`SELECT public.finalize_exam_session('${ids[0]}', '${late}', 0, 30, 0, 0, 30, '[]'::jsonb, 'timeout', 60);`, SR);
  assert.equal(one(`SELECT status || '|' || submit_reason FROM public.test_sessions WHERE id = '${ids[0]}'`), 'completed|timeout');
  // Sessions still inside their time are not touched.
  const running = '00000000-0000-4000-8000-000000000056';
  assert.deepEqual(db.psql(`SELECT public.list_expired_exam_sessions('${running}', 60);`, SR), []);
});

test('rollback_009.sql keeps every pre-009 row', { skip }, () => {
  const now = checksums();
  db.psql(read('docs/redesign/prod-backup/rollback_009.sql'));
  assert.deepEqual(checksums(), now);
  assert.equal(one(`SELECT to_regclass('public.exam_session_answers') IS NULL`), 't');
  // The rehearsal's own writes are the only difference from the original data.
  assert.equal(Number(now.test_sessions.split(':')[1]), Number(original.test_sessions.split(':')[1]) + 2);
});
