# E-mail registration and authentication security (December 2026)

**Status:** implemented and tested locally. Migration `007` is **not applied**. Nothing deployed. No Supabase or Vercel setting was changed: the production project (`fleiexbcgxrfsfyjrdbn`) is not reachable from the tools used, and every dashboard step below is for you.

## What was added

| Part | What it does |
|---|---|
| `/register` (`src/pages/AuthPage/RegisterPage.jsx`) | Full name, e-mail, password + confirmation (show/hide, strength meter), Terms and Privacy checkboxes, optional Turnstile CAPTCHA. Guest-only route. Uzbek and Russian. After submitting, a "check your e-mail" screen (or "now sign in" when e-mail confirmation is off). |
| `/login` (`AuthPage.jsx`) | Telegram and Google unchanged. Added e-mail + password sign-in, "forgot password" (generic answer), and "resend confirmation e-mail" when the address is unconfirmed. |
| `/reset-password` (`ResetPasswordView.jsx`) | Same password policy as registration (was 6 characters). Without a recovery session, shows "link expired" instead of a form that fails. Never shows raw Supabase errors. |
| `POST /api/auth/register` (`server.js`) | The authority for registration: validates every field again (`shared/authValidation.js`), rate limits per IP (20/h, validation failures not counted) and per address (3/h), checks CAPTCHA, then calls Supabase Auth `signUp`. Supabase hashes and stores the password; it never touches our tables or logs. |
| `shared/authValidation.js` | One set of rules for browser and server: names (letters in any script, apostrophes, no control/zero-width/bidi characters, 2–80), e-mail (ASCII, ≤ 254, `t.me` reserved), password (8+ characters, ≤ 72 bytes, letter + digit, not common, not containing the name or e-mail), redirect guards. |
| Migration `007_signup_profile_hardening.sql` | See "Database" below. Rollback: `docs/redesign/prod-backup/rollback_007.sql` (tested). |

## Vulnerabilities found and fixed

| # | Severity | Finding | Fix | Test |
|---|---|---|---|---|
| A1 | High | **Telegram account lock-out through signup metadata.** `handle_new_user()` copied `telegram_id` from `raw_user_meta_data` (user-controlled) into a UNIQUE column. Anyone calling Supabase's public signup with `{telegram_id: <victim>}` made that Telegram user's first login fail permanently. | `007`: `telegram_id` is only taken for the reserved `tg_<id>@t.me` address of that same id. | `tests/db/signup.test.js` (fails on the old trigger) |
| A2 | High | **Squatting `tg_<id>@t.me`.** The e-mail provider is enabled (Telegram needs it), so anyone could register a Telegram user's reserved address directly; that user's login then failed (sign-in wrong password, create "already registered"). | `/api/auth/register` refuses `t.me`. The Telegram route now removes an **unconfirmed** account on its reserved address (it can never be confirmed; nobody receives mail at t.me) and creates the real one. A confirmed one is never deleted (generic 409, logged as `telegram_account_conflict`). New Telegram accounts carry `app_metadata.telegram_id` (only the secret key can write it). | `tests/api/auth.test.js` |
| A3 | Medium | Internal error text reached users: Telegram route echoed Supabase messages; the global handler returned `err.message` (incl. JSON parser details); the login page printed raw server responses; reset page printed raw Supabase errors. | Generic messages everywhere; fixed codes mapped to uz/ru text (`authMessages.js`). | API + unit tests |
| A4 | Medium | Profile fields from signup unbounded/unfiltered: megabyte names, bidi-override names (spoofing in admin), `javascript:` avatar URLs. | `007`: `clean_display_text()` strips invisible characters, caps names at 80; only `https://` avatars; same filter in `update_my_profile()`. | DB tests |
| A5 | Medium | Weak password policy (6 characters) on reset. | Shared policy (above). | Unit + e2e |
| A6 | Low | API accepted tokens of unconfirmed addresses. | `authMiddleware` refuses them (`403 email_not_confirmed`). | API test |
| A7 | Low | Rate limiters shared one Redis store with one prefix, so their counters mixed. | One prefix per limiter. | — |
| A8 | Low | Post-login redirect followed `location.state` without a check. | `safeInternalPath()` (internal paths only). | Unit + e2e |

Account enumeration: the register reply is identical for new and existing addresses (with "Confirm email" on, Supabase sends nothing for a repeat; with it off, no session is handed out and the user signs in normally). Sign-in uses Supabase's single "invalid credentials" answer. Password reset and resend always show the same confirmation.

## Database review (RLS)

Checked every table and SECURITY DEFINER function in migrations 001–007:

- RLS is enabled **and forced** on every table in `public`. Users read only their own profile; there is no user UPDATE/DELETE policy on `profiles`, and the self-insert fallback only allows a plain free profile (003). Registration cannot create an admin or a subscriber (tested by passing `role`, `subscription_tier` etc. in metadata and in the API body).
- Every SECURITY DEFINER function sets `search_path`; all callable ones have `EXECUTE` revoked from `PUBLIC` and granted narrowly. The two without explicit revokes (`handle_new_user`, `log_admin_action`) return `trigger` and cannot be called through the API. The new `clean_display_text()` is revoked from `PUBLIC` (tested).
- Service-role key: only `server.js` uses `SUPABASE_SECRET_KEY`; a unit test fails if any browser file references it. The publishable key in `src/lib/supabase.js` is public by design.

