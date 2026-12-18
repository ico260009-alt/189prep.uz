# Authentication: final review and audit

Scope: everything on branch `claude/exciting-rubin-q7wrnx` against `main`:
- registration page;
- e-mail sign-in, reset and resend;
- `POST /api/auth/register`;
- Telegram hardening;
- migration 007;
- the showcase panel beside the forms.

Companion to [`auth-registration.md`](auth-registration.md), which holds the design, the required dashboard actions and the test inventory.

Method:
- read the whole diff;
- reran every test suite;
- reran each new test against the previous code to confirm it catches the bug;
- ran an axe-core scan (WCAG 2.0/2.1/2.2 A and AA plus best practices) on `/login`, `/login?verified=1` and `/register`, in Uzbek and Russian, at 1440 px and 390 px;
- ran `npm audit` and a secrets grep.

## Fixed in this review

| # | Area | Finding | Fix | Proof |
|---|---|---|---|---|
| R1 | Security (high) | Confirmation e-mail links could point at any origin that CORS trusts. That includes the pattern `https://189prep-*.vercel.app` and every `*.189prep.uz` subdomain. Anyone can create a Vercel project called `189prep-<anything>`. The Origin header can be forged outside a browser. With the implicit flow, the link delivers a session in its URL fragment to whatever page it opens. | The link origin now has its own exact allowlist (`isEmailRedirectOrigin`): the canonical site, `https://189prep.vercel.app` and `ALLOWED_ORIGIN`. Anything else falls back to `https://189prep.uz`. CORS is unchanged. Supabase's own Redirect URLs list is a second gate (doc item 3 now warns against wildcards). | `tests/api/auth.test.js`, "CORS-trusted look-alikes…". It fails on the previous `server.js`. |
| R2 | Security (medium) | Failed CAPTCHAs did not count toward the per-IP registration limit. Every 400 was skipped, so a bot could make unlimited Cloudflare verification calls. | Failed CAPTCHAs now count. Malformed forms still don't, so a school lab typing mistakes doesn't lock itself out. | "failed CAPTCHAs use up the IP quota". It fails on the previous `server.js`. |
| R3 | Security (low) | Local-development origins (`http://localhost`) were accepted as e-mail link targets whenever `NODE_ENV` was not `production`. | Also refused when running on Vercel (`VERCEL` set), so a misconfigured environment variable can't re-open it. | Code review. |
| R4 | Accessibility (WCAG 2.2.2) | The register panel's auto-advancing cards paused on hover and focus but could not be stopped. | Picking a step stops autoplay for good. Reduced motion still disables it entirely. | Browser check: after picking step 3, the same card was still in front 9 s later. |
| R5 | Responsive | On phones the tutor card was hidden, so steps 2 and 3 of the rail highlighted cards nobody could see. | On phones the three cards share one slot and only the chosen one shows. The slot keeps the tallest card's height, so nothing below it moves. | Board height stayed 205 px across all three steps at 390 px. |
| R6 | Accessibility (best practice) | The top bar (logo, "Bosh sahifa") sat outside any landmark. | It is now a `<header>` on login, register and reset. | axe: 0 violations on every page, language and width (was 1). |

## Reviewed and found sound

### Security

- **Passwords are never stored or logged by us.**
  - Supabase Auth hashes them with bcrypt.
  - The 72-byte bcrypt limit is enforced before sending, so no silent truncation.
  - A test greps the logs for the password.
- **Account enumeration.**
  - Register returns the same 202 for new and existing addresses.
  - "Forgot password" and "resend" give the same answer whether or not the address exists.
  - Sign-in returns a single "e-mail or password is wrong" message.
- **Server-side validation is the authority.** The same `shared/authValidation.js` runs in the browser and on the server. 20 bypass cases are tested: types, arrays, Unicode controls, bidi overrides, oversize bodies, and extra fields like `role` or `app_metadata`.
- **Privilege escalation.**
  - No user UPDATE policy exists on `profiles`.
  - The self-insert fallback is pinned to a free user.
  - Migration 007 ignores `telegram_id` unless the address is the server-minted `tg_<id>@t.me`.
  - `app_metadata` (writable only with the secret key) marks Telegram accounts.
- **Telegram address squatting.** An unconfirmed account holding `tg_<id>@t.me` is removed only after `getUserById` confirms the auth address matches. A confirmed account is never touched automatically.
- **Error disclosure.**
  - The global handler returns only HTTP status text.
  - Supabase and Telegram errors are mapped to codes.
  - Raw messages never reach the browser.
- **Redirects after login.** `safeInternalPath` rejects `//host`, `/\host`, schemes, control characters and loops back to auth pages.
- **Unconfirmed tokens.** The API refuses tokens for addresses that are not confirmed (403 `email_not_confirmed`), even if Supabase's "Confirm email" is switched off.
- **Secrets.** Only `server.js` uses the secret key, and a unit test fails if browser code references it. The key in `src/lib/supabase.js` is the public anon key, which is fine.
- **Rate-limit stores.** Each limiter has its own Redis prefix, so counters no longer collide.

### Architecture

