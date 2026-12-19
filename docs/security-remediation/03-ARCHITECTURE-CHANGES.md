# 03 — Architecture changes

Small, targeted changes. No rewrite, no UI redesign, no route renamed, no response shape
changed for legitimate requests (except the added `answer_locked: true` marker on withheld
custom-test results).

## Authentication and authorization

- **Two reusable route guards** in `lib/entitlements.js`, next to the existing
  `requirePaidSubscription`:
  - `requireActiveAccount(supabaseAdmin)`: profile exists and is not suspended → otherwise
    403 `account_unavailable`.
  - `requireAdmin(supabaseAdmin)`: role `admin` and not suspended → otherwise 403
    `admin_required`. The role is read with the service client from `profiles`, never from
    the request or user metadata.
- Every authenticated route now has an explicit role or suspension check. Map:

| Route | Auth | Role / state check |
|---|---|---|
| `/parse-pdf`, `/api/detect-boxes`, `/api/parse-cropped` | `authMiddleware` | `requireAdmin` (before the 20 MB body parser) |
| `/api/get-exam-questions`, `/api/submit-exam`, `/api/start-practice`, `/api/check-answer`, `/api/grade-answer` | `authMiddleware` | `requireActiveAccount` |
| `/api/start-exam` | `authMiddleware` | in `create_exam_session` (DB) |
| `/api/grade-essay` | `authMiddleware` | `authorizeEssayGrading` (suspension, subscription or free claim) |
| `/api/analyze-progress`, `/api/ai-tutor` | `authMiddleware` | `requirePaidSubscription` (includes suspension) |
| `/api/auth/log` | `authMiddleware` | own account only; rate limited |

- Telegram identities are canonical decimal ids end to end (server, `handle_new_user`, a
  CHECK constraint tying a Telegram id to its reserved address).

## Exam integrity (database is the authority)

- One predicate decides whether a user may see a test's answer key:
  `answer_key_locked_for(user, test)` = exam in progress (deadline + 60 s grace, matching
  the submit grace), or scheduled and not open, or scheduled, live and not completed by the
  user. Admins are never sealed.
- It is enforced at every place a key can leave the database (`check_practice_answer`,
  both practice admission paths, random practice) and, through
  `answer_key_locked_tests`, in the one server response that returns keys of practice
  sessions (`/api/submit-exam` for custom tests), which fails closed.
- `get_question_metadata` hides tests that are not open yet.
- Row lock in `check_practice_answer` makes the 3-attempt cap concurrency-safe.

## AI and subscription

- Free essay grading moved from a per-session flag (`test_sessions.essay_graded_at`) to a
  per-(user, essay question) record with an atomic claim → complete / release life cycle
  in the database. The server holds no quota state, so it is correct across serverless
  instances and parallel requests. The column `essay_graded_at` is left in place (unused).
- Fail-closed rules: claim error → 503, no AI call; provider error → claim released.

## API

- Input validation at the boundary for check-answer and start-practice; database error
  text never reaches the client (fixed messages per known error, generic 500 otherwise).
- Large request bodies are parsed only on admin routes and only after authorization.

## Infrastructure and configuration

- Deployed without `SUPABASE_SECRET_KEY` → the API fails closed (503) instead of silently
  using the publishable key; `/api/health` reports `config: error` and no database error
  text.
- Warning logged when deployed without `REDIS_URL` (rate limits then per instance).
- IP blacklist enforced from the first request of a new instance.
- CORS: localhost allowed only in local development (never on Vercel).
- CSP: Report-Only policy without inline scripts served next to the enforced one.
- Gemini key in a header; raw AI output not logged.
- katex 0.18.11.

## What was not changed (and why)

- Telegram password derivation (`HMAC(secret key, id)`): changing it locks out existing
  Telegram users; needs a migration plan (SEC-19).
- Default table grants (SEC-14): latent; covered by the RLS-coverage test.
- `server.js` was not split into modules: out of scope ("avoid unnecessary rewrites"); the
  route map above is the interim control.
- Public storage buckets: needs signed URLs and a frontend change (07).
