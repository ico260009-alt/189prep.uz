# 04 — Security findings

Audit date: 2026-12-18. Commit audited: `352fcec` (branch `claude/epic-wright-66e1d9`).
No application code, schema or configuration was changed. No production writes were made.

## How to read this register

- **Status**
  - **Confirmed:** reproduced locally, or the source-to-sink path was traced in code with no gaps.
  - **Probable:** the code path is clear, but a runtime precondition (deployment configuration) could not be observed.
  - **Unverified:** a lead that still needs data.
- **Severity** is the auditor's rating for this application. It weighs the CVSS v4.0 base score together with the business impact for an exam-preparation platform. CVSS 4.0 base scores were computed with the `cvss` Python library (v4 calculator) from the vectors given. The rating can differ from the CVSS band; where it does, the reason is stated.
- **Exploitability assumptions** and **business impact** are written separately for every finding rated Low or higher.
- Reproduction scripts live outside the repository, in the session scratchpad (`audit-poc.test.mjs`). They use the project's own throwaway-Postgres harness (`tests/db/pg.js`), every migration in `supabase/migrations/`, and synthetic UUIDs. They are deliberately **not committed** (brief §15). The relevant fragments are quoted here so they can be turned into regression tests when fixing.

## Summary

| ID | Title | Severity | CVSS 4.0 | Status | fp-check verdict ([15](15-FP-CHECK-VERIFICATION.md)) |
|---|---|---|---|---|---|
| SEC-01 | Answer key of a live exam can be read through a practice session | **HIGH** | 7.1 | Confirmed (local DB reproduction) | **TRUE POSITIVE** |
| SEC-02 | Admin-only Gemini import endpoints are callable by any user | **MEDIUM** | 5.3 | Confirmed (local API reproduction) | **TRUE POSITIVE** |
| SEC-03 | Free users get unlimited AI essay grading through practice sessions | **MEDIUM** | 5.3 | Confirmed (local API reproduction) | **TRUE POSITIVE** |
| SEC-04 | Telegram identity squatting blocks a victim's Telegram sign-in | **MEDIUM** | 6.9 | Confirmed (local DB reproduction) | **TRUE POSITIVE** |
| SEC-05 | Supabase leaked-password protection disabled | Hardening (was LOW) | 6.3 | Confirmed on the observed project; production identity uncertain (SEC-22) | FALSE POSITIVE as vulnerability: defense-in-depth (hardening) |
| SEC-06 | SECURITY DEFINER functions executable by `anon` | Hardening (was LOW) | n/a (hardening) | Confirmed (advisor + local) | FALSE POSITIVE as vulnerability: no impact (hardening) |
| SEC-07 | Account suspension is not enforced on most routes and RPCs | LOW | 2.3 | Confirmed (local API reproduction) | **TRUE POSITIVE** |
| SEC-08 | Users can rewrite the text of their own notifications | Hardening (was LOW) | 5.3 | Confirmed (local DB reproduction) | FALSE POSITIVE as vulnerability: self-only (hardening) |
| SEC-09 | `/api/auth/log` is unthrottled and writes forged "success" rows | Hardening (was LOW) | 5.3 | Confirmed (local API reproduction) | FALSE POSITIVE as vulnerability: operational (hardening) |
| SEC-10 | Rate limits and IP blacklist are per serverless instance and fail open | Hardening (was LOW) | 6.9 | Probable (`REDIS_URL` not observable) | FALSE POSITIVE: not demonstrable (configuration risk) |
| SEC-11 | CSP allows `'unsafe-inline'` scripts while tokens sit in localStorage | Hardening (was LOW) | 2.1 | Confirmed (config) | FALSE POSITIVE as vulnerability: no injection sink (hardening) |
| SEC-12 | KaTeX 0.17.0 advisory GHSA-238p-pmpm-9mq7 | Hardening (was LOW) | 2.3 | Confirmed (version match) | FALSE POSITIVE as vulnerability: precondition absent (upgrade anyway) |
| SEC-13 | Practice attempt cap is not concurrency-safe | INFO | — | Confirmed (concurrent local reproduction) | FALSE POSITIVE as vulnerability (hardening) |
| SEC-14 | `GRANT ALL` and default privileges to `anon`/`authenticated` | INFO | — | Confirmed (latent) | FALSE POSITIVE as vulnerability (hardening) |
| SEC-15 | `supabaseAdmin` silently falls back to the publishable client | INFO | — | Confirmed (latent) | FALSE POSITIVE as vulnerability (hardening) |
| SEC-16 | `/api/health` returns raw database error text | INFO | — | Confirmed | FALSE POSITIVE as vulnerability (hardening) |
| SEC-17 | Gemini API key in URL query string; raw AI output logged | INFO | — | Confirmed | FALSE POSITIVE as vulnerability (hardening) |
| SEC-18 | Unvalidated practice inputs (no UUID checks, 500s; `p_limit` claim refuted) | INFO | — | Partly refuted | FALSE POSITIVE as vulnerability (hardening) |
| SEC-19 | Telegram password derived from the service key; 24 h replay window | INFO | — | Confirmed (design) | FALSE POSITIVE as vulnerability (hardening) |
| SEC-20 | Admin changes to users, subscriptions and questions are not audited | INFO | — | Confirmed | FALSE POSITIVE as vulnerability (hardening) |
| SEC-21 | CORS reflects any origin when `NODE_ENV` is not `production` | INFO | — | Confirmed (latent) | FALSE POSITIVE as vulnerability (hardening) |
| SEC-22 | Production project identity, migration 007 and CI status are inconsistent | INFO / needs info | — | Needs info | FALSE POSITIVE as vulnerability (needs information) |

