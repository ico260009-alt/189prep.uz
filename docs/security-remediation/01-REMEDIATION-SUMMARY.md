# 01 — Remediation summary

The security audit of 189prep (`docs/security-audit/`) confirmed five vulnerabilities and
two further weaknesses. All of them are now fixed in the repository, each with regression
tests that fail on the audited code and pass on the fixed code, and an independent
post-patch validation run with no findings and no gaps.

**Production readiness: database migrated and verified; server deployment pending — production not yet secured.**
On 2026-12-18, with the owner's approval, the production project was identified
(`huypttxfusayjkacsuod`), backed up, and migrations 007 + 008 were applied and verified there
(09-PRODUCTION-MIGRATION-RECORD.md). The remediated server (this branch) is not deployed; nothing
was changed on Vercel.

## What changed

| Area | Change |
|---|---|
| Exam integrity | Answer keys are sealed while a user's exam is in progress and for scheduled mocks before they open and while they are live (until the user has completed them). Enforced in the database at every place a key can leave it, and in custom-test results. The 3-attempt cap is concurrency-safe. |
| Access control | AI import routes are admin-only; suspended accounts lose exam, practice and answer-grading access, and their open sessions are closed. |
| AI cost | One free essay grading per user and essay question, claimed atomically; failures don't consume it. |
| Identity | Telegram ids are canonical; squatted links are quarantined and blocked by a constraint; concurrent first logins work. |
| API | Strict input validation; no database error text in responses. |
| Hardening | anon cannot execute definer functions; notifications can only be marked read; admin changes audited; fail closed without the service key; no DB errors from health; auth-log rate limit; IP blacklist on cold start; Gemini key in a header; dev-only localhost CORS; Report-Only strict CSP; katex upgraded. |

## Numbers

| | Before | After |
|---|---|---|
| Tests (`npm test`) | 273 pass | **401 pass**, 0 fail, 0 skipped |
| New tests | — | 128 (DB 39, API 81, unit 8) |
| New tests failing on the audited code | — | DB 26/36, API/unit 55/81 (the rest are legitimate-behaviour checks) |
| `npm audit --omit=dev` | 1 low | 0 |
| Lint errors / warnings | 0 / 44 | 0 / 42 |

## Documents

- 02 fix register (every finding and its status)
- 03 architecture changes
- 04 database migrations (008, tests, rollback, production procedure)
- 05 regression test results
- 06 dependency and static analysis
- 07 remaining risks and blockers
- 08 final verification (post-patch validation, fp-check, variant analysis, differential review)
