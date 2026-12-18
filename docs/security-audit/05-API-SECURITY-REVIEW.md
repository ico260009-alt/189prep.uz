# 05 — API security review

## Endpoint inventory (Express, `server.js`)

Production reachability follows from `vercel.json:8-17`, which rewrites only `/api/(.*)`.

| Method & path | Line | Auth | Limiter (order) | Authorization / business checks | Body cap | DB client | Notes |
|---|---|---|---|---|---|---|---|
| GET `/api/health` | 233 | none | none | — | — | publishable | Returns raw DB error text when unhealthy (SEC-16) |
| POST `/api/auth/telegram` | 295 | Telegram HMAC | `apiLimiter` (per IP) | `verifyTelegramPayload`; squatter removal | 100 kb | admin | Pre-confirmed account; derived password (SEC-19) |
| POST `/api/auth/register` | 409 | Turnstile | `registerIpLimiter`, `registerEmailLimiter` | `validateRegistration`; exact redirect origins; anti-enumeration | 100 kb | publishable | Equivalent direct Supabase signup bypasses this route |
| POST `/api/auth/log` | 474 | JWT | **none** | — | 100 kb | admin | SEC-09 |
| POST `/parse-pdf` | 483 | JWT | `aiLimiter` | **no admin check** | 20 MB (before auth) | — | Not routed on Vercel; live locally |
| POST `/api/detect-boxes` | 609 | JWT | `aiLimiter` | **no admin check** | 20 MB (before auth) | — | SEC-02; up to 15 Gemini retries |
| POST `/api/parse-cropped` | 708 | JWT | `aiLimiter` | **no admin check** | 20 MB (before auth) | — | SEC-02 |
| POST `/api/start-exam` | 823 | JWT | `apiLimiter` | Suspension; RPC `create_exam_session` as user (premium, hidden, schedule) | 100 kb | admin read + user RPC | 15 s flag cache, safe because the RPC re-checks |
| POST `/api/get-exam-questions` | 882 | JWT | `apiLimiter` | Session ownership; no key columns | 100 kb | admin | Does not filter by question status (draft ids returned) |
| POST `/api/submit-exam` | 972 | JWT | `apiLimiter` | Ownership; server grading; `finalize_exam_submission` (service role, atomic, grace) | 100 kb | admin | Returns full question rows (keys) after submit; sequential-write fallback if RPC missing |
| POST `/api/start-practice` | 1090 | JWT | `apiLimiter` | Random: RPC as user (`count` capped at 200 in SQL); retry: ≤200 ids, approved/published, then RPC as user | 100 kb | admin + user RPC | SEC-01 entry; SEC-18 |
| POST `/api/check-answer` | 1153 | JWT | `strictLimiter` | RPC `check_practice_answer` as user | 100 kb | user RPC | SEC-01 sink; no UUID validation; RPC error reflected |
| POST `/api/grade-answer` | 1194 | JWT | `aiLimiter` | Own completed exam; question belongs to the test | 100 kb | admin | Gemini equivalence check |
| POST `/api/grade-essay` | 1302 | JWT | `aiLimiter` | `authorizeEssayGrading`: subscriber, or one claim per session | 100 kb | admin | SEC-03; client `lang`/`topic` go into the prompt |
| POST `/api/analyze-progress` | 1425 | JWT | `aiLimiter` | `requirePaidSubscription` | 100 kb | admin | `testHistory` is client-supplied (only affects the caller's own prompt) |
| POST `/api/ai-tutor` | 1480 | JWT | `aiLimiter` | `requirePaidSubscription`; filters `system` roles; slices context | 100 kb | admin | Prompt injection affects only the caller's own answer |

**Middleware order** (`server.js:54-140`): helmet → compression → CORS → IP blacklist → body parser (size by path) → … → per-route `authMiddleware` → limiter.

Correction to an early hypothesis: limiters run **after** authentication on authenticated routes, so they are keyed per user id (`server.js:144-147`).

## Direct Supabase API surface (bypasses Express)

The SPA itself uses these, so they are part of the API.

- **Tables (RLS):**
  - `profiles` (read own, admin all)
  - `mock_tests` (non-hidden)
  - `questions` (admin; bookmarked-and-served rows)
  - `test_sessions`, `attempts`, `bookmarks` (own)
  - `notifications` (own read and update, SEC-08)
  - `transactions` (insert own pending)
  - `exam_integrity_events`, `error_reports` (insert own)
  - `ip_blacklist`, `login_logs`, `admin_audit_logs`, `user_presence` (admin)
  - `subscription_renewals` (admin)
  - view `mock_tests_with_unique_users` (`security_invoker`)
- **RPCs callable by `authenticated`:**
  - `create_exam_session`, `create_practice_session`, `generate_random_practice_session`, `check_practice_answer`
  - `get_practice_questions`, `get_question_metadata`, `update_my_profile`, `touch_presence`
  - `admin_renew_subscription` (checks `is_admin`), `is_admin`, `has_active_subscription`, `can_access_test`, `was_served_question`
- **Consequence:** Express-side limits (200-id cap, `strictLimiter`, suspension checks) do not protect the RPC path. Anything that must hold has to be enforced in SQL.

## OWASP API Security Top 10 (2023)

| Risk | Result | Evidence |
|---|---|---|
| API1 Broken object-level authorization | **Pass** for sessions, attempts, profiles and essay claims (ownership checks at `server.js:889-901, 985-995, 1204-1219, 1244-1250`; RLS select-own; tests). **Fail (logic)** for the practice answer oracle over another object (the live exam): SEC-01. | — |
| API2 Broken authentication | Mostly pass. JWT verified on the server per request; confirmed e-mail or phone required; Telegram HMAC sound. Weaknesses: SEC-04, SEC-05, SEC-19. | `server.js:206-228`, `lib/telegramAuth.js` |
| API3 Broken object property level authorization | Partial. Submit response over-exposes question columns (by design after submit). `notifications` update is not column-restricted (SEC-08). `profiles` protected by RPC whitelist. | — |
| API4 Unrestricted resource consumption | **Weak.** AI endpoints open to every user (SEC-02); unlimited free essay grading (SEC-03); per-instance limits (SEC-10); no input validation on practice endpoints (SEC-18; `p_limit` is capped at 200 in SQL); 20 MB parse before auth. | — |
| API5 Broken function level authorization | **Fail:** admin AI endpoints lack a role check (SEC-02). Admin data writes rely correctly on `is_admin()` RLS. | — |
| API6 Unrestricted access to sensitive business flows | **Fail:** practice-session creation feeds the key oracle (SEC-01) and free grading (SEC-03). Registration is protected by Turnstile, but direct Supabase signup bypasses it. | — |
| API7 SSRF | Pass. No user-controlled outbound URL; AI endpoints use fixed hosts. | — |
| API8 Security misconfiguration | CSP `'unsafe-inline'` (SEC-11); CORS outside production (SEC-21); anon-executable definer functions (SEC-06); leaked-password protection off (SEC-05). | — |
| API9 Improper inventory management | `/parse-pdf` dead in production but live locally; undeployed edge function with a different (stricter) policy; two documented production projects (SEC-22). | — |
| API10 Unsafe consumption of APIs | AI output parsed as JSON with try/catch; raw output logged (SEC-17); Groq/Gemini responses rendered as markdown in the client (react-markdown, no raw HTML). Acceptable. | — |

## Input validation summary

- **Good:**
  - UUID validation on most session/test ids (`lib/validate.js`).
  - Registration validation (`shared/authValidation.js`: length caps, invisible-character and reserved-domain checks).
  - Exact-match redirect origins.
- **Gaps:**
  - `check-answer` ids are not validated.
  - `count` in random practice is not validated in Express (SQL caps it at 200, so this is hardening only).
  - `userAnswer:null` causes a 500.
  - RPC error text is reflected to the client (SEC-18).
