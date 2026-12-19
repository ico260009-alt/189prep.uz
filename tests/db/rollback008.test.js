// docs/redesign/prod-backup/rollback_008.sql must return a 008 database to the 007 schema
// (functions, policies, columns, constraints, triggers and effective EXECUTE privileges),
// keeping only telegram_link_quarantine, and 008 must apply again afterwards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal order by 1`;
const snapshot = (db) => [...db.psql(FP), ...db.psql(ACL), ...db.psql(TRG)].filter((l) => !l.includes('telegram_link_quarantine'));

let db007; let db008;
before(() => {
  db007 = startPostgres(); applyMigrations(db007, (f) => f < '008');
  db008 = startPostgres(); applyMigrations(db008, (f) => f < '009');
});
after(() => { db007?.stop(); db008?.stop(); });

test('rollback_008.sql restores the 007 schema and privileges', () => {
  db008.psql(`INSERT INTO auth.users (id, email) VALUES ('11111111-1111-4111-8111-111111111111', 'student@example.com')`);
  db008.psql(read('docs/redesign/prod-backup/rollback_008.sql'));
  assert.deepEqual(snapshot(db008), snapshot(db007));
  assert.equal(db008.psql(`select count(*) from public.profiles`)[0], '1');
});

test('migration 008 can be applied again after the rollback', () => {
  applyMigrationFiles(db008, (f) => f.startsWith('008'));
  assert.equal(db008.psql(`select to_regclass('public.free_essay_gradings') is not null`)[0], 't');
});
