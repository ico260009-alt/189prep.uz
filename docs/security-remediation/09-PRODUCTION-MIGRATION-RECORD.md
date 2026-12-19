# 09 — Production migration record: 007 + 008 (2026-12-18)

The owner asked for migration 008 to be applied to the production database after the project had been
identified beyond doubt, backed up and verified. This file records what was checked, what was changed and
what was verified, in order. No Vercel setting, environment variable, domain or deployment was changed.
No other Supabase project was touched.

## 1. Identification of the production database (resolves SEC-22 / blocker B1)

| Check | Result |
|---|---|
| Supabase account: projects named `test` | exactly one: ref `huypttxfusayjkacsuod`, region ap-northeast-1, ACTIVE_HEALTHY, Postgres 17. Three other projects (`unin.uz`, `ico260009-alt's Project`, `school-policy`) were not touched. `fleiexbcgxrfsfyjrdbn` (the repo's frontend fallback) is not in this account. |
| Vercel project serving the domain | team `jamshidbke`, project `189prep.uz` (`prj_ux4d…`): domains `189prep.uz` (308 → `www.189prep.uz`), `www.189prep.uz`, `189prepuz.vercel.app`. |
| Live production deployment | `dpl_9Gh6…`, READY, from `main` @ `73a26fe` (an ancestor of this branch). |
| Supabase URL compiled into the live bundle | `/assets/index-CYnPI9-g.js` (one GET of the public asset) contains exactly one Supabase origin: `https://huypttxfusayjkacsuod.supabase.co`. The `fleiexbcgxrfsfyjrdbn` fallback does not occur. |
| Server side | `server.js:36` uses the same variable (`VITE_SUPABASE_URL`, targets production + preview). The env value is a *sensitive* variable and was not decrypted. |
| Traffic on the project | API logs of `huypttxfusayjkacsuod` for the same day: browser traffic from Uzbek ISPs (Uzbektelekom, Ucell, IPLUS, Uzmobile) and `node` traffic from AWS (the Vercel functions). |

Conclusion: `huypttxfusayjkacsuod` is the production database of 189prep.uz. The references to
`fleiexbcgxrfsfyjrdbn` in `src/lib/supabase.js:3` (fallback, unused in production because the env var is set),
`docs/redesign/auth-registration.md:3` and `EXECUTION_PROGRESS.md:14` are stale.

## 2. Pre-migration state

- Applied migrations: 003, 004, 005, 006. **007 was not applied.** 008 calls `public.clean_display_text()`,
  which 007 creates; PL/pgSQL does not check this at CREATE time, so 008 alone would have applied cleanly and
  then broken every new signup. 007 was therefore applied first (it changes no data; its rollback is tested).
- Schema compared with a local build of the repository's 001–006 (columns, constraints, policies, table
  grants, triggers, function bodies, effective EXECUTE privileges): **identical** except
  (a) comments stripped from three function bodies (bodies equal after removing comments and whitespace),
  (b) the platform's `public.rls_auto_enable()` event-trigger function, and
  (c) Supabase's default EXECUTE grants to `anon` and `service_role` on every function. (c) is why
  `rollback_008.sql`, generated on a plain Postgres, would **not** restore production's privileges; a
  production-specific rollback was built (§3).
- Data the migrations could change: 0 profiles with a Telegram link (quarantine would move 0 rows),
  0 suspended accounts. 63 profiles / 63 auth users, 1 admin.

## 3. Backup and its verification

1. **Data snapshot** in the production database: schema `backup_pre_007_008`, a full copy of all 16
   `public` tables (3,906 rows), RLS forced with no policies, no privileges for `anon`/`authenticated`,
   no `USAGE` on the schema for them, not in the API's exposed schemas. Verified per table: row count
   and md5 of all rows (ordered) equal to the source — 16/16.
   No copy of user data left the database.
2. **Schema rollback built from production itself**:
   `docs/redesign/prod-backup/2026-12-18_prod_rollback_007-008.sql` (generator
   `gen_prod_rollback_007_008.mjs`): `rollback_008.sql` + `rollback_007.sql` + production's exact
   pre-migration EXECUTE privileges (`2026-12-18_prod_function_acl_pre007.json`, read from `pg_proc.proacl`).
3. **Rehearsal** `tests/db/prod_rollback_007_008.test.js` (7 tests, pass) on a production-shaped database:
   001–006 + production's privileges + `rls_auto_enable()` + hosted Supabase's default privileges for new
   objects. It checks that after 007+008 `anon` can execute no SECURITY DEFINER function except `is_admin()`,
   the service-role-only functions are not executable by `authenticated`, the new tables are read-only for
   users and closed to `anon`, signup still creates a profile, the production rollback returns schema **and**
   privileges exactly to the start, and 007/008 apply again afterwards.
4. Platform backups: the Supabase project's own scheduled backups were not inspected (no tool access);
   the owner can confirm them in the dashboard (Database → Backups).

## 4. Applied

| Migration | Recorded version | Content |
|---|---|---|
| `007_signup_profile_hardening` | 20261218142625 | file content verbatim |
| `008_exam_integrity_remediation` | 20261218142814 | file content from `BEGIN;` to `COMMIT;` (header comment replaced by a one-line reference) |

