# 07 — Remaining risks

## Deployment blockers (must be resolved by the owner)

| # | Risk | Why it blocks | What resolves it |
|---|---|---|---|
| B1 | **Production Supabase project is not identified** (SEC-22). `docs/redesign/prod-backup/README.md:3` names `huypttxfusayjkacsuod` as "the database behind https://189prep.uz"; `docs/redesign/auth-registration.md:3`, `EXECUTION_PROGRESS.md:14` and the frontend fallback `src/lib/supabase.js:3` name `fleiexbcgxrfsfyjrdbn`. | Migration 008 must not be applied to a guessed project. | The owner confirms the project from the Vercel production environment (`VITE_SUPABASE_URL`), and records it in one document. |
| B2 | **Migration 008 is not applied anywhere.** Every database-side fix (SEC-01/01b, 03, 04, 06, 07, 08, 13, 18 in SQL, 20) protects production only after it is applied. | Until then production keeps the audited behaviour. The new server alone closes SEC-02, the API half of SEC-07/18, SEC-09/15/16/17/21, and fails closed for SEC-03. | Procedure in 04: backup → staging rehearsal → apply → deploy server. |
| B3 | Deployment order: server before 008 → free essay grading answers 503 and custom-test results withhold all keys (safe, but a visible degradation). | Product impact. | Apply 008 first. |
| B4 | `SUPABASE_SECRET_KEY` must be set in **every** deployed environment, previews included, or the API answers 503 by design (SEC-15). | Preview deployments without it stop working. | Check the Vercel env before deploying. |

## Production configuration (not in the repository)

| Setting | Finding |
|---|---|
| Supabase Auth "Confirm email" ON | SEC-04: with it OFF, a squatter could confirm-less sign up with a reserved address before the real Telegram user; the server never deletes a confirmed account (by design), so that victim would get 409 until an admin removes the squat. |
| Leaked-password protection ON | SEC-05 |
| `REDIS_URL` set | SEC-10: shared rate limits across instances (a warning is logged without it) |
| `TURNSTILE_SECRET_KEY` set | registration CAPTCHA (existing control) |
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
- The bookmark SELECT policy on `questions` compares `b.question_id = b.id` and never matches, so bookmarked questions show no text. Fixing it naively would let a user read keys of bookmarked questions; it needs a key-free view.

## What local tests cannot show

Local tests prove the code and the SQL. They do not prove production is secure: the
production project, its applied migrations, its Auth settings and its environment variables
were not inspected or changed (rules of engagement).
