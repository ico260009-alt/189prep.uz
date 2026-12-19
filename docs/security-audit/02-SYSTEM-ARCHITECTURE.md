# 02 — System architecture (as built)

This was reconstructed from the code at `352fcec`, not from design documents. Where documents and code disagree, the code wins and the disagreement is noted.

## Components

| Layer | Technology | Where | Notes |
|---|---|---|---|
| Client | React 19 SPA (Vite 8, react-router 7, PWA via `vite-plugin-pwa`) | `src/` | Talks to **two** backends: the Express API (`/api/*`) and Supabase directly (PostgREST, Auth, Realtime, Storage) with the publishable key (`src/lib/supabase.js`). |
| Rendering of user/admin content | KaTeX (`trust:false`), `react-markdown`, custom `MathText` with `escapeHtml` | `src/components/MathText.jsx` | Reviewed: no unescaped HTML sink found. |
| API | Express 5, single file | `server.js` (1564 lines) | Served on Vercel as one function (`api/index.js`, `maxDuration` 60). `vercel.json` rewrites only `/api/(.*)`, so `/parse-pdf` is unreachable in production. |
| Libraries | `lib/` (entitlements, scoring, telegramAuth, turnstile, validate, cache, ipBlacklist, rateLimitStore, aiResponse); `shared/` (authValidation, entitlements, subscriptionRenewal) | — | `shared/` is used by both the client and the server. |
| Database | Supabase Postgres 17, RLS enabled and **forced** on all 16 public tables | `supabase/migrations/001…007` | Business rules are in SECURITY DEFINER RPCs: `create_exam_session`, `create_practice_session`, `generate_random_practice_session`, `check_practice_answer`, `finalize_exam_submission`, `admin_renew_subscription`, `update_my_profile`, `touch_presence`, `get_question_metadata`, `get_practice_questions`. |
| Auth | Supabase Auth: e-mail/password (server-side registration with Turnstile) and Telegram Login Widget (HMAC-verified by the server, which then creates or signs into a `tg_<id>@t.me` account) | `server.js:295-471` | Sessions are Supabase JWTs held in browser localStorage. Express verifies them with `auth.getUser` on every request. |
| Storage | Public buckets `mock-test-pdfs`, `question-images`, `avatars` | `001` storage section | Admins write. Avatars can be written by their owner. Everything is readable by URL. |
| Realtime | Channels `global_online`, `admin-*` | `src/` | Since `4fa8c45`, presence no longer publishes user ids. |
| AI | Google Gemini (PDF/image parsing; written-answer equivalence), Groq `llama-3.3-70b` (essay grading, progress analysis, tutor) | `server.js:483-817, 928-970, 1302-1542` | Server-side keys. Gemini PDF parsing puts the key in the URL. |
| Bot defence | Cloudflare Turnstile (fails closed) | `lib/turnstile.js` | Registration only. |
| Rate limiting | `express-rate-limit`, optional Redis store | `server.js:154-204`, `lib/rateLimitStore.js` | In memory per instance without `REDIS_URL`. |
| Payments | **None automated.** Manual Telegram payment; admins extend subscriptions | `006_subscription_renewals.sql`, `AdminUsers.jsx`, `ProfileView.jsx:109-124` | There is no gateway and no webhook, so there is no payment-callback attack surface. |
| Edge functions | `supabase/functions/gemini-parser` (admin-checked) | — | **Not deployed** (`list_edge_functions` returned none) and not referenced by the client. |
| CI/CD | **None** in the repository (`.github/` absent). Vercel Git integration deploys | — | Tests (`npm test`, 273 passing) run only when a person runs them. |

## Diagram

