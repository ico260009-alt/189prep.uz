# 13 — Security roadmap

These are recommendations only. **Nothing here has been applied.**

Each fix should follow `RULES-OF-ENGAGEMENT.md`:
- one small pull request;
- a regression test that fails before the fix;
- variant check;
- human review;
- migrations rehearsed on staging, then applied by a person.

## Top 10 remediation priorities

| # | Priority | Item | Finding | Effort | Regression test |
|---|---|---|---|---|---|
| 1 | Now | Seal answer keys. Make `check_practice_answer` return `correctOptionIndex`, `correctAnswer` and explanations only when the question is finished (correct, or attempts exhausted). Exclude tests with an `in_progress` exam for the caller, or outside their availability window, from **both** admission branches of `create_practice_session`, from `generate_random_practice_session` and from `get_question_metadata`. Filtering `was_served_question` alone is not enough. | SEC-01 | S–M (one migration) | DB tests: (a) live exam, practice with its ids, first wrong check returns no key; (b) the same for a test with a future `available_from` |
| 2 | Now | Add an admin role check (`is_admin` via `loadProfileEntitlement`) to `/api/detect-boxes`, `/api/parse-cropped` and `/parse-pdf`, before the large body parser. | SEC-02 | S | API test: non-admin gets 403 |
| 3 | Now | Limit free essay grading per user and period (for example, a counter in SQL), not per session. | SEC-03 | S–M | API test: second practice session grading is refused for a free user |
| 4 | Next | Apply migration 007 after fixing its leading-zero normalisation (compare `v_tg_text::bigint::text`). Add a squatter cleanup path keyed on `telegram_id`. | SEC-04, SEC-22 | S | DB test `tg_0123@t.me` |
| 5 | Next | Resolve which Supabase project is production. Record the migration state per environment in one document. Re-run the advisors on the real production project. | SEC-22 | S (owner) | — |
| 6 | Next | Turn on leaked-password protection; confirm Confirm-email, CAPTCHA and the redirect allowlist; record these settings in the repository. | SEC-05 | S (dashboard) | — |
| 7 | Next | Revoke EXECUTE from `anon` (and from `authenticated` where not needed) on every SECURITY DEFINER function. Make the test stub reproduce hosted default ACLs. | SEC-06 | S | DB test with hosted-style grants |
| 8 | Next | Enforce suspension centrally: in `authMiddleware` (one profile read, cached briefly) and in the practice and check RPCs. | SEC-07 | S | API + DB tests |
| 9 | Soon | Add CI (GitHub Actions) running `npm test` (including the DB suite), `npm audit --omit=dev`, Gitleaks and Semgrep on every pull request. Require it before merge or deploy. | SEC-22, W6 | M | — |
| 10 | Soon | Fail closed in production: refuse to start without `SUPABASE_SECRET_KEY`, `REDIS_URL` and `TURNSTILE_SECRET_KEY`; extend `/api/health` to check the admin client without returning raw errors; move the IP blacklist to Vercel Firewall or the DB with `inet`/`cidr`. | SEC-10, SEC-15, SEC-16 | M | Unit tests on config guard |

## Further items

- **Limit retakes or randomise.** Limit retakes of completed scheduled mocks, or shuffle and randomise question variants. Do not return keys in the submit response for scheduled mocks until the window closes. (SEC-01 widening)
- **Column-level UPDATE grant** on `notifications(is_read)`. (SEC-08)
- **Rate-limit `/api/auth/log`** and derive "success" server-side only. (SEC-09)
- **Remove `'unsafe-inline'`** from `script-src`; unify the CSP in one place; resolve the XFO/frame-ancestors conflict. (SEC-11)
- **Upgrade `katex`** to ≥0.18.2 (0.19.1 is available). (SEC-12)
- **`FOR UPDATE`** in `check_practice_answer`. (SEC-13)
- **Replace default `GRANT ALL`** with per-table grants; add a CI check for `relrowsecurity = false`. (SEC-14)
- **Gemini key and AI logging:** send the key in the `x-goog-api-key` header; log hashes or lengths, not raw AI output. (SEC-17)
- **Validate practice input:** validate `count` in Express (SQL already caps it at 200); validate UUIDs in `check-answer`; return generic errors. (SEC-18)
- **Telegram passwords:** use a dedicated pepper secret (or admin-minted sessions) instead of the service key; store used `hash` values for the 24 h window to stop replay. (SEC-19)
- **Audit admin actions:** extend the audit trigger to `profiles` (role, suspension, subscription) and `questions`; route the direct Pro toggle through `admin_renew_subscription`. (SEC-20)
- **CORS opt-in:** switch the development CORS behaviour to an explicit flag. (SEC-21)
- **Remove or archive** `temp_schema.sql`, `/parse-pdf` and the unused edge function, or bring them under the same policy. (W8)
- **Split `server.js`** into route modules, each declaring its required role, suspension, entitlement and limiter, so checks cannot be forgotten. (W1, W3)
- **Admin MFA:** require it for admin accounts (Supabase MFA), and log CSV exports.
- **Privacy:** add a data retention policy for `login_logs` and results; name Groq and Gemini as processors in the privacy page.

## Sequencing

```mermaid
gantt
  dateFormat  YYYY-MM-DD
  title Remediation plan (indicative)
  section Now (week 1)
  SEC-01 seal keys            :a1, 2026-12-21, 3d
  SEC-02 admin AI check       :a2, 2026-12-21, 1d
  SEC-03 essay quota          :a3, 2026-12-22, 2d
  section Next (weeks 2-3)
  Resolve prod project (SEC-22):b1, 2026-12-28, 2d
  SEC-04 + apply 007          :b2, after b1, 3d
  SEC-05/06/07                :b3, after b1, 4d
  section Soon (month 1-2)
  CI pipeline                 :c1, 2027-01-04, 5d
  Fail-closed config, WAF     :c2, after c1, 5d
  Audit trail, CSP, refactor  :c3, after c2, 15d
```
