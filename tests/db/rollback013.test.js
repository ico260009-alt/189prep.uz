// docs/redesign/prod-backup/rollback_013.sql returns a 013 database to exactly 012, and the
// whole way down to 010 and up again keeps results, papers, archived questions and which
// sessions must be graded from a paper.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const rollback = (n) => read(`docs/redesign/prod-backup/rollback_${n}.sql`);
const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE')||','||p.prosecdef||','||p.provolatile::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal order by 1`;
const snapshot = (d) => [FP, ACL, TRG].flatMap((q) => d.psql(q)).filter((l) => !l.startsWith('exam_history_01'));
const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';
const T = 'a0000000-0000-4000-8000-000000000001';
const Q = (n) => `b0000000-0000-4000-8000-00000000000${n}`;
const SR = { role: 'service_role' };

let db; let db010; let db012; let db013;
before(() => {
  if (skip) return;
  db010 = startPostgres(); applyMigrations(db010, (f) => f < '011');
  db012 = startPostgres(); applyMigrations(db012, (f) => f < '013');
  db013 = startPostgres(); applyMigrations(db013, (f) => f < '014');
  db = startPostgres(); applyMigrations(db, (f) => f < '014');
});
after(() => { for (const d of [db, db010, db012, db013]) d?.stop(); });

test('rollback and reapplication of an unused 013', { skip }, () => {
  const fresh = snapshot(db013);
  assert.match(db013.tryPsql(rollback('012')).err, /run rollback_013\.sql first/);
  assert.deepEqual(snapshot(db013), fresh, 'the refused rollback changed nothing');
  db013.psql(rollback('013'));
  assert.deepEqual(snapshot(db013), snapshot(db012));
  assert.deepEqual(db013.psql(`SELECT to_regnamespace('exam_history_013') IS NULL`), ['t'], 'nothing to keep');
  applyMigrationFiles(db013, (f) => f >= '013' && f < '014');
  assert.deepEqual(snapshot(db013), fresh);
});

test('with data: down to 010 and up again', { skip }, () => {
  const paper = (sid) => db.tryPsql(`SELECT public.exam_session_paper('${sid}')`, SR);
  const start = (u) => db.psql(`SELECT public.create_exam_session('${T}')`, { role: 'authenticated', uid: u })[0];
  db.psql(`INSERT INTO auth.users (id, email) VALUES ('${U}', 's@example.com'), ('${V}', 'v@example.com');
    INSERT INTO public.mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count) VALUES ('${T}', 'T', 'S', 'milliy_sertifikat', false, 60, 1);
    INSERT INTO public.questions (id, test_id, text, status, options, correct_option_index) VALUES ('${Q(1)}', '${T}', 'q', 'published', '["a","b"]', 1),
      ('${Q(2)}', '${T}', 'old', 'archived', '["a","b"]', 1), ('${Q(3)}', '${T}', 'old, brought back', 'archived', '["a","b"]', 1), ('${Q(4)}', '${T}', 'refused', 'rejected', '["a","b"]', 1);`);
  const done = start(U);
  db.psql(`SELECT public.finalize_exam_session('${done}', '${U}', 1, 1, 1, 1, 1, '[{"question_id":"${Q(1)}","user_answer":"1","is_correct":true,"points_earned":1}]', 'manual', 60)`, SR);
  const running = start(U);
  const lost = start(V); // its paper is missing, so it must never be graded
  db.psql(`ALTER TABLE public.exam_papers DISABLE TRIGGER USER; DELETE FROM public.exam_papers WHERE session_id = '${lost}'; ALTER TABLE public.exam_papers ENABLE TRIGGER USER;
    INSERT INTO public.test_sessions (user_id, test_id, status, session_type, completed_at, content_state) VALUES ('${V}', '${T}', 'completed', 'exam', now(), 'legacy');`);
  const states = `SELECT id || content_state FROM public.test_sessions ORDER BY id`;
  const results = `SELECT id || status || coalesce(score::text, '-') FROM public.test_sessions UNION ALL SELECT md5(a::text) FROM public.attempts a ORDER BY 1`;
  const papers = [done, running].map((s) => paper(s).out[0]);
  const [before, resultsBefore] = [db.psql(states), db.psql(results)];

  db.psql(rollback('013'));
  assert.deepEqual(snapshot(db), snapshot(db012));
  assert.equal(db.tryPsql(`SELECT * FROM exam_history_013.session_states`, { role: 'authenticated', uid: U }).ok, false);
  assert.match(db.tryPsql(rollback('011')).err, /run rollback_012\.sql first/);
  assert.deepEqual(snapshot(db), snapshot(db012), 'the refused rollback changed nothing');
  db.psql(rollback('012'));
  db.psql(rollback('011'));
  assert.deepEqual(snapshot(db), snapshot(db010));
  assert.deepEqual(db.psql(results), resultsBefore);
  db.psql(`UPDATE public.questions SET status = 'pending_review' WHERE id = '${Q(3)}'; UPDATE public.questions SET text = 'edited meanwhile' WHERE id = '${Q(1)}'`);

  applyMigrationFiles(db, (f) => f >= '011' && f < '014');
  assert.deepEqual(snapshot(db), snapshot(db013));
  assert.deepEqual(db.psql(results), resultsBefore);
  assert.deepEqual([done, running].map((s) => paper(s).out[0]), papers, 'the papers as they were');
  assert.deepEqual(db.psql(states), before, 'including the session without its paper');
  assert.match(paper(lost).err, /missing or incomplete/);
  assert.deepEqual(db.psql(`SELECT status FROM public.questions ORDER BY id`), ['published', 'archived', 'pending_review', 'rejected']);
  assert.deepEqual(db.psql(`SELECT order_num IS NULL FROM public.questions WHERE id = '${Q(2)}'`), ['t']);
  assert.deepEqual(db.psql(`SELECT to_regnamespace('exam_history_013') IS NULL`), ['t'], 'taken back');
});
