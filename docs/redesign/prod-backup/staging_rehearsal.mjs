// Run: FP=docs/redesign/prod-backup/schema_fingerprint.sql node docs/redesign/prod-backup/staging_rehearsal.mjs
// Staging rehearsal: 001+002 (= production schema), seed prod-shaped data, apply 003-006,
// check data untouched and new objects work, then roll back and check the schema returns.
import fs from 'node:fs';
import path from 'node:path';
import { startPostgres } from '../../../tests/db/pg.js';
const ROOT = new URL('../../..', import.meta.url).pathname, M = path.join(ROOT, 'supabase/migrations');
const fp = fs.readFileSync(process.env.FP, 'utf8').replace(/order by 1,2/, '');
const fpq = `select k||'|'||n||(case when k='fn' then '' else '|'||h end) from (${fp}) x order by 1`;
const db = startPostgres();
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
try {
  db.psql(fs.readFileSync(path.join(ROOT, 'tests/db/supabase_stub.sql'), 'utf8'));
  for (const f of ['001_full_schema.sql', '002_fix_expired_session.sql']) db.psql(fs.readFileSync(path.join(M, f), 'utf8'));
  // Production's tier constraint (it also allows 'plus'); the repo's 001 lacks it.
  db.psql("ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_subscription_tier_check, ADD CONSTRAINT profiles_subscription_tier_check CHECK ((subscription_tier = ANY (ARRAY['free'::text, 'plus'::text, 'pro'::text])));");
  db.psql(`
    INSERT INTO auth.users (id, email) SELECT gen_random_uuid(), 'u'||g||'@x.test' FROM generate_series(1,62) g;
    INSERT INTO public.profiles (id, email, subscription_tier, subscription_until)
      SELECT id, email, CASE WHEN row_number() over () = 1 THEN 'plus' WHEN row_number() over () <= 3 THEN 'pro' ELSE 'free' END,
             CASE WHEN row_number() over () <= 3 THEN now() + interval '20 days' END FROM auth.users ON CONFLICT (id) DO UPDATE SET subscription_tier = EXCLUDED.subscription_tier, subscription_until = EXCLUDED.subscription_until;
    INSERT INTO public.mock_tests (id, title, subject, exam_system, duration_minutes, question_count) VALUES ('11111111-1111-4111-8111-111111111111','T','Matematika','dtm',180,90);
    INSERT INTO public.test_sessions (user_id, test_id, status, score, completed_at) SELECT id, '11111111-1111-4111-8111-111111111111', 'completed', 100, now() FROM auth.users LIMIT 50;`);
  const data = `select (select md5(string_agg(t::text, ',' order by id)) from public.profiles t)||(select md5(string_agg(t::text, ',' order by id)) from public.test_sessions t)||(select count(*) from public.profiles)`;
  const before = db.psql(data)[0];
  const schemaBefore = db.psql(fpq);
  for (const f of ['003_security_entitlements.sql', '004_exam_submission.sql', '005_presence_heartbeat.sql', '006_subscription_renewals.sql']) {
    const r = db.tryPsql(fs.readFileSync(path.join(M, f), 'utf8'));
    ok(r.ok, `apply ${f}${r.ok ? '' : ': ' + r.error}`);
  }
  const mid = db.psql(data)[0];
  // profiles/test_sessions rows: only the new nullable column essay_graded_at is added to test_sessions text form
  ok(db.psql(`select count(*) from public.profiles`)[0] === '62', 'profiles still 62 rows');
  ok(db.psql(`select count(*) from public.test_sessions where status='completed' and score=100`)[0] === '50', 'completed sessions and scores unchanged');
  ok(db.psql(`select string_agg(subscription_tier||':'||c, ',' order by subscription_tier) from (select subscription_tier, count(*) c from public.profiles group by 1) x`)[0] === 'free:59,plus:1,pro:2', 'tiers unchanged (free 59, plus 1, pro 2)');
  ok(before.endsWith('62') && mid.slice(0, 32) === before.slice(0, 32), 'profiles content byte-identical after migration');
  for (const fn of ['has_active_subscription()', 'finalize_exam_submission(', 'touch_presence()', 'admin_renew_subscription(']) ok(db.psql(fpq).some(r => r.includes(fn)), `exists: ${fn}`);
  const rb = db.tryPsql(fs.readFileSync(path.join(ROOT, 'docs/redesign/prod-backup/2026-12-18_rollback_003-006.sql'), 'utf8'));
  ok(rb.ok, 'rollback script runs' + (rb.ok ? '' : ': ' + rb.error));
  const after = db.psql(data)[0];
  ok(after === before, 'after rollback: profiles and sessions byte-identical to before');
  const schemaAfter = db.psql(fpq);
  const a = new Set(schemaAfter), b = new Set(schemaBefore);
  const diff = [...schemaBefore.filter(x => !a.has(x)).map(x => '- ' + x), ...schemaAfter.filter(x => !b.has(x)).map(x => '+ ' + x)];
  ok(diff.length === 0, 'after rollback: schema identical to before (functions by name, others by definition)' + (diff.length ? '\n' + diff.join('\n') : ''));
} finally { db.stop(); }
