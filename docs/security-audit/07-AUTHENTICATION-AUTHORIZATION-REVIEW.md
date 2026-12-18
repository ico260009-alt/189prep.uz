# 07 — Authentication and authorization review

## Authentication

| Mechanism | Implementation | Assessment |
|---|---|---|
| Session token | Supabase JWT in browser localStorage (supabase-js default). Express verifies every request with `supabase.auth.getUser(token)` (`server.js:206-228`), a server round-trip, so revoked sessions are honoured. | Sound. localStorage tokens make XSS the main takeover risk (CSP weakness, SEC-11). |
| Confirmation gate | `authMiddleware` rejects users with neither `email_confirmed_at` nor `phone_confirmed_at`. | Good. Direct PostgREST access is not gated the same way; RLS applies to any valid JWT. |
| E-mail registration | `/api/auth/register`: Turnstile (fails closed, `lib/turnstile.js:15-27`), `validateRegistration`, per-IP and per-e-mail limits, uniform responses (anti-enumeration), exact-list redirect origin (`server.js:89-95, 429`). | Good, but bypassable by calling Supabase `auth/v1/signup` directly (acknowledged at `007:5-7`). Turnstile only matters if Supabase CAPTCHA is also on (unknown). |
| Telegram login | HMAC-SHA256 over the data-check string with `SHA256(bot token)` as key, `timingSafeEqual`, `auth_date` freshness of 24 h past / 5 min future (`lib/telegramAuth.js`). The server signs in with `HMAC(SUPABASE_SECRET_KEY, id)` or creates a pre-confirmed account. | Signature check is correct. Design weaknesses: replay window, derived password (SEC-19), identity squatting (SEC-04). |
| Password policy | Client and server validation in `shared/authValidation.js`; Supabase leaked-password protection **off** (SEC-05). | Medium. |
| Logout / revocation | Supabase sign-out; server checks tokens remotely. | OK. |
| MFA | None. | Acceptable for students; recommended for admins (see roadmap). |

## Authorization model

- **Roles:** `anon`, `authenticated` (student: free, pro or plus; may be suspended), `admin` (`profiles.role='admin'`, checked by `is_admin()`).
- **Where rules live**
  1. RLS policies and SECURITY DEFINER RPCs. Authoritative for direct access.
  2. Express handlers using the service role. Each one re-implements ownership and entitlement checks.
  3. Client route guards (`AdminRoute`). Cosmetic only.
- The split in (2) is the main structural risk. Every service-role handler must remember every rule: suspension is missed in most handlers (SEC-07), and the admin role is missed on the AI routes (SEC-02).

## Authorization matrix (verified)

✔ allowed, ✖ denied, (c) checked in code, (t) covered by existing tests, (r) reproduced in this audit.

| Action | anon | free | pro/plus | suspended | admin | Enforced at |
|---|---|---|---|---|---|---|
| List visible mock tests | ✔ | ✔ | ✔ | ✔ | ✔ (all) | RLS (t) |
| Start free exam | ✖ | ✔ | ✔ | ✖ | ✔ | `create_exam_session` (t) |
| Start premium exam | ✖ | ✖ | ✔ | ✖ | ✔ (via sub) | `create_exam_session` (t) |
| Start hidden or out-of-window exam | ✖ | ✖ | ✖ | ✖ | hidden ✔ | `create_exam_session` (t) |
| Read exam questions (no keys) | ✖ | own session | own session | **✔ (gap)** | own | Express (c) |
| Submit exam | ✖ | own | own | **✔ (gap)** | own | Express + `finalize_exam_submission` (c, t) |
| Read answer keys directly | ✖ | ✖ | ✖ | ✖ | ✔ | RLS (t, r) |
| Obtain answer keys during own live exam | ✖ | **✔ (SEC-01)** | **✔ (SEC-01)** | **✔** | ✔ | `check_practice_answer` (r) |
| Practice on premium questions | ✖ | ✖ | ✔ | ✔ if subscribed (gap) | ✔ | practice RPCs (t) |
| AI essay grading | ✖ | one per session → **unlimited (SEC-03)** | ✔ | ✖ | ✔ | Express (c) |
| AI tutor / progress analysis | ✖ | ✖ | ✔ | ✖ | sub only | `requirePaidSubscription` (c, t) |
| Admin AI PDF/image parsing | ✖ | **✔ (SEC-02)** | **✔ (SEC-02)** | **✔** | ✔ | Express (c) |
| Update own name/avatar | ✖ | ✔ | ✔ | ✔ | ✔ | `update_my_profile` (t) |
| Change own role/tier | ✖ | ✖ | ✖ | ✖ | ✔ | RLS (t) |
| Read others' profiles/results | ✖ | ✖ | ✖ | ✖ | ✔ | RLS (t) |
| Renew subscription | ✖ | ✖ | ✖ | ✖ | ✔ | `admin_renew_subscription` (t) |
| Toggle Pro directly (no ledger) | ✖ | ✖ | ✖ | ✖ | ✔ (unaudited) | RLS (c), SEC-20 |
| Manage questions/tests/blacklist/notifications | ✖ | ✖ | ✖ | ✖ | ✔ | RLS `is_admin()` (c) |
| Write login log | ✖ | own, unlimited | own, unlimited | ✔ | ✔ | Express (c), SEC-09 |

## OWASP ASVS 4.0.3 (Level 2) — selected chapters

| Chapter | Status | Notes |
|---|---|---|
| V2 Authentication | Partial | Rate limits rely on Supabase for direct grants; leaked-password check off; no admin MFA; Telegram replay window |
| V3 Session management | Mostly met | Server-validated JWT; tokens in localStorage (V3.2.3 concern under XSS) |
| V4 Access control | Partial | Deny-by-default RLS (met); function-level control missing on admin AI routes; business-logic access to keys (SEC-01) |
| V5 Validation/encoding | Mostly met | Output encoding in MathText; gaps in practice inputs (SEC-18) |
| V7 Errors/logging | Partial | Generic global error handler (met); raw DB/RPC/AI text in places; incomplete admin audit (SEC-20) |
| V8 Data protection | Partial | See [08](08-BUSINESS-LOGIC-SECURITY.md) and [09](09-INFRASTRUCTURE-SECURITY.md); PII CSV export by admins |
| V11 Business logic | **Not met** | SEC-01, SEC-03 |
| V13 API | Partial | See [05](05-API-SECURITY-REVIEW.md) |
| V14 Configuration | Partial | CSP, CORS outside production, fail-open fallbacks, no CI |

## Scores

- **Authentication: 6/10.** The cryptography is correct and tokens are verified on the server. Points are lost on platform settings, the Telegram design and squatting.
- **Authorization: 5/10.** RLS and the RPC design are strong, but two function-level gaps and a key-disclosing business-logic path remain, and rules are duplicated between SQL and Express.
