# 07 — Remaining risks

## Deployment blockers (must be resolved by the owner)

| # | Risk | Why it blocks | What resolves it |
|---|---|---|---|
| B1 | ~~Production Supabase project is not identified (SEC-22).~~ **Resolved 2026-12-18:** `huypttxfusayjkacsuod` (Supabase project "test"), confirmed from the live bundle, the Vercel project and the project's own API logs (09 §1). Stale references to `fleiexbcgxrfsfyjrdbn` remain in `src/lib/supabase.js:3` (fallback, unused while the env var is set), `docs/redesign/auth-registration.md:3`, `EXECUTION_PROGRESS.md:14`. | — | Optionally remove the stale fallback/docs in a separate change. |
| B2 | ~~Migration 008 is not applied anywhere.~~ **Resolved 2026-12-18:** 007 (prerequisite) and 008 applied to production after a verified backup; schema verified byte-exact, no row changed (09). | — | — |
| B3 | **The remediated server is not deployed.** Production runs `main` @ `73a26fe`. Until this branch is merged and deployed: SEC-02, the API half of SEC-07/18, the server side of SEC-03 and SEC-04, SEC-09/15/16/17/21 and the custom-test seal in submit-exam (SEC-01) stay open; a sealed key or a suspended account makes the live check-answer return 500 instead of 403. | Production is not secured until this is done. | Review and merge the PR, let Vercel deploy `main`, then verify on production (09 §5 lists what to watch). The order is now correct (database first). |
| B4 | `SUPABASE_SECRET_KEY` must be set in every deployed environment or the API answers 503 by design (SEC-15). | — | **Checked 2026-12-18:** set for production and preview in Vercel. |

## Production configuration (not in the repository)

| Setting | Finding |
|---|---|
| Supabase Auth "Confirm email" ON | SEC-04: with it OFF, a squatter could confirm-less sign up with a reserved address before the real Telegram user; the server never deletes a confirmed account (by design), so that victim would get 409 until an admin removes the squat. |
| Leaked-password protection ON | SEC-05. **Still disabled (Supabase advisor, 2026-12-18).** |
| `REDIS_URL` set | SEC-10: shared rate limits across instances (a warning is logged without it). **Not set in Vercel (checked 2026-12-18).** |
| `TURNSTILE_SECRET_KEY` / `VITE_TURNSTILE_SITE_KEY` or Supabase Auth CAPTCHA | registration CAPTCHA (existing control). **Neither Turnstile variable is set in Vercel (checked 2026-12-18)**, so the widget is not rendered; protection then depends on Supabase Auth → Bot and Abuse Protection → CAPTCHA, which could not be inspected. |
| Observe the CSP Report-Only header, then enforce it | SEC-11 (Telegram widget could not be loaded from the sandbox) |

## Residual risks accepted or deferred

| Risk | Severity | Reason |
|---|---|---|
| Retake after self-review of a live scheduled mock: submit blank, review own keys, retake for a high score. | Low–Medium (depends on how results are used) | Not a key disclosure to others; needs a product decision (limit retakes of scheduled mocks during the window, or count the first attempt). |
| Students can share keys out of band after completing a live mock. | Inherent | Mitigation is product-level (randomised variants). |
| Public buckets `mock-test-pdfs`, `question-images`: the paper of a scheduled mock is readable before it opens if its URL leaks (`mock_tests.pdf_url` is visible). Keys are not in these files. | Low | Needs private buckets + signed URLs + frontend change. |
| `/api/grade-answer` has no per-question cap (only 30 AI calls / 15 min per user). Answers only for the user's own submitted exam (not an oracle). | Low (cost) | Capping is a pricing/product decision. |
| Telegram password = HMAC(service key, id); payload replay within 24 h (SEC-19). | Low (needs the service key or a captured fresh payload) | Changing it locks existing users out; needs a migration plan. |
| Default `GRANT ALL` to anon/authenticated on new tables (SEC-14). | Latent | Mitigated by forced RLS on all tables and the RLS-coverage test. |
| Concurrent double start of the same exam can create two in-progress sessions. | Informational | No gain: retakes are allowed; each session has its own timer and one submission. |
| Build-chain advisories (glob, minimatch, workbox-build) | Dev only | Fix is a breaking downgrade of `vite-plugin-pwa`. |
| No CI: the 401 tests are not enforced on merge. | Process | Add a GitHub Actions workflow (`npm test`, `npm audit --omit=dev`, Gitleaks, Semgrep). |

## Functional bugs observed (not security, unchanged)

- `multipart_ab` practice answers are graded by the MCQ branch of `check_practice_answer` and are therefore always wrong (before and after 008).
- The bookmark SELECT policy on `questions` compares `b.question_id = b.id`. It was described here as never matching; that was wrong, a crafted bookmark row makes it match every question. Closed by migration `015_question_key_access.sql`, applied to production on 2026-12-26.

## What local tests cannot show

Local tests prove the code and the SQL. On 2026-12-18 the production database was identified,
backed up and migrated (007 + 008) with the owner's approval, and verified (09). The production
server, its Auth settings ("Confirm email", CAPTCHA) and the live behaviour after deployment
have not been verified: production is not secured until the remediated server is deployed and
checked.