## 5. Post-migration verification (production)

| Check | Result |
|---|---|
| Fingerprint vs the local production-shaped 001–008 build (same query): byte-exact md5 of the 18 function bodies 007/008 define, 30 function ACLs, 35 policies, 151 columns, 64 constraints, 7 triggers, 19 table-grant sets, RLS flags of 18 tables | **all 8 categories identical** |
| 007 bodies (`clean_display_text`, `handle_new_user`, `update_my_profile`) | byte-identical to the repository |
| Data: all 16 tables vs `backup_pre_007_008` (count + md5 of every row) | **16/16 identical** — the migrations changed no row |
| `telegram_link_quarantine` / `free_essay_gradings` / Telegram links | 0 / 0 / 0 |
| RLS | enabled and forced on all 18 public tables (16 + 2 new) |
| Security advisors | "anon can execute SECURITY DEFINER": **14 → 1** (`is_admin()`, intentional: public policies call it; returns false without a JWT). "authenticated can execute SECURITY DEFINER": 16 → 17 (+ `answer_key_locked`, intended for signed-in users). No new finding of any other type. 16 INFO notices are the deny-all backup tables. Leaked-password protection still disabled (owner setting). |
| Live probes (each in a rolled-back transaction, synthetic user id, no data touched) | `anon` → `check_practice_answer`: permission denied. `authenticated` → `claim_free_essay_grading`: permission denied. `authenticated` → `check_practice_answer` on a foreign session: rejected by the new body ("Invalid or expired or unauthorized session"). |
| Postgres error log since the apply | no errors |

### Compatibility with the server that is live now (`main` @ `73a26fe`, NOT the remediated server)

- Every server-side RPC (`create_exam_session`, `generate_random_practice_session`, `create_practice_session`,
  `check_practice_answer`) runs as the user (`getUserSupabase`, role `authenticated`), which 008 still grants;
  `finalize_exam_submission` runs as `service_role` (unchanged). SPA RPCs (`touch_presence`,
  `admin_renew_subscription`, `get_practice_questions`, `get_question_metadata`, `update_my_profile`) are all
  called after sign-in. Nothing the live app calls was revoked.
- Telegram signup on the live server mints `tg_<id>@t.me` with `telegram_id: <id>`, which 007/008 accept.
- Behaviour changes users of the live app can see: a sealed answer key (exam in progress, or a scheduled mock
  before it opens / while it is live and not completed) is refused by `check_practice_answer`, and so is a
  suspended account; the live server does not recognise these messages and answers 500 instead of 403
  `answer_locked` / `account_unavailable` (the remediated server maps them).
- Still open until the remediated server is deployed: the live `POST /api/submit-exam` grades a custom test
  (practice session) and returns the keys of its questions without the seal check. New practice sessions can
  no longer admit sealed questions (008), but a practice session created before 14:28 UTC that contains
  questions of a now-sealed test could still reveal them through submit-exam. SEC-02 (AI/PDF endpoints),
  the API half of SEC-07/18, SEC-03's server side, SEC-04's sign-in path and the hardening items in
  `server.js` are likewise only closed by the deployment.
- **Not observed yet:** there was no user traffic between the apply (14:28 UTC) and this record, so no live
  request has been seen succeeding against the migrated database. Check the API logs after the next
  sessions (Supabase → Logs → API, `/rest/v1/rpc/*` status codes).

## 6. Rollback (if needed)

1. Roll the application back first if the remediated server has been deployed.
2. Run `docs/redesign/prod-backup/2026-12-18_prod_rollback_007-008.sql` in the SQL editor of
   `huypttxfusayjkacsuod` (single transaction). Lost: rows in `free_essay_gradings` written after the apply.
3. Data recovery, if ever needed: `backup_pre_007_008.<table>` holds every row as of 14:24 UTC.
4. Drop `backup_pre_007_008` once 007/008 and the server deployment are confirmed
   (`DROP SCHEMA backup_pre_007_008 CASCADE;`). It holds personal data (a copy of `profiles`, `login_logs`).

## 7. Server deployment (2026-12-18, owner-confirmed)

- Preview of `91b4630` checked first: `/api/health` 200 `db: ok`, SPA served, both CSP headers present.
- PR #1 merged into `main` as `90d5dde`; Vercel production deployment `dpl_B3BAKAS4…` READY (17:28 UTC).
- Live `www.189prep.uz`: serves the new bundle (`index-BGTYk1NC.js`), `Content-Security-Policy-Report-Only`
  present, `/api/health` 200 `db: ok`, `POST /api/detect-boxes` without a session → 401 (SEC-02).
- Vercel runtime errors since the deploy: none.
- Rollback: promote the previous production deployment `dpl_9Gh6…` (`73a26fe`) in Vercel; the database
  can stay migrated (the old server is compatible, §5).
- Not verified by hand: signed-in flows (exam, practice check, essay grading, admin) on production; watch the
  API logs and Vercel runtime errors over the next sessions.