```mermaid
flowchart LR
  subgraph Browser["Browser (untrusted)"]
    SPA["React SPA<br/>localStorage: Supabase session"]
    TGW["Telegram Login Widget"]
    TS["Turnstile widget"]
  end

  subgraph Vercel["Vercel (trust boundary TB2)"]
    STATIC["Static assets + CSP headers<br/>vercel.json"]
    API["Express function api/index.js -> server.js<br/>authMiddleware: auth.getUser(JWT)<br/>in-memory rate limit, IP blacklist, cache"]
  end

  subgraph Supabase["Supabase project (trust boundary TB3)"]
    AUTH["Auth (GoTrue)"]
    REST["PostgREST + RLS<br/>anon / authenticated roles"]
    RPC["SECURITY DEFINER RPCs<br/>exam / practice / renewal"]
    DB[("Postgres 17<br/>profiles, mock_tests, questions,<br/>test_sessions, attempts, ...")]
    ST["Storage (public buckets)"]
    RT["Realtime"]
  end

  subgraph Third["Third parties (TB4)"]
    GEM["Google Gemini"]
    GROQ["Groq"]
    CF["Cloudflare Turnstile verify"]
    TG["Telegram"]
    REDIS["Redis (optional)"]
  end

  ADMIN["Admin user (same SPA, role=admin)"]

  SPA -- "HTTPS /api/* Bearer JWT (TB1)" --> API
  SPA -- "publishable key + JWT (TB1)" --> REST
  SPA -- "sign-in / sign-up" --> AUTH
  SPA --> ST
  SPA <--> RT
  TGW -- "signed payload" --> SPA
  ADMIN -- "direct table writes guarded by is_admin() RLS" --> REST
  API -- "service role (bypasses RLS)" --> DB
  API -- "user JWT forwarded" --> RPC
  API -- "verify token" --> AUTH
  API --> GEM
  API --> GROQ
  API --> CF
  API -.-> REDIS
  REST --> DB
  RPC --> DB
  AUTH -- "trigger handle_new_user" --> DB
```

## Trust boundaries

- **TB1 — browser to backends.** Every request is attacker-controlled. Two paths cross this boundary:
  - Express, which uses its own checks and then the **service role**;
  - PostgREST/RPC directly, which relies on RLS and the RPC bodies.
  
  The second path means **every Express-only check (input caps, rate limits, suspension checks) can be bypassed** wherever the same operation is also exposed as an RPC or table grant. Example: `create_practice_session` without the 200-id cap.
- **TB2 — Vercel function.** It holds `SUPABASE_SECRET_KEY`, the Gemini, Groq, Turnstile and Telegram secrets, and optionally Redis. It is stateless across instances, so in-memory controls do not add up across instances.
- **TB3 — Supabase.** RLS is the real authorization layer for direct access. SECURITY DEFINER functions run as owner and must re-check `auth.uid()`.
- **TB4 — third parties.** AI providers receive question images, PDFs, essays and tutor prompts. There is no automated payment provider.

## Main data flows

1. **Exam**
   - `start-exam` checks the cached `mock_tests` flags, then calls `create_exam_session` as the user (premium, hidden, schedule and suspension checks in SQL).
   - `get-exam-questions` uses the service role, checks ownership, and returns questions without key columns.
   - `submit-exam` grades on the server (`lib/scoring.js`), then calls `finalize_exam_submission` as service-role only, which is atomic with a grace period. The response includes full question rows, so keys are shown for review.
2. **Practice**
   - `start-practice` calls `generate_random_practice_session` or `create_practice_session` as the user.
   - `check-answer` calls `check_practice_answer`, which returns the key (see SEC-01).
3. **Subscription**
   - Admin `admin_renew_subscription` uses `is_admin`, `FOR UPDATE`, a `request_id` idempotency key and a ledger.
   - `ProfileView` also has a direct `profiles` update, admin-only through RLS, with no ledger entry.
   - Entitlement is read with `has_active_subscription()` in SQL and `loadProfileEntitlement` on the server.
4. **Sign-up**
   - E-mail: `/api/auth/register` (Turnstile, validation, anti-enumeration), then `auth.signUp`, then the `handle_new_user` trigger. **Direct** `auth/v1/signup` with the publishable key is equally possible (acknowledged at `007:5-7`).
   - Telegram: `/api/auth/telegram` (HMAC), then sign in with the derived password, or `admin.createUser` (pre-confirmed).
5. **Admin:** the SPA writes `mock_tests`, `questions`, `profiles`, `ip_blacklist` and `notifications` directly under `is_admin()` RLS. `AdminRoute` gating in the client is cosmetic; RLS is the control.

## Deployment state (observed, read-only)

- The Supabase project reachable through the connector is `huypttxfusayjkacsuod`, named "test".
  - Migrations recorded: 003, 004, 005, 006.
  - No edge functions.
  - Row counts: profiles 2, mock_tests 0, questions 0, test_sessions 5, attempts 200, login_logs 66.
- The frontend fallback URL and two documents name `fleiexbcgxrfsfyjrdbn` as production. **Which project serves https://189prep.uz is unresolved (SEC-22).**
- Vercel project settings and environment variables were **not** read (out of scope and settings-sensitive).
