// Usage: node docs/redesign/prod-backup/gen_rollback_008.mjs  (needs a local Postgres, as tests/db).
// Generates docs/redesign/prod-backup/rollback_008.sql from a throwaway Postgres built with
// migrations 001-007, and verifies it: 001-008 + rollback must fingerprint like 001-007
// (apart from the kept telegram_link_quarantine table).
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const { startPostgres, applyMigrations, applyMigrationFiles } = await import(path.join(ROOT, 'tests/db/pg.js'));
const REPLACED = ['check_practice_answer', 'create_practice_session', 'generate_random_practice_session', 'get_question_metadata', 'get_practice_questions', 'handle_new_user'];
const FP = fs.readFileSync(path.join(ROOT, 'docs/redesign/prod-backup/schema_fingerprint.sql'), 'utf8');
// Effective EXECUTE per role (a NULL default ACL and an equal explicit ACL compare equal).
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE')||','||exists(select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee=0 and x.privilege_type='EXECUTE') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal and tgrelid::regclass::text like 'public.%' or (not tgisinternal and tgrelid::regclass::text not like '%.%') order by 1`;

const a = startPostgres();
let sql;
try {
  applyMigrations(a, (f) => f < '008');
  // base64: the psql helper drops blank output lines, which would alter function bodies.
  const defs = REPLACED.map((fn) => Buffer.from(a.psql(`select encode(convert_to(string_agg(pg_get_functiondef(p.oid), E';\\n\\n') || ';', 'UTF8'), 'base64') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='${fn}'`).join(''), 'base64').toString('utf8'));
  // Exact pre-008 EXECUTE privileges of every function that exists before 008.
  const grants = a.psql(`
    select format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role;', p.oid::regprocedure)
      || coalesce((select string_agg(format(' GRANT EXECUTE ON FUNCTION %s TO %s;', p.oid::regprocedure,
                       case when x.grantee = 0 then 'PUBLIC' else quote_ident(r.rolname) end), '')
                   from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                   left join pg_roles r on r.oid = x.grantee
                   where x.privilege_type = 'EXECUTE' and (x.grantee = 0 or r.rolname in ('anon','authenticated','service_role'))), '')
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosecdef
      and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')
    order by p.oid::regprocedure::text`);
  sql = `-- Rollback for supabase/migrations/008_exam_integrity_remediation.sql.
-- GENERATED from a database built with migrations 001-007 (function bodies via
-- pg_get_functiondef, EXECUTE privileges via aclexplode) and VERIFIED: applying 001-008
-- and then this file gives the same schema fingerprint (schema_fingerprint.sql) and the
-- same function privileges as 001-007, except for telegram_link_quarantine (kept, see
-- below). Generator: gen_rollback_008.mjs. Check: tests/db/rollback008.test.js.
--
-- ORDER: roll the application (server.js) back first. The remediated server calls
-- claim_free_essay_grading and answer_key_locked_tests; against a rolled-back database it
-- fails closed (free essay grading answers 503, custom-test results withhold all keys).
--
-- DATA: free_essay_gradings is dropped (the 007-era server counts free gradings with
-- test_sessions.essay_graded_at instead, so users regain at most one free grading per
-- essay they already used). telegram_link_quarantine is KEPT: it holds the Telegram links
-- that 008 detached from accounts that did not own them. Restoring them would re-open
-- audit SEC-04; the statement to do so on purpose is at the end, commented out.
-- Rows written by the new triggers (audit log rows, abandoned sessions) are left as they are.
BEGIN;

DROP TRIGGER IF EXISTS trg_profiles_close_sessions_on_suspension ON public.profiles;
DROP TRIGGER IF EXISTS trg_guard_notification_update ON public.notifications;
DROP TRIGGER IF EXISTS trg_audit_admin_profiles ON public.profiles;
DROP TRIGGER IF EXISTS trg_audit_admin_questions ON public.questions;
DROP TRIGGER IF EXISTS trg_audit_admin_transactions ON public.transactions;
DROP TRIGGER IF EXISTS trg_audit_admin_ip_blacklist ON public.ip_blacklist;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_telegram_id_reserved_email;

DROP FUNCTION IF EXISTS public.claim_free_essay_grading(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.complete_free_essay_grading(uuid, uuid);
DROP FUNCTION IF EXISTS public.release_free_essay_grading(uuid, uuid);
DROP TABLE IF EXISTS public.free_essay_gradings;
DROP FUNCTION IF EXISTS public.close_sessions_on_suspension();
DROP FUNCTION IF EXISTS public.guard_notification_update();
DROP FUNCTION IF EXISTS public.log_admin_change();

-- Functions 008 replaced, as they were after 007.
${defs.join('\n\n')}

-- Seal predicates are dropped after the functions that called them were restored.
DROP FUNCTION IF EXISTS public.answer_key_locked(uuid);
DROP FUNCTION IF EXISTS public.answer_key_locked_tests(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.answer_key_locked_for(uuid, uuid);
DROP FUNCTION IF EXISTS public.test_schedule_sealed_for(uuid, uuid);

-- EXECUTE privileges of the SECURITY DEFINER functions exactly as after 007 (008 section 8
-- had revoked anon/PUBLIC). Extension functions are not touched.
${grants.join('\n')}

COMMIT;

-- Deliberately NOT run (re-opens SEC-04): re-attach the quarantined Telegram links.
-- UPDATE public.profiles p SET telegram_id = q.telegram_id, telegram_username = q.telegram_username
--   FROM public.telegram_link_quarantine q WHERE q.profile_id = p.id AND p.telegram_id IS NULL;
`;
  var fp007 = a.psql(FP); var acl007 = a.psql(ACL); var trg007 = a.psql(TRG);
} finally { a.stop(); }

const out = path.join(ROOT, 'docs/redesign/prod-backup/rollback_008.sql');
fs.writeFileSync(out, sql);

const b = startPostgres();
try {
  applyMigrations(b);
  // some data so the rollback runs on a non-empty schema
  b.psql(fs.readFileSync(out, 'utf8'));
  const keep = (l) => !l.includes('telegram_link_quarantine');
  const fp = b.psql(FP).filter(keep); const acl = b.psql(ACL); const trg = b.psql(TRG);
  const diff = (x, y) => [...x.filter((l) => !y.includes(l)).map((l) => '- ' + l), ...y.filter((l) => !x.includes(l)).map((l) => '+ ' + l)];
  const d = [...diff(fp007.filter(keep), fp), ...diff(acl007, acl), ...diff(trg007, trg)];
  console.log(d.length ? 'DIFF:\n' + d.join('\n') : 'ROLLBACK VERIFIED: fingerprint, function ACLs and triggers equal 001-007');
  // re-applying 008 after rollback works (roll forward again)
  applyMigrationFiles(b, (f) => f.startsWith('008'));
  console.log('re-apply 008 after rollback: ok');
} finally { b.stop(); }
