// docs/redesign/prod-backup/rollback_011.sql returns an 011 database to the 010 schema
// without touching results, and 011 applies again afterwards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const ROLLBACK = read('docs/redesign/prod-backup/rollback_011.sql');
const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal order by 1`;
const POL = `select policyname from pg_policies where schemaname='storage' order by 1`;
const snapshot = (db) => [FP, ACL, TRG, POL].flatMap((q) => db.psql(q));
const T = 'a0000000-0000-4000-8000-000000000009';
const U = '11111111-1111-4111-8111-111111111111';

let db010; let db;
before(() => {
  if (skip) return;
  db010 = startPostgres(); applyMigrations(db010, (f) => f < '011');
  db = startPostgres(); applyMigrations(db, (f) => f < '012');
});
after(() => { db010?.stop(); db?.stop(); });

test('rollback_011.sql restores the 010 schema and privileges and keeps results', { skip }, () => {
  db.psql(`INSERT INTO auth.users (id, email) VALUES ('${U}', 's@example.com');
    INSERT INTO public.mock_tests (id, title, subject, pdf_url) VALUES ('${T}', 'T', 'S', 'exam-pdfs/x.pdf');
    INSERT INTO public.test_sessions (user_id, test_id, status, score, completed_at) VALUES ('${U}', '${T}', 'completed', 4.2, now());`);
  const before = snapshot(db);
  const refused = db.tryPsql(ROLLBACK);
  assert.match(refused.err, /private exam PDFs/);
  assert.deepEqual(snapshot(db), before);
  db.psql(`UPDATE public.mock_tests SET pdf_url = NULL`);
  db.psql(ROLLBACK);
  assert.deepEqual(snapshot(db), snapshot(db010));
  assert.deepEqual(db.psql('select score from public.test_sessions'), ['4.2']);
  assert.deepEqual(db.psql(`select public from storage.buckets where id = 'exam-pdfs'`), ['f'], 'the bucket stays private');
});

test('011 applies again, twice', { skip }, () => {
  applyMigrationFiles(db, (f) => f.startsWith('011'));
  applyMigrationFiles(db, (f) => f.startsWith('011'));
  assert.deepEqual(snapshot(db).length > snapshot(db010).length, true);
});