- **One auth system.** Supabase Auth remains the only identity provider. Telegram, Google and e-mail all end in a Supabase session, and no parallel user table or password store was added.
- **Why register goes through the API but sign-in doesn't.** Registration needs things the browser can't do: rate limits per IP and per address, the reserved-domain check, a safe link origin, and enumeration parity. Sign-in, reset and resend go straight to Supabase, so they inherit its CAPTCHA and rate limits (dashboard items 5–6).
- **Shared rules.** Validation lives once in `shared/` and is imported by both sides. Messages are keyed by code, so Uzbek and Russian stay in step.
- **Database changes.** Migration 007 is additive and comes with a tested rollback (`docs/redesign/prod-backup/rollback_007.sql`).
- **Showcase panel.**
  - It is presentational only, with no data fetching.
  - Its sample figures are labelled as samples and match real product facts: the /189 scale, the 93 + 63 + 33 split, the exam formats, AI tutor on Pro.
  - It reuses existing translations (`hero.title`, `sheet.tutorQ/A`, `formats.rows`) rather than adding copies.

### Web design and accessibility

- **Accessibility scan.** axe reports 0 violations on all 8 page/language/width combinations, contrast included.
- **Forms.**
  - Every input has a visible label.
  - Errors are linked with `aria-describedby` and marked with `aria-invalid`.
  - On submit, focus moves to the first field with an error.
  - Server errors use `role="alert"`, and the strength meter announces changes politely.
  - The show/hide password button is a toggle (`aria-pressed`).
- **Keyboard.**
  - The showcase comes after the form in tab order.
  - Its step buttons show a visible focus outline.
  - The fake product cards are `aria-hidden`, so screen readers aren't read invented numbers.
- **Layout.**
  - Tested at 1440, 820 and 390 px with no horizontal scrolling.
  - Below 960 px the form comes first and the panel follows.
  - Reduced motion turns off all card, bar and chart animation.
- **Look.** The design stays within the existing Coral tokens and fonts: board and cotton colours, Onest and Geist Mono. No new colours or fonts were introduced.

## Open items (not fixed here)

| Risk | Severity | Why it is open / what to do |
|---|---|---|
| Sessions stored in `localStorage`, and the CSP allows `'unsafe-inline'` scripts | Medium | Existing before this branch. Removing `'unsafe-inline'` needs the Telegram widget's inline callback reworked. |
| Direct calls to Supabase signup skip our API's name and password rules | Low | The database rules (007) and Supabase's password policy still apply (dashboard item 4). A "before user created" auth hook would close it fully; it needs a Supabase staging project to test. |
| Pre-registered address meets a later Google sign-in | Low | With "Confirm email" ON an unconfirmed pre-registration can't be used. Check identity-linking behaviour on staging before launch. |
| `katex` < 0.19 prototype-pollution advisory (low) | Low | Existing before this branch. The fix is a major-version bump; do it separately with the formula renderer tested. |
| Production dashboard settings (SMTP, Confirm email, CAPTCHA, Redirect URLs, password policy) | Blocker for launch | They can't be changed from here, so they are listed step by step in `auth-registration.md`. Until custom SMTP is configured, confirmation e-mails won't reach students. |

## Results

| Check | Result |
|---|---|
| `npm test` (unit, API, DB on throwaway PostgreSQL) | 269 / 269 pass |
| `python3 tests/e2e/auth_flow.py` (browser) | 43 / 43 pass |
| `npm run build` | OK |
| `npm run lint` | 0 errors |
| axe-core, 8 page/language/width combinations | 0 violations |
| `npm audit --omit=dev` | 1 low (katex, existing before this branch) |

## Scores

| Area | Score | Note |
|---|---|---|
| Security (code) | 9 / 10 | Main remaining item: XSS exposure through `localStorage` sessions, which predates this work. |
| Security (as deployed today) | 6 / 10 | Rises to 9 once dashboard items 1–5 are done. |
| Architecture | 9 / 10 | One identity system, shared rules, additive migration with rollback. |
| Accessibility | 9 / 10 | No automated findings; a manual screen-reader pass is still recommended. |
| Visual design and responsiveness | 9 / 10 | |
| Test coverage | 9 / 10 | Each fix has a test that fails on the old code. |

## Production deploy (2026-12-18)

Deployed `main` @ `f4f8440` to production with your approval (Vercel `dpl_HnNKTZBdNrLBPvM3mbyLDiUhFePF`, READY).

Smoke test on `https://www.189prep.uz`. Read-only: no accounts were created.
- `/`, `/login`, `/register` and `/reset-password` all return 200, and the bundle contains the register page.
- `POST /api/auth/register` with an invalid body returns 400 with field codes only.
- Malformed JSON returns 400 `Bad Request`, with no parser details.

Follow-up found by the smoke test: the canonical host is `www.189prep.uz`, because the apex redirects there. It is now on the exact e-mail-link allowlist (test added). Production still runs `f4f8440` without this change, so links go to the apex and redirect to `www`, which also works.

Not done, because I have no access to the production Supabase project: migration 007 and the dashboard settings in `auth-registration.md`. In the Supabase dashboard, set the Site URL to `https://www.189prep.uz`.
