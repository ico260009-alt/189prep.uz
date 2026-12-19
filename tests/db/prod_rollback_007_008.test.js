// Rehearsal of migrations 007 + 008 on a database shaped like production (Supabase project
// "test", huypttxfusayjkacsuod) as it was on 2026-12-18 before they were applied:
//   - the repository's 001-006 (production's schema was compared and matched),
//   - production's own EXECUTE privileges on every public function
//     (docs/redesign/prod-backup/2026-12-18_prod_function_acl_pre007.json),
//   - the platform's rls_auto_enable() event-trigger function,
//   - hosted Supabase's default privileges, which grant anon/authenticated/service_role
//     rights on every NEW table and function (the plain test cluster has none, so the
//     other suites cannot see an over-grant they would cause).
// Checks that 007+008 leave no new privilege to anon or authenticated beyond what each
// object states, and that docs/redesign/prod-backup/2026-12-18_prod_rollback_007-008.sql
// returns this database exactly to its starting schema and privileges.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const ACL = JSON.parse(read('docs/redesign/prod-backup/2026-12-18_prod_function_acl_pre007.json'));

const RLS_AUTO_ENABLE = `
CREATE OR REPLACE FUNCTION public.rls_auto_enable() RETURNS event_trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $f$
DECLARE cmd record;
BEGIN
  FOR cmd IN SELECT * FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') AND object_type IN ('table','partitioned table')
  LOOP
    IF cmd.schema_name = 'public' THEN
      EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
    END IF;
  END LOOP;
END;
$f$;`;

const DEFAULT_PRIVILEGES = `
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;`;

const prodGrants = () => Object.entries(ACL).map(([f, roles]) =>
  `REVOKE ALL ON FUNCTION public.${f} FROM PUBLIC, anon, authenticated, service_role;` +
  roles.map((r) => ` GRANT EXECUTE ON FUNCTION public.${f} TO ${r};`).join('')).join('\n');

const FP = `
select r from (
select 'fn|'||p.oid::regprocedure::text||'|'||md5(p.prosrc||'|'||p.prosecdef||'|'||coalesce(array_to_string(p.proconfig,','),'')) r from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
union all select 'acl|'||p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE')||','||exists(select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee=0 and x.privilege_type='EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
union all select 'pol|'||tablename||'.'||policyname||'|'||md5(coalesce(qual,'')||'|'||coalesce(with_check,'')||'|'||cmd||'|'||array_to_string(roles,',')) from pg_policies where schemaname='public'
union all select 'col|'||table_name||'.'||column_name||'|'||md5(data_type||'|'||is_nullable||'|'||coalesce(column_default,'')) from information_schema.columns where table_schema='public'
union all select 'con|'||conrelid::regclass::text||'.'||conname||'|'||md5(pg_get_constraintdef(oid)) from pg_constraint where connamespace='public'::regnamespace
union all select 'trg|'||tgrelid::regclass::text||'.'||tgname||'|'||md5(pg_get_triggerdef(t.oid)) from pg_trigger t where not tgisinternal
union all select 'tbl|'||table_name||'|'||string_agg(grantee||':'||privilege_type, ',' order by grantee, privilege_type) from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated','service_role','PUBLIC') group by table_name
) s order by r collate "C"`;
const snapshot = (db) => db.psql(FP).filter((l) => !l.includes('telegram_link_quarantine'));

