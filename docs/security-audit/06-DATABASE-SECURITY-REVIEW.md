# 06 — Database and Supabase security review

**Sources**
- `supabase/migrations/001…007` (read in full)
- `temp_schema.sql` (legacy, UTF-16; reviewed through a converted copy)
- Local replay of every migration in a throwaway Postgres 16 (`tests/db/pg.js`)
- Read-only Supabase metadata for project `huypttxfusayjkacsuod`: `list_tables`, `list_migrations`, `list_edge_functions`, `get_advisors(security)`

**Not done:** `execute_sql` was **not** used. It is an `ask` rule in `.claude/settings.json`, and the brief bars access to real users' records. So live function ACLs (`proacl`) and policies were not read from the server.

## Schema and RLS coverage

| Table | RLS forced | User read | User write | Admin | Observations |
|---|---|---|---|---|---|
| profiles | yes | own | none direct; `update_my_profile` whitelist; insert of a plain free profile only (003) | all | Role and subscription cannot be self-assigned (tested) |
| mock_tests | yes | `is_hidden=false` | — | all | Audit trigger only here |
| questions | yes | only bookmarked, served, and not in an in-progress session | — | all | Keys protected from direct reads (reproduced) |
| test_sessions, session_questions, attempts | yes | own | **none** (RPC or service role only) | all | Good design |
| bookmarks | yes | own | insert/update only for served questions (003) | — | Tested |
| exam_integrity_events, error_reports | yes | — | insert own | read | Client-reported; not trusted for decisions |
| transactions | yes | own | insert own *pending* | all | Manual payments; no automation trusts this table |
| notifications | yes | own | update own (**any column**, SEC-08) | all | — |
| ip_blacklist, login_logs, admin_audit_logs | yes | — | — | admin | Written by the service role |
| user_presence | yes | — (admin) | `touch_presence` only | read | 005, tested |
| subscription_renewals | yes | — | — | `admin_renew_subscription` | 006, ledger, idempotent |

The advisor reported no "RLS disabled" or "policy exists but RLS disabled" items, and `list_tables` shows RLS enabled on all 16 tables.

## Privileges

- `GRANT ALL ON ALL TABLES` and `ALTER DEFAULT PRIVILEGES … GRANT ALL ON TABLES TO anon, authenticated` (`001:333-334`). This makes RLS the only barrier and turns any future table without RLS into an open table (SEC-14). It also lets every permissive UPDATE policy write every column (SEC-08).
- Function privileges (SEC-06):
  - 001, 003 and 007 revoke EXECUTE only `FROM PUBLIC`. Hosted Supabase's explicit grants to `anon` and `authenticated` remain, as the advisor confirms: 14 anon-executable and 16 authenticated-executable SECURITY DEFINER functions.
  - 004, 005 and 006 revoke correctly.
  - The test stub lacks hosted default ACLs, so local tests cannot catch this.
- Comment drift: `001:19-21` claims FORCE RLS restrains the service role. The service role has `BYPASSRLS`. The comment is misleading, though there is no vulnerability.

## SECURITY DEFINER function review

| Function | Defined | `search_path` pinned | Caller check | Verdict |
|---|---|---|---|---|
| `handle_new_user` (trigger) | 001; hardened in 007 (not applied) | yes | n/a | **SEC-04**: trusts `telegram_id` metadata (001); 007 leading-zero bypass |
| `is_admin` | 001 | yes | — | OK (granted to anon on purpose) |
| `create_exam_session` | 003 | yes | `auth.uid()`, suspension, hidden, schedule, premium | OK; allows retakes of completed tests |
| `generate_random_practice_session` | 003 | yes | `can_access_test` | OK for premium; `p_limit` capped at 200 (`003:175-177`); no explicit null-uid check (saved by NOT NULL) |
| `create_practice_session` | 003 | yes | `can_access_test OR was_served_question` | **SEC-01** (in-progress exams count as served) |
| `was_served_question` | 003 | yes | — | No status filter (root of SEC-01) |
| `check_practice_answer` | 001 | yes | owner, practice, in_progress, question in session, ≤3 attempts | **SEC-01** (key on first wrong attempt); SEC-13 (no row lock) |
| `get_practice_questions` | 001 | yes | ownership | No keys returned |
| `get_question_metadata` | 003 | yes | `can_access_test` filter | OK |
| `update_my_profile` | 001 | yes | own row, whitelist | OK |
| `finalize_exam_submission` | 004 | yes | service_role only, owner, status, expiry + grace, atomic | Good |
| `touch_presence` | 005 | yes | own, not suspended | Good |
| `admin_renew_subscription` | 006 | yes | `is_admin`, `FOR UPDATE`, `request_id` idempotency, 10-minute guard | Good |

## Storage

- `mock-test-pdfs`, `question-images` and `avatars` are **public** buckets. Admins write; avatar owners write in their own folder.
- Premium question images are reachable by anyone who has the URL. File names are not guessable from the client, but URLs appear in the bundle and network traffic for any user served the question. INFO.
- `avatars` accept owner uploads. The MIME/size limits are not visible in the migrations (dashboard setting) and could not be checked.

## Migration hygiene

- `001_full_schema.sql` header: "This has NOT been run against a live database". The project history instead records 003–006 applied over a 001+002 baseline.
- `temp_schema.sql` (legacy) contains weaker policies: `mock_tests USING (true)` and unrestricted profile insert. It is not applied by the tooling, but it is confusing to keep in the repository root.
- Rollback script and staging rehearsal exist for 003–006 (`docs/redesign/prod-backup/`), which is good practice.
- 007 is unapplied (SEC-04, SEC-22).

## Supabase platform settings (dashboard; not visible in repository)

| Setting | Observed | Note |
|---|---|---|
| Leaked-password protection | **Disabled** (advisor) | SEC-05 |
| Confirm e-mail | Unknown | The squatter-removal logic assumes it is on |
| Auth CAPTCHA | Unknown | Direct signup bypasses `/api/auth/register` Turnstile |
| Redirect URL allowlist | Unknown | Server side is an exact list |
| Storage size/MIME limits | Unknown | — |

## Scores

- **Database: 6/10.** Forced RLS everywhere and no direct user writes to results. Integrity-critical writes go through atomic, service-role-only RPCs, with good tests. It is let down by the key-oracle logic, the broad default grants and the incomplete revokes.
- **Supabase usage: 5/10.** The platform features are used correctly, but security depends on dashboard settings that are not codified. Leaked-password protection is off, project identity is ambiguous, and the hosted ACL behaviour is not reproduced in tests.
