# 02 — Security fix register

Every finding of the audit (`docs/security-audit/04-SECURITY-FINDINGS.md`, verdicts in
`15-FP-CHECK-VERIFICATION.md`), with what was done and how it was verified.

Base revision: `5f45f45` (end of audit). Fixed revision: branch `claude/epic-wright-66e1d9`.

**Statuses used**

- *Fixed and verified*: the fix has a regression test that fails on the base revision and
  passes after the fix, and the post-patch validation run (doc 08) confirms it.
- *Fixed, verified locally only*: as above, but the property also depends on a production
  setting or on migration 008 being applied, which has not happened anywhere.
- *Requires production configuration*: nothing to change in the repository.
- *Blocked by missing external information*.
- *Intentionally deferred*: with the reason.

Important for every database fix: **migration 008 has not been applied to any Supabase
project.** The repository is fixed; production is not, until a person applies 008 to the
correct project (see 04 and 07).

## Confirmed vulnerabilities

| ID | Severity (audit) | Fix | Location | Regression tests | Status |
|---|---|---|---|---|---|
| SEC-01 | High (CVSS 7.1) | Answer keys sealed while the user has the test's exam in progress (until `expires_at` + 60 s, the same grace the submit uses). `check_practice_answer` refuses sealed questions before counting or grading; both practice admission paths and random practice exclude them; custom-test results withhold keys of sealed tests (fail closed). | `008` §1–2; `server.js` `withholdSealedKeys`, `/api/check-answer` | `tests/db/remediation.test.js` "SEC-01" (7), `tests/api/remediation.test.js` "SEC-01" (3) | Fixed and verified (DB part needs 008 applied) |
| SEC-01b | High (variant) | Scheduled mocks sealed before `available_from`, and during the window for users who have not completed them. Metadata of unopened tests hidden. Admins are never sealed out. | `008` §1–2 | DB "SEC-01b" (7) | Fixed and verified (needs 008 applied) |
| SEC-02 | Medium | `/parse-pdf`, `/api/detect-boxes`, `/api/parse-cropped` require an active admin (`requireAdmin`); the 20 MB body is parsed only after the check. | `lib/entitlements.js`, `server.js` | API "SEC-02" (18) | Fixed and verified |
| SEC-03 | Medium | One free AI essay grading per (user, essay question), claimed atomically in the database (`free_essay_gradings`, `claim_free_essay_grading`). New sessions, retakes, devices and parallel requests get no second one. A provider failure releases the claim (the user is not charged). Claim errors fail closed (503). Subscribers unchanged. No pricing policy invented: the existing rule "a free mock's essay is graded once" is kept, only made per user instead of per session. | `008` §5, `server.js` `authorizeEssayGrading`, `settleEssayClaim` | API "SEC-03" (8), DB "SEC-03" (5, incl. 5 concurrent claims → 1 winner) | Fixed and verified (needs 008 applied; without it free grading answers 503) |
| SEC-04 | Medium | Not solved by letting users overwrite Telegram ids. (1) Only canonical ids (`^[1-9][0-9]{0,14}$`) are accepted, in the server and in `handle_new_user`. (2) Existing links on accounts whose e-mail is not `tg_<id>@t.me` are moved to an admin-only quarantine table and detached. (3) A CHECK constraint keeps a Telegram id only on its reserved address. (4) A concurrent first login retries sign-in instead of answering 409. A confirmed account holding a reserved address is still never deleted automatically. | `008` §4, `server.js` `/api/auth/telegram` | API "SEC-04" (8), DB "SEC-04" (2), upgrade suite (3) | Fixed, verified locally only: depends on 008 and on "Confirm email" being ON in Supabase Auth (see 07) |
| SEC-07 | Low | Suspended accounts are refused (403 `account_unavailable`) on get-exam-questions, submit-exam, start-practice, check-answer, grade-answer; practice RPCs refuse them; suspending a user abandons their in-progress sessions. **Policy for existing attempts:** completed sessions, attempts and results of a suspended user are kept unchanged (they are records, and an admin may reinstate the account); only unfinished sessions are closed. | `server.js`, `lib/entitlements.js`, `008` §2–3 | API "SEC-07" (6), DB "SEC-07" (3) | Fixed and verified |

## Additional confirmed weaknesses

| ID | Fix | Tests | Status |
|---|---|---|---|
| SEC-13 attempt-cap race | `check_practice_answer` locks the `session_questions` row (`FOR UPDATE`). | DB "SEC-13": real concurrency test with two connections (one holds the lock for 1 s) → `attempt_count` stays 3, exactly one call succeeds | Fixed and verified |
| SEC-18 input validation | `/api/check-answer`: UUIDs validated; answer must be a non-empty string ≤ 2000 chars or a non-negative integer; database errors mapped to fixed messages (no DB text reflected). `/api/start-practice`: subject, count (1–200), difficulty, questionIds validated. The SQL `p_limit` cap of 200 is kept. RPCs refuse NULL/empty/oversized answers before counting an attempt; MCQ indices capped at 9 digits (no integer overflow). | API "SEC-18" (29), DB "SEC-18" (2) | Fixed and verified |

