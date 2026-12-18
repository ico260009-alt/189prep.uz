# 10 — Architecture assessment

## Strengths

1. **Integrity-critical writes live in the database.**
   - Exam start, practice creation, finalize, renewal and presence are SECURITY DEFINER RPCs with pinned `search_path`.
   - `finalize_exam_submission` is callable only by the service role, and users have no write policies on results.
   - This is the right shape for a Supabase application.
2. **Forced RLS on every table** and a test that fails if a table lacks it (`security.test.js:228`).
3. **Server-side grading** (`lib/scoring.js`), so the client never sends points.
4. **Good test harness.** `tests/db/pg.js` replays every migration into a throwaway Postgres and simulates JWT claims, so DB policies can be tested without a cloud project. There are 273 tests and all pass.
5. **Careful recent hardening:** 003–007, Turnstile that fails closed, anti-enumeration, exact redirect origins, the renewal ledger, presence privacy and CSV formula neutralisation.
6. **No automated payment surface**, which removes a whole class of webhook and callback bugs.

## Weaknesses (most serious first)

| # | Weakness | Consequence | Evidence |
|---|---|---|---|
| W1 | **Two parallel authorization planes.** Express runs most logic with the service role and re-implements checks by hand; PostgREST/RPC enforces RLS. | Rules drift: suspension enforced in 3 of 11 routes, admin role in 0 routes, input caps only in Express while the same RPC is callable directly. | SEC-02, SEC-07, SEC-18; `server.js` |
| W2 | **Business invariants not stated as code.** "Keys stay sealed during an exam" is an assumption in comments (`003:81-83`), not a checked invariant. | SEC-01 slipped through a security-focused migration and its tests. | `003:84-99`, `001:691-698` |
| W3 | **Monolithic `server.js`** (1564 lines): auth, AI parsing, exams, practice, grading and tutor in one file. Large client components too (`ExamLayout.jsx` 1166 lines). | Hard to review; any route can reach `supabaseAdmin`; no per-route policy declaration. | — |
| W4 | **Security depends on unrecorded platform configuration:** Supabase Auth settings (confirm e-mail, CAPTCHA, leaked-password check, redirect allowlist), Vercel environment (`NODE_ENV`, `REDIS_URL`, secrets). | Fail-open fallbacks (SEC-10, SEC-15, SEC-21); cannot be audited from the repository. | — |
| W5 | **Stateful controls on stateless hosting** (in-memory limits, blacklist, cache). | Controls weaken as traffic grows. | SEC-10 |
| W6 | **No CI, manual migrations, inconsistent environment records.** | Regressions and drift between environments; unclear which DB is production. | SEC-22 |
| W7 | **Broad default grants** (`GRANT ALL` + default privileges). | One forgotten `ENABLE RLS` exposes a table. | SEC-14 |
| W8 | **Dead or duplicate paths:** `/parse-pdf` (unreachable on Vercel), unused edge function with a different policy, legacy `temp_schema.sql`, fallback sequential writes in submit. | Confusing inventory; a stale copy may get revived. | — |

## Reliability

- **Good:**
  - Atomic finalize with an expiry grace period.
  - Idempotent renewals.
  - Explicit error checks on writes (introduced in `5b332af`).
  - Essay claims are released on error.
- **Weak:**
  - `uncaughtException` is swallowed.
  - Per-instance state.
  - AI calls with up to 15 retries inside a 60 s function (risk of timeouts and cost).
  - The health check does not test the service key.
  - No structured logging or alerting.

## Maintainability

- **Good:** comments explain intent and cite audit IDs; shared validation modules are used on both client and server.
- **Weak:**
  - Very large files.
  - Mixed languages in user-facing errors.
  - Duplicated entitlement logic in SQL and JS (kept consistent today, by hand).

## Scores

| Area | Score | Reason |
|---|---|---|
| Architecture | 5/10 | The DB-centric design is right, but W1–W2 produce real vulnerabilities and W4 hides security state outside the code |
| Maintainability | 5/10 | Good comments and tests; monolithic files and duplicated rule sets |
| Reliability | 5/10 | Atomic and idempotent core flows; fail-open configuration, weak observability, serverless state |