let db; let start;
before(() => {
  db = startPostgres();
  applyMigrations(db, (f) => f < '007');
  db.psql(RLS_AUTO_ENABLE);
  db.psql(prodGrants());
  db.psql(DEFAULT_PRIVILEGES);
  start = snapshot(db);
  db.psql(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('11111111-1111-4111-8111-111111111111', 'student@example.com', '{"full_name":"Synthetic Student"}')`);
  applyMigrationFiles(db, (f) => f >= '007' && f < '009');
});
after(() => db?.stop());

test('the start state has production\'s effective EXECUTE privileges (snapshot before 007)', () => {
  const fresh = startPostgres();
  try {
    applyMigrations(fresh, (f) => f < '007');
    fresh.psql(RLS_AUTO_ENABLE);
    fresh.psql(prodGrants());
    for (const [fn, roles] of Object.entries(ACL)) {
      for (const r of ['anon', 'authenticated', 'service_role']) {
        const want = roles.includes(r) || roles.includes('PUBLIC') ? 't' : 'f';
        assert.equal(fresh.psql(`select has_function_privilege('${r}', 'public.${fn}', 'EXECUTE')`)[0], want, `${r} on ${fn}`);
      }
    }
  } finally { fresh.stop(); }
});

test('after 007+008 under default privileges, anon can execute no SECURITY DEFINER function but is_admin()', () => {
  const rows = db.psql(`select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef and has_function_privilege('anon', p.oid, 'EXECUTE') order by 1`);
  assert.deepEqual(rows, ['is_admin()']);
});

test('after 007+008 under default privileges, service-role-only functions are not executable by authenticated', () => {
  for (const f of ['test_schedule_sealed_for(uuid,uuid)', 'answer_key_locked_for(uuid,uuid)', 'answer_key_locked_tests(uuid,uuid[])',
    'claim_free_essay_grading(uuid,uuid,uuid)', 'complete_free_essay_grading(uuid,uuid)', 'release_free_essay_grading(uuid,uuid)',
    'close_sessions_on_suspension()', 'log_admin_change()']) {
    assert.equal(db.psql(`select has_function_privilege('authenticated', 'public.${f}', 'EXECUTE')`)[0], 'f', f);
    assert.equal(db.psql(`select has_function_privilege('anon', 'public.${f}', 'EXECUTE')`)[0], 'f', f);
  }
  for (const f of ['claim_free_essay_grading(uuid,uuid,uuid)', 'answer_key_locked_tests(uuid,uuid[])']) {
    assert.equal(db.psql(`select has_function_privilege('service_role', 'public.${f}', 'EXECUTE')`)[0], 't', f);
  }
});

test('after 007+008 under default privileges, the new tables are read-only for users and closed to anon', () => {
  for (const t of ['free_essay_gradings', 'telegram_link_quarantine']) {
    for (const p of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
      assert.equal(db.psql(`select has_table_privilege('authenticated', 'public.${t}', '${p}')`)[0], 'f', `${t} ${p}`);
    }
    assert.equal(db.psql(`select has_table_privilege('anon', 'public.${t}', 'SELECT')`)[0], 'f', t);
    assert.equal(db.psql(`select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.${t}'::regclass`)[0], 't', t);
  }
});

test('signup still creates a profile after 007+008 (handle_new_user finds clean_display_text)', () => {
  assert.equal(db.psql(`select full_name from public.profiles where id = '11111111-1111-4111-8111-111111111111'`)[0], 'Synthetic Student');
  db.psql(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('22222222-2222-4222-8222-222222222222', 'tg_12345@t.me', '{"telegram_id":"12345","full_name":"Tg  User"}')`);
  assert.deepEqual(db.psql(`select telegram_id||'|'||full_name from public.profiles where id = '22222222-2222-4222-8222-222222222222'`), ['12345|Tg User']);
});

test('the production rollback returns the schema and privileges exactly to the start state', () => {
  db.psql(read('docs/redesign/prod-backup/2026-12-18_prod_rollback_007-008.sql'));
  assert.deepEqual(snapshot(db), start);
  assert.equal(db.psql(`select count(*) from public.profiles`)[0], '2');
});

test('007 and 008 apply again after the production rollback', () => {
  applyMigrationFiles(db, (f) => f >= '007' && f < '009');
  assert.equal(db.psql(`select to_regclass('public.free_essay_gradings') is not null`)[0], 't');
});