## Required before this works in production (you)

| # | Where | Action | Why |
|---|---|---|---|
| 1 | Supabase → Authentication → Sign In / Providers → Email | Keep **enabled**; turn **Confirm email ON**. | The verification flow. Telegram and Google accounts are created confirmed, so they are unaffected. With it off, the squatter clean-up (A2) cannot work and registration skips verification. |
| 2 | Supabase → Authentication → **SMTP Settings** | Configure **custom SMTP** (e.g. Resend, Postmark, Mailgun) with a sender on `189prep.uz`. | Supabase's built-in mailer only delivers to your team's own addresses and a few messages per hour: without custom SMTP, students never receive confirmation or reset e-mails. |
| 3 | Supabase → Authentication → URL Configuration | Site URL `https://www.189prep.uz` (the apex redirects there). Redirect URLs: `https://www.189prep.uz/login`, `https://www.189prep.uz/reset-password`, `https://189prep.uz/login`, `https://189prep.uz/reset-password` (and preview URLs if wanted). Do **not** add a wildcard such as `https://189prep-*.vercel.app/**`: anyone can create a Vercel project with that prefix. | E-mail links redirect only to listed URLs. The API also only puts an origin into a confirmation link if it is listed exactly (`https://www.189prep.uz`, `https://189prep.uz`, `https://189prep.vercel.app`, or `ALLOWED_ORIGIN`); to test sign-up on a preview, add that exact preview origin to `ALLOWED_ORIGIN` and to Supabase's Redirect URLs. |
| 4 | Supabase → Authentication → Policies (Password) | Minimum length 8; require letters and digits; enable **leaked password protection** (paid plans). | Server-side enforcement that also covers calls made directly to Supabase. |
| 5 | Supabase → Authentication → **Bot and Abuse Protection** | Enable CAPTCHA with **Cloudflare Turnstile**; then set `VITE_TURNSTILE_SITE_KEY` in Vercel (Production) and **redeploy**. Leave `TURNSTILE_SECRET_KEY` unset. | One setting protects sign-in, password reset and registration (the API forwards the token). Without it, login brute force is limited only by Supabase's per-IP rate limit. |
| 6 | Supabase → Authentication → Rate Limits | Review "sign-ups and sign-ins" (default 30 per 5 min per IP). | Login goes browser → Supabase, so this is its brute-force limit. |
| 7 | Supabase → Authentication → (Email) | Turn on **Secure password change** and **Secure email change**. | A signed-in session alone then cannot change the password without re-authentication. |
| 8 | Supabase SQL editor (staging first) | Apply `supabase/migrations/007_signup_profile_hardening.sql` after 003–006. | A1, A4. |
| 9 | Vercel → Environment Variables | Optional `PUBLIC_SITE_URL` (defaults to `https://189prep.uz`). Recommended `REDIS_URL`. | Without Redis, rate limits are per function instance. |

Order: 8 (staging) → 2 → 3 → 4 → 1 → 5 → deploy → 8 (production).

## Remaining risks (not fixed)

- **Sessions in localStorage** (supabase-js default for SPAs) plus `script-src 'unsafe-inline'` in the CSP: an XSS would expose tokens. Pre-existing; removing `'unsafe-inline'` needs the Telegram widget's inline handler reworked.
- **No per-account lockout** for password guessing (Supabase does not offer one); mitigated by items 5–6.
- **Direct calls to Supabase signup** bypass our API's name/password rules (not the database rules in 007, nor Supabase's own password policy, item 4). A Supabase "before user created" hook could close this fully; not added because its behaviour for admin-created (Telegram) users could not be verified without a Supabase instance.
- A Google account whose e-mail Google reports as **unverified** now gets `403` from the API (A6). Very rare; such users can sign in with Telegram.
- After sign-out the app lands on `/login`, not `/` (an existing race in `handleLogout`). The session is revoked either way.
- Admin → Users shows raw error text on a failed password-reset e-mail (admin only).

## Tests

| Suite | Count | Covers |
|---|---|---|
| `tests/unit/auth-validation.test.js` | 18 | names/e-mail/password rules, Unicode, redirect guards, Turnstile fail-closed, message mapping, no service key in browser code |
| `tests/api/auth.test.js` | 52 | register success, normalisation, verification policy (on/off), duplicate e-mail parity, 20 bypass/validation cases, body limits, extra-field stripping, redirect origin (incl. CORS-trusted look-alikes), Supabase error mapping, no password in logs, per-IP and per-address limits, failed CAPTCHAs counted, CAPTCHA modes, Telegram squatter, token checks, error disclosure |
| `tests/db/signup.test.js` | 15 | 007 trigger (A1, A4), privilege escalation through metadata, profile isolation/ownership, `update_my_profile`, rollback |
| `tests/e2e/auth_flow.py` | 43 | browser: register → unverified login refused → resend → confirm → login → reload → guest-only → logout (token revoked) → protected routes → duplicate parity → forgot password → expired reset link → mobile/RU/keyboard |

Run: `npm test` (unit, API, DB on a throwaway local PostgreSQL) and `python3 tests/e2e/auth_flow.py`.