**Totals (after fp-check, see [15](15-FP-CHECK-VERIFICATION.md))**
- **TRUE POSITIVE vulnerabilities: 5.** 0 Critical, 1 High (SEC-01), 3 Medium (SEC-02, SEC-03, SEC-04), 1 Low (SEC-07).
- **Rejected as vulnerabilities, kept as hardening recommendations: 16** (SEC-05, 06, 08–21). Each failed at least one fp-check gate, usually Gate 3 (defense-in-depth, self-only or operational impact) or Gate 2 (no reachable path today).
- **Needs information: 1** (SEC-22).
- An earlier version of this register counted 11 "confirmed" Low-or-higher items. That count mixed real vulnerabilities with confirmed-but-harmless conditions; the fp-check gates separate them.

## SEC-01 — Answer key of a live exam can be read through a practice session (HIGH)

- **Component:** Postgres RPCs `create_practice_session`, `was_served_question`, `check_practice_answer`; Express `/api/start-practice` and `/api/check-answer`.
- **Location**
  - `supabase/migrations/003_security_entitlements.sql:84-99` — `was_served_question` matches **any** exam session on the test, including `in_progress` (no `ts.status` filter at 003:89, although the comment at 003:81-83 assumes "sat").
  - `003_security_entitlements.sql:222-227` — `create_practice_session` admits a question when `can_access_test(test) OR was_served_question(q)`.
  - `supabase/migrations/001_full_schema.sql:691-698` — `check_practice_answer` returns `correctOptionIndex`, `correctAnswer`, `explanation_uz` and `explanation_ru` on **every** call, including the first wrong attempt. It is not redefined by 002–007.
  - `server.js:882-923` — `/api/get-exam-questions` returns the question ids.
  - `server.js:1090-1151` — `/api/start-practice` retry mode accepts any `questionIds` (at most 200).
  - `server.js:1153-1186` — `/api/check-answer`.
- **Preconditions:** a confirmed account that may start the exam (free test: any user; premium test: an active subscriber).
- **Attack**
  1. Start exam T (`/api/start-exam`).
  2. Read its question ids (`/api/get-exam-questions`).
  3. Send `POST /api/start-practice {questionIds:[…]}` (or call the RPC `create_practice_session` directly with the publishable key).
  4. For each question, send one deliberately wrong answer to `/api/check-answer` (or `check_practice_answer`). The response contains the correct option index, the accepted written answers and the explanations.
  5. Submit the exam with correct answers before it expires.
