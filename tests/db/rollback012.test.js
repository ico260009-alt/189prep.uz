// docs/redesign/prod-backup/rollback_012.sql returns a 012 database to the 011 schema, keeps
// every result and stored paper, and 012 applies again and finds the papers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const ROLLBACK = read('docs/redesign/prod-backup/rollback_012.sql');
const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE')||','||p.prosecdef||','||p.provolatile::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal order by 1`;
const IDX = `select indexdef from pg_indexes where schemaname='public' order by 1`;
// Papers kept by a rollback sit in their own schema.
const snapshot = (d) => [FP, ACL, TRG, IDX].flatMap((q) => d.psql(q)).filter((l) => !l.startsWith('exam_history_012.'));
const U = '11111111-1111-4111-8111-111111111111';
const T = 'a0000000-0000-4000-8000-000000000001';
const Q = 'b0000000-0000-4000-8000-000000000001';
const Q2 = 'b0000000-0000-4000-8000-000000000002';

let db011; let empty; let db;
before(() => {
  if (skip) return;
  db011 = startPostgres(); applyMigrations(db011, (f) => f < '012');
  empty = startPostgres(); applyMigrations(empty, (f) => f < '013');
  db = startPostgres(); applyMigrations(db, (f) => f < '013');
});
after(() => { db011?.stop(); empty?.stop(); db?.stop(); });

test('rollback of an unused 012 leaves exactly 011', { skip }, () => {
  empty.psql(ROLLBACK);
  assert.deepEqual(snapshot(empty), snapshot(db011));
  assert.deepEqual(empty.psql(`select to_regnamespace('exam_history_012') is null`), ['t']);
});

test('with data: 011 again, results and papers kept, and 012 takes the papers back', { skip }, () => {
  const paper = (sid) => db.psql(`SELECT public.exam_session_paper('${sid}')`, { role: 'service_role' })[0];
  db.psql(`INSERT INTO auth.users (id, email) VALUES ('${U}', 's@example.com');
    INSERT INTO public.mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count) VALUES ('${T}', 'T', 'S', 'milliy_sertifikat', false, 60, 1);
    INSERT INTO public.questions (id, test_id, text, status, options, correct_option_index) VALUES ('${Q}', '${T}', 'q', 'published', '["a","b"]', 1), ('${Q2}', '${T}', 'old', 'archived', '["a","b"]', 1);`);
  const sid = db.psql(`SELECT public.create_exam_session('${T}')`, { role: 'authenticated', uid: U })[0];
  db.psql(`SELECT public.finalize_exam_session('${sid}', '${U}', 1, 1, 1, 1, 1, '[{"question_id":"${Q}","user_answer":"1","is_correct":true,"points_earned":1}]', 'manual', 60)`, { role: 'service_role' });
  const pid = db.psql(`INSERT INTO public.test_sessions (user_id, status, session_type) VALUES ('${U}', 'in_progress', 'practice') RETURNING id`)[0];
  db.psql(`INSERT INTO public.session_questions (session_id, question_id) VALUES ('${pid}', '${Q}')`);
  const before = paper(sid);
  const version = db.psql(`SELECT version_id FROM public.session_questions`)[0];

  db.psql(ROLLBACK);
  assert.deepEqual(snapshot(db), snapshot(db011));
  assert.deepEqual(db.psql(`SELECT score, status FROM public.test_sessions WHERE id = '${sid}'`), ['1|completed']);
  assert.deepEqual(db.psql(`SELECT count(*) FROM public.attempts`), ['1']);
  assert.deepEqual(db.psql(`SELECT status FROM public.questions WHERE id = '${Q2}'`), ['rejected']);
  assert.equal(db.tryPsql(`SELECT count(*) FROM exam_history_012.exam_papers`, { role: 'authenticated', uid: U }).ok, false);
  assert.equal(db.tryPsql(`DELETE FROM public.questions WHERE id = '${Q}'`).ok, false, 'its stored version still protects it');

  db.psql(`UPDATE public.questions SET text = 'changed meanwhile' WHERE id = '${Q}'`);
  applyMigrationFiles(db, (f) => f.startsWith('012'));
  assert.equal(paper(sid), before);
  assert.equal(db.psql(`SELECT version_id FROM public.session_questions`)[0], version);
  assert.equal(db.tryPsql(`DELETE FROM public.question_versions`).ok, false);
  const fresh = empty; // rolled back above; apply 012 again there for the reference schema
  applyMigrationFiles(fresh, (f) => f.startsWith('012'));
  assert.deepEqual(snapshot(db), snapshot(fresh));
});
