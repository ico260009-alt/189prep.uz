// docs/redesign/prod-backup/rollback_009.sql must return a 009 database to the 008 schema
// (functions, policies, columns, constraints, triggers and effective EXECUTE privileges)
// without touching existing rows, refuse while a question uses a 009-only type, and 009
// must apply again afterwards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal order by 1`;
const snapshot = (db) => [...db.psql(FP), ...db.psql(ACL), ...db.psql(TRG)];

const USER = '11111111-1111-4111-8111-111111111111';
const TEST = 'a0000000-0000-4000-8000-000000000009';
const Q = 'b0000000-0000-4000-8000-000000000009';

let db008; let db009;
before(() => {
  if (skip) return;
  db008 = startPostgres(); applyMigrations(db008, (f) => f < '009');
  db009 = startPostgres(); applyMigrations(db009, (f) => f < '014');
});
after(() => { db008?.stop(); db009?.stop(); });

test('rollback_009.sql restores the 008 schema and privileges and keeps results', { skip }, () => {
  db009.psql(`
    INSERT INTO auth.users (id, email) VALUES ('${USER}', 'student@example.com');
    INSERT INTO public.mock_tests (id, title, subject, is_hidden) VALUES ('${TEST}', 'T', 'S', false);
    INSERT INTO public.questions (id, test_id, order_num, text, status, options, correct_option_index) VALUES ('${Q}', '${TEST}', 1, 'q', 'published', '["a","b"]', 0);
    INSERT INTO public.test_sessions (user_id, test_id, status, score, completed_at)
      VALUES ('${USER}', '${TEST}', 'completed', 4.2, now());
    INSERT INTO public.attempts (user_id, test_id, question_id, is_correct, points_earned)
      VALUES ('${USER}', '${TEST}', '${Q}', true, 4.2);`);

  for (const n of ['013', '012']) db009.psql(read(`docs/redesign/prod-backup/rollback_${n}.sql`)); // later migrations first
  db009.psql(read('docs/redesign/prod-backup/rollback_011.sql'));

  // Refused (and nothing changed) while a 009-only question type is in use.
  db009.psql(`UPDATE public.questions SET question_type = 'numeric', correct_answer_text = '2' WHERE id = '${Q}'`);
  const before = snapshot(db009);
  const refused = db009.tryPsql(read('docs/redesign/prod-backup/rollback_009.sql'));
  assert.equal(refused.ok, false);
  assert.match(refused.err, /questions_question_type_check/);
  assert.deepEqual(snapshot(db009), before, 'a refused rollback must leave the schema as it was');

  db009.psql(`UPDATE public.questions SET question_type = 'written' WHERE id = '${Q}'`);
  db009.psql(read('docs/redesign/prod-backup/rollback_009.sql'));
  assert.deepEqual(snapshot(db009), snapshot(db008));
  assert.deepEqual(db009.psql(`select score from public.test_sessions`), ['4.2']);
  assert.deepEqual(db009.psql(`select count(*) from public.attempts`), ['1']);
});

test('009 applies again after the rollback', { skip }, () => {
  applyMigrationFiles(db009, (f) => f.startsWith('009'));
  assert.deepEqual(db009.psql(`select to_regclass('public.exam_session_answers') is not null`), ['t']);
});