- **Evidence (local reproduction, synthetic users, all migrations applied):**
  ```
  exam session status after leak: in_progress
  check_practice_answer(sid, q1, '0') -> {"isCorrect": false, "attemptsLeft": 2, "correctOptionIndex": 2, ...}
  check_practice_answer(sid, q2, 'x') -> {"isCorrect": false, "attemptsLeft": 2, "correctAnswer": "42", ...}
  second attempt with leaked key      -> isCorrect = true
  ```
  `/api/submit-exam` (`server.js:972-1088`) and `finalize_exam_submission` (`004:37-43`) do not look at practice activity, so nothing ties the leak to the exam.
- **Variants checked (`variant-analysis`)**
  - Free tests: the key leaks with no exam at all. A free user's practice session on a free question returns the key on the first wrong attempt (reproduced). For practice this is arguably by design; for scheduled free mocks it is the same integrity break.
  - `generate_random_practice_session` (`003:167-200`) can draw the questions of an open exam's test by subject. Fewer steps, same leak.
  - **Bookmark path — false positive.** We bookmarked a question during the exam, then abandoned the exam by starting another one. The `questions` row stayed unreadable (0 rows) in both states. The bookmark RLS policy (`001:377-387`) holds.
  - **Retake after review:** `/api/submit-exam` returns `gradedQuestions` built from `...g.q` with every question column (keys and explanations), and `create_exam_session` allows a new attempt on a completed test (reproduced: a retake was allowed). Scores of retakes are therefore not independent attempts. INFO-level on its own, but it widens SEC-01.
- **Negative check:** the premium/hidden gates hold. A free user cannot use this to read premium questions (`security.test.js:150-171` still passes). The leak is an exam-integrity issue, not a paywall bypass.
- **CVSS 4.0:** `CVSS:4.0/AV:N/AC:L/AT:N/PR:L/UI:N/VC:L/VI:H/VA:N/SC:N/SI:N/SA:N` → **7.1 High**.
- **Exploitability assumptions:** the attacker uses only their own account and documented API calls. No race, no timing, no special tooling. It is visible to anyone who reads the network tab during practice.
- **Business impact:** mock scores are the product. Scheduled mocks (`available_from`/`available_until`), per-user results shown to admins (`AdminUsers.jsx:202`) and the result sheets students share all assume a sealed key during the exam window. If scores are ever ranked, certified or used for prizes, this becomes the first thing to be abused. Severity is held at High, not Critical, because today the main victim is the integrity of the cheater's own results and the platform's statistics. No other user's data is exposed.
- **Variant SEC-01b (reproduced during fp-check):** `can_access_test` ignores `available_from`/`available_until` (`003:69-76`). For a free test scheduled to open in two days:
  - `create_exam_session` is refused;
  - but `get_question_metadata` returns its question ids;
  - and a practice check returns `correctOptionIndex`.
  
  So keys of scheduled free mocks can be read **before they open**, with no exam session at all.
- **Remediation direction (no fix applied)**
  - Make `check_practice_answer` return the key only once the question is finished (correct answer, or attempts exhausted). The legacy `temp_schema.sql:394-396` already did this for correct answers.
  - Exclude questions of tests that have an `in_progress` exam for the caller, or that are outside their availability window, from **both** admission branches of `create_practice_session` (`can_access_test` **and** `was_served_question`), from `generate_random_practice_session`, and from `get_question_metadata`.
  - Filtering `was_served_question` alone does **not** fix this: `can_access_test(T)` already admits every test the user can start (fp-check Phase 1).
  - Regression test idea: start an exam, create a practice session with its question ids, assert that the first wrong check returns no `correctOptionIndex`. Add the same assertion for a test whose `available_from` is in the future.
- **Root cause in history (`differential-review`, corrected by fp-check):** the leak predates migration 003.
  - 001's `check_practice_answer` returns the key unconditionally.
  - Production's pre-003 `create_practice_session` filtered only by question status (`docs/redesign/prod-backup/2026-12-18_rollback_003-006.sql:63-82`).
  - `9b96526` (003) narrowed admission for premium and hidden tests, but added the unfiltered `was_served_question` branch and left the in-progress and pre-opening states open.
  - The 003 tests cover premium and hidden access only.