## Hardening review (findings rejected as vulnerabilities by fp-check)

| ID | Decision | What was done / why not | Status |
|---|---|---|---|
| SEC-05 leaked-password protection | Production setting | Supabase Auth dashboard → enable leaked-password protection. No repository change possible. | Requires production configuration |
| SEC-06 definer functions executable by anon | Fixed | 008 §8 revokes EXECUTE from PUBLIC/anon on every SECURITY DEFINER function in `public` except `is_admin()` (used by public RLS policies). New service-only functions are granted to `service_role` only. | Fixed and verified (DB "SEC-06") |
| SEC-08 notification text editable by recipient | Fixed | BEFORE UPDATE trigger: non-admin users may change only `is_read` (allow-list over the whole row, so future columns are covered). | Fixed and verified (DB "SEC-08", 3) |
| SEC-09 `/api/auth/log` unthrottled | Fixed | Per-user limiter, 10 per 15 min. | Fixed and verified (API "hardening") |
| SEC-10 per-instance limits, blacklist fail-open | Partly fixed | IP blacklist now enforced on a cold start (first request waits ≤ 1.5 s for the first load). A warning is logged when deployed without `REDIS_URL`. Shared rate limits need `REDIS_URL` set in production. | Fixed (cold start, `tests/unit/ip-blacklist.test.js`); Redis requires production configuration |
| SEC-11 CSP `'unsafe-inline'` scripts | Partly fixed | Built SPA has no inline scripts (checked in Chromium with the strict policy enforced: no violations on `/`, `/login`, `/register`, `/legal/terms`, `/404`). A `Content-Security-Policy-Report-Only` header without `'unsafe-inline'` is now served; the enforced header is unchanged because the Telegram widget could not be tested from the sandbox. | Deferred: enforce after observing Report-Only in production (`tests/unit/csp-config.test.js`) |
| SEC-12 katex advisory | Fixed | katex ^0.17.0 → ^0.18.11. `npm audit --omit=dev`: 1 low → 0. | Fixed and verified (`tests/unit/katex-version.test.js`) |
| SEC-14 default table privileges | Deferred | Changing default grants on the hosted project needs a staged rollout; every current table has forced RLS and `tests/db/security.test.js` fails if a table without RLS is added. | Intentionally deferred (latent; covered by an existing test) |
| SEC-15 admin client fallback | Fixed | When deployed (`NODE_ENV=production` or `VERCEL`) without `SUPABASE_SECRET_KEY`, every route except `/api/health` answers 503 and health reports `config: error`. | Fixed and verified (`tests/api/config.test.js`) |
| SEC-16 health error text | Fixed | Health returns `db: error` only; the reason is logged. | Fixed and verified (API "hardening", fails on base) |
| SEC-17 Gemini key in URL, raw AI output in logs | Fixed | `/parse-pdf` sends the key in `x-goog-api-key`; raw model output replaced by its length in logs (3 places). | Fixed (header asserted for detect-boxes; parse-pdf change by code review) |
| SEC-19 Telegram password design / replay | Deferred | Changing the derivation or the key would lock out every existing Telegram user; a replay cache needs shared storage (Redis). Behaviour check b01 in doc 08 proves the derivation is unchanged. | Intentionally deferred (needs a migration plan for existing accounts) |
| SEC-20 admin audit trail | Fixed | Audit triggers on `profiles`, `questions`, `transactions`, `ip_blacklist` record changes made by admins (not by users or the service role). | Fixed and verified (DB "SEC-20") |
| SEC-21 CORS in development | Fixed | Outside production only `http://localhost` / `127.0.0.1` origins are allowed, and never on Vercel. The `uncaughtException` handler was not changed (behaviour risk; low value). | Fixed and verified (`tests/api/config.test.js`) |
| SEC-22 production project ambiguity | Blocker | Two different project refs are documented as production. Not resolved; no production access was used. | Blocked by missing external information |

## New items found during remediation

| Item | Status |
|---|---|
| Notification guard was a deny-list (found by differential review) | Fixed in `2be20f0`, test fails on the previous guard |
| `mock-test-pdfs` and `question-images` buckets are public: the paper (not the keys) of a scheduled mock is readable before it opens if the URL is known | Intentionally deferred: needs private buckets + signed URLs and a frontend change |
| Retake after self-review of a live scheduled mock (submit blank, review own keys, retake) | Product decision (retake limits); recorded in 07 |
| `grade-answer` has no per-question cap (cost only; 30 calls / 15 min per user) | Documented in 07 |
| `multipart_ab` answers are graded by the MCQ branch (always wrong) in `check_practice_answer`, before and after the fix | Functional bug, unchanged; recorded in 07 |
| Bookmark SELECT policy on `questions` (`b.question_id = b.id`) was recorded here as inert. **Correction:** it is not. A student may insert a bookmark row with `id` equal to `question_id`, and then the policy shows every question with its key | Fixed by migration `015_question_key_access.sql` (drops the policy; bookmarked questions are read through the API without keys). Test: `tests/db/question_key_access.test.js` |