## SEC-02 — Admin-only Gemini import endpoints are callable by any user (MEDIUM)

- **Location:** `server.js:609` (`/api/detect-boxes`) and `server.js:708` (`/api/parse-cropped`). Both use only `authMiddleware, aiLimiter`. `server.js` contains no admin or role check anywhere (grep for `role`/`is_admin` in route handlers finds none).
- **Callers:** the only legitimate caller is the admin question manager (`src/pages/Admin/views/AdminQuestionsManager.jsx:147,169`).
- **Comparison:** the undeployed edge function `supabase/functions/gemini-parser/index.ts` *does* check the admin role, so admin-only was the design intent.
- **Other observations**
  - `/parse-pdf` (`server.js:483`) is outside the `/api/` rewrite in `vercel.json:8-17`, so it is unreachable in production. It is dead code there, but live in local and non-Vercel runs.
  - The 20 MB JSON parser for these paths runs before `authMiddleware` (`server.js:113-128`). Vercel's ~4.5 MB request-body cap limits this in production.
  - `/api/detect-boxes` retries Gemini up to 15 times per request.
- **Preconditions:** any confirmed account. Telegram accounts are created already confirmed (`server.js:343`).
- **Evidence:** reproduced offline on the project's Express test harness (Gemini stubbed). A non-admin student got **200 from both** `/api/detect-boxes` and `/api/parse-cropped`, and Gemini was called twice. Negative: an anonymous caller gets 401 and Gemini is not called.
- **CVSS 4.0:** `AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:L/SC:N/SI:N/SA:L` → 5.3 Medium.
- **Exploitability:** throttled to 30 requests per 15 minutes per user per instance (`aiLimiter`, `server.js:170-176`). Accounts are free to create.
- **Business impact:** Gemini spend and quota exhaustion. The admin PDF import stops working once the quota is used up. Attacker-supplied images are processed under the platform's API key.

## SEC-03 — Free users get unlimited AI essay grading through practice sessions (MEDIUM)

- **Location:** `server.js:1238-1300` (`authorizeEssayGrading`) and `server.js:1302-1423` (`/api/grade-essay`).
- **Path**
  - For a non-subscriber, one free grading is allowed per session (`essay_graded_at` claim, `server.js:1279-1291`).
  - For a practice session, the essay is any `question_type='essay'` row in `session_questions` (`server.js:1259-1263`).
  - Practice sessions are unlimited and created on demand (`create_practice_session`, `003:206-236`; no per-user cap). So: create a practice session containing one essay question from a free test, grade once, repeat.
  - The essay text and `lang`/`topic` come from the client.
- **Evidence:** reproduced offline on the project's Express test harness, with Groq stubbed and no external call made. A free user created 10 practice sessions containing an essay question and got **10/10 gradings**. Negatives: the same session graded twice returns 403; a free user with no session gets 403.
- **CVSS 4.0:** `AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:L` → 5.3 Medium.
- **Business impact:** the premium feature ("AI essay grading") is available without a subscription, and every call costs Groq usage. It is bounded by `aiLimiter` per user per instance.

## SEC-04 — Telegram identity squatting blocks a victim's Telegram sign-in (MEDIUM)

- **Location**
  - Migration 001 `handle_new_user` (`001_full_schema.sql:64-79`) copies `raw_user_meta_data->>'telegram_id'` from **any** sign-up into the unique `profiles.telegram_id` (`001:54`).
  - Migration 007 (`007_signup_profile_hardening.sql:59-60`) restricts this to `tg_<id>@t.me` e-mails. However, it validates the text form and stores `::bigint`, so `tg_0123@t.me` with `telegram_id:"0123"` stores `123`.
  - According to the production migration list, 007 is **not applied** (only 003–006 are recorded).
- **Attack:** sign up directly against Supabase Auth with the publishable key, with metadata `{telegram_id: <victim id>}`. When the real Telegram user first signs in, `admin.createUser` fails on the unique constraint and `/api/auth/telegram` returns 500 (`server.js:370-374`). `removeUnconfirmedSquatter` searches by e-mail and never finds the squatter.
- **Evidence (local)**
  ```
  squatter tg_0123@t.me -> profiles.telegram_id = 123
  real tg_123@t.me      -> ERROR: duplicate key value violates unique constraint "profiles_telegram_id_key"
  ```
  The 001 path needs no trick at all (code trace). `telegram_id` is not used for authorization anywhere (`grep telegram_id server.js src lib shared`), so the impact is denial of sign-in, not takeover.
- **CVSS 4.0:** `AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:L/VA:L/SC:N/SI:N/SA:N` → 6.9. Rated **Medium** because it needs the victim's numeric Telegram id and works only before the victim's first sign-in.
- **Business impact:** targeted lock-out of new Telegram users. Telegram is the main sign-in path for this audience.
- **Source:** auth/identity `function-analyzer` report and local reproduction.

## SEC-05 — Leaked-password protection disabled (hardening; was LOW)

- **Evidence:** read-only Supabase `get_advisors(security)` on project `huypttxfusayjkacsuod`: "Leaked Password Protection Disabled".
- **Caveat:** see SEC-22. It is not certain that this project is the live production database.
- **CVSS 4.0:** `AV:N/AC:H/AT:P/PR:N/UI:N/VC:L/VI:L/VA:N/SC:N/SI:N/SA:N` → 6.3. Rated **Low**: e-mail/password is the secondary sign-in method, and `validateRegistration` already enforces length and composition (`shared/authValidation.js`).
- **Fix direction:** enable it in Auth settings. This is a dashboard setting, so the owner must make the change.

## SEC-06 — SECURITY DEFINER functions executable by `anon` (hardening; was LOW)

- **Evidence:** the advisor lists 14 SECURITY DEFINER functions in `public` that `anon` can execute (16 for `authenticated`), including the trigger functions `handle_new_user()`, `log_admin_action()` and `rls_auto_enable()`.
- **Why:** most migrations do `REVOKE … FROM PUBLIC` only (`001:348`, `003:65-102`, `007:47`). On hosted Supabase, `anon` and `authenticated` hold explicit EXECUTE grants that this does not remove. 004, 005 and 006 do it correctly (`FROM PUBLIC, anon`).
- **Local reproduction:** `anon` can call `is_admin()`. That grant is intentional (`003:294-298`), but it shows the test stub does not reproduce hosted default ACLs, so `security.test.js:114` can pass locally while production differs.
- **Impact today:** low. The functions key on `auth.uid()` or fail on NOT NULL. Calling trigger functions directly errors out. It is still unnecessary attack surface for privileged code.

## SEC-07 — Suspension is not enforced on most routes and RPCs (LOW)

- **Where it is checked:** `is_suspended` is checked only at `server.js:853` (start-exam), `server.js:1240` (essay) and `lib/entitlements.js:24` (paid AI routes).
- **Where it is not:** `authMiddleware` (`server.js:206-228`) does not check it, and neither do `get-exam-questions`, `submit-exam`, `start-practice`, `check-answer`, `grade-answer` or the practice RPCs (`003:167-239`, `001:636-703`).
- **Evidence:** reproduced offline. A suspended user's `/api/start-exam` returns 403 (the active control user gets 200). But with an existing in-progress session, the same suspended user gets **200** from `/api/get-exam-questions` and **200** from `/api/submit-exam`, and the score is recorded.
- **CVSS 4.0:** `AV:N/AC:L/AT:P/PR:L/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N` → 2.3.
- **Impact:** a suspended user keeps practising, finishing exams and using free AI grading. Admin moderation is weaker than the admin UI implies.

## SEC-08 — Users can rewrite the text of their own notifications (hardening; was LOW)

- **Location:** `001_full_schema.sql:436-437` together with `GRANT ALL` (`001:333`). The UPDATE policy has no column restriction.
- **Evidence:** `UPDATE notifications SET title='forged', message='forged'` as the owner succeeded (local).
- **Impact:** self-only; a user can only spoof messages shown to themselves (for example, a faked "admin" message in a screenshot). Fix with a column-level grant (`UPDATE (is_read)`).

## SEC-09 — `/api/auth/log` is unthrottled and records forged "success" rows (hardening; was LOW)

- **Location:** `server.js:474-481`. It has `authMiddleware` but no limiter, and always writes `success=true, reason='client_auth'` through the service role (`server.js:258-271`).
- **Evidence:** reproduced offline: 150 back-to-back calls were all accepted and wrote 150 success rows. Negative: anonymous requests get 401.
- **Impact:** an authenticated user can flood `login_logs` (storage, and noise in admin security views) and create unlimited "successful login" entries for their own account. CVSS 5.3; rated Low because the user can only affect their own records.

## SEC-10 — Rate limits and IP blacklist are per instance and fail open (hardening; was LOW, probable)

- **Rate limits:** stored in memory unless `REDIS_URL` is set (`lib/rateLimitStore.js:18-20, 43-49`, which only logs a warning on Redis failure). Whether production sets `REDIS_URL` could not be observed; Vercel environment variables were deliberately not read. On Vercel, limits multiply by the number of instances.
- **IP blacklist:** an in-memory `Set` per instance (`lib/ipBlacklist.js:12`), loaded by a background refresh that is not awaited (`:39`).
  - It is empty on cold start.
  - Query errors are ignored silently (`:21`).
  - It uses exact string matching only: no CIDR, no IPv6 normalisation.
  - It covers only Express routes, not direct Supabase REST/Auth traffic.
- **Correction to the initial hypothesis:** all authenticated routes run `authMiddleware` *before* their limiter (`server.js:483-1480`), so limits are per user id. Per-IP keys apply only to `/api/auth/telegram` and `/api/auth/register`.
- **Impact:** brute force or cost-abuse throttles are weaker than configured, and admins may believe a blacklisted IP is blocked when it is not.

## SEC-11 — CSP allows `'unsafe-inline'` scripts (hardening; was LOW)

- **Location:** `vercel.json:24` and `server.js:58`. `index.html` needs no inline script (only `<script type="module" src>`).
- **Why it matters:** supabase-js keeps the session in localStorage, and `MathText.jsx` renders through `dangerouslySetInnerHTML`. KaTeX uses `trust:false` and the text is escaped (reviewed, safe today), but a CSP without `'unsafe-inline'` would be the backstop if that changes.
- **Other observations:** the helmet CSP only reaches `/api` JSON responses. `frame-ancestors 'self'` contradicts `X-Frame-Options: DENY`.

## SEC-12 — KaTeX 0.17.0 advisory (hardening; was LOW)

- **Evidence:** `npm audit --omit=dev` and Trivy both report GHSA-238p-pmpm-9mq7 (CVE-2026-103923). The fix is in 0.18.2.
- **Exploitability:** it requires an existing prototype-pollution primitive in the page; none was found.

## SEC-13 … SEC-22 — informational and hardening items

- **SEC-13 — attempt cap race:** `check_practice_answer` reads `session_questions` without `FOR UPDATE` (`001:655`). Reproduced with two concurrent connections: `attempt_count` reached 4, past the cap of 3. It adds nothing while SEC-01 exists.
- **SEC-14 — default privileges:** `GRANT ALL ON ALL TABLES` plus `ALTER DEFAULT PRIVILEGES … TO anon, authenticated` (`001:333-334`). Any future table created without RLS is world-writable through PostgREST. 005 and 006 had to revoke by hand. Add a CI check that fails on `relrowsecurity = false`.
- **SEC-15 — `supabaseAdmin` fallback:** `server.js:40-43` silently becomes the publishable client if `SUPABASE_SECRET_KEY` is missing. The IP blacklist and login logs then fail open and quietly, while `/api/health` stays green.
- **SEC-16 — health endpoint error text:** `/api/health` (`server.js:233-253`) is unauthenticated and returns `error.message` from the database client when the database is unhealthy.
- **SEC-17 — key in URL and raw AI output in logs:** the Gemini key is put in the URL query (`server.js:535`), so it can end up in proxy or error logs. Raw AI output is logged on parse failure (`server.js:597, 697, 808`).
- **SEC-18 — input validation (partly refuted by fp-check):**
  - The earlier claim that `count`/`p_limit` is unbounded was **wrong**. `generate_random_practice_session` rejects values over 200 (`003:175-177`; PoC: `1000000` is rejected).
  - What remains: `/api/check-answer` has no UUID validation, and `userAnswer:null` gives a generic 500 (`server.js:1153-1186`, reproduced).
  - RPC messages are reflected only for the function's own "Invalid / expired / not found / Maximum attempts" texts.
- **SEC-19 — Telegram password design:**
  - The Telegram account password is `HMAC(SUPABASE_SECRET_KEY, id)` (`server.js:325`). Whoever holds the service key can sign in as any Telegram user through the public password grant.
  - Rotating the key locks every Telegram user out (409).
  - A signed Telegram payload can be replayed for 24 h (`lib/telegramAuth.js:44-46`).
  - A Telegram user who changes their password or e-mail breaks their own sign-in.
- **SEC-20 — audit trail:** the audit trigger exists only on `mock_tests`. Role, suspension, subscription (`ProfileView.jsx:109-124` grants a year of Pro directly) and question changes are not recorded in `admin_audit_logs`, and bypass the renewal ledger of migration 006.
- **SEC-21 — CORS and run mode:** CORS reflects any origin when `NODE_ENV !== 'production'` (`server.js:100`). Low impact because auth uses a Bearer header with no cookies. `uncaughtException` is swallowed (`server.js:32-34`).
- **SEC-22 — needs information:**
  - The production database is documented as two different projects:
    - `docs/redesign/prod-backup/README.md:3` names `huypttxfusayjkacsuod`;
    - `auth-registration.md:3`, `EXECUTION_PROGRESS.md:14` and the frontend fallback (`src/lib/supabase.js:3`) name `fleiexbcgxrfsfyjrdbn`.
  - The project the auditor could read (`huypttxfusayjkacsuod`) has 0 `mock_tests` and 0 `questions` but 2 profiles, which is unlike a live exam site.
  - Every "production" observation in this report (migrations 003–006 applied, advisors, no edge functions) is therefore an observation of `huypttxfusayjkacsuod`, which may be a staging project.
  - Migration 007 is not applied there.
  - The repository has no CI (`.github/` absent), so the 273 tests are not enforced on merge.

## False positives and dismissed leads

| Lead | Source | Verdict | Reason |
|---|---|---|---|
| JWT in `src/lib/supabase.js:4` | Gitleaks, Trivy, Semgrep | False positive (not a secret) | Decoded claims only: `role=anon`. This is the public publishable key that ships in the browser bundle by design. |
| 78 `generic-api-key` hits in `docs/redesign/screenshots/report.json` | Gitleaks | False positive | The same anon key, truncated, inside realtime websocket URLs captured by a screenshot tool. |
| Passwords in `tests/api/auth.test.js:14-15,167` and `tests/e2e/auth_flow.py:18` | Gitleaks | False positive | Synthetic test fixtures. |
| JWT in `docs/security-audit/raw/semgrep.sarif` | Gitleaks, Trivy | False positive | Scanner output quoting the anon key; the folder is gitignored. |
| ReDoS in `shared/authValidation.js:68` | Semgrep `detect-redos` | False positive | Input length is capped (`EMAIL_MAX`) before the regex runs. |
| ReDoS in `src/components/MathText.jsx:99` | Semgrep | Not exploitable cross-user | Client-side only, on admin-authored question text. |
| 284 `jsx-not-internationalized` and other React style rules | Semgrep | Not security | Code-quality noise. |
| Bookmark path to the answer key during or after an exam | Hypothesis | False positive | Reproduced locally: the row stays unreadable. |
| Premium content via practice or random practice | Hypothesis | False positive | The 003 gates hold (existing tests plus reproduction). |
| `glob`, `minimatch`, `workbox-build`, `vite-plugin-pwa` advisories | npm audit | Dev/build-time only | Not in the production bundle (`npm audit --omit=dev` shows only KaTeX). |
