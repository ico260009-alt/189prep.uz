# 01 — Executive summary

- **Audit:** 189Prep principal security and architecture audit.
- **Date:** 2026-12-18.
- **Commit:** `352fcec`.
- **Method:** white-box review of the whole repository and its git history; local scanners; local reproduction on a throwaway Postgres; read-only metadata from Supabase.
- **Changes made:** none to the application, schema, configuration or deployment.

## Bottom line

189Prep has a sound foundation: forced RLS on every table, server-side grading, atomic exam finalisation, an idempotent subscription ledger, correct Telegram signature checking, and a real database test harness with 273 passing tests. No secrets were found in the repository or its history, and no high or critical dependency advisories ship to users.

The most important weakness is in **exam integrity**. During a live exam, any participant can put the exam's questions into a practice session and get the answer key back from the practice "check answer" function on the first wrong attempt (**SEC-01, High, reproduced**). The keys of scheduled free mocks can even be read before the mock opens. Extracting a 90-question key takes about one minute. Three medium issues follow:

- admin-only AI import endpoints are open to every user (**SEC-02**);
- free users can get unlimited AI essay grading (**SEC-03**);
- a Telegram user can be locked out of sign-in by someone who pre-registers their Telegram id (**SEC-04**).

One Low issue is also real: suspended users keep exam and practice access (**SEC-07**).

The common root cause is architectural. Authorization rules are split between SQL and a large Express file that runs with the service role, and important invariants (such as "keys stay sealed during an exam") live in comments rather than in code or tests.

Finding no Critical issue does **not** mean the platform is secure. Several security-relevant settings live only in the Supabase and Vercel dashboards and could not be observed. It is also unclear which Supabase project is production (SEC-22).

## Findings

Every finding went through fp-check verification (six gates, devil's-advocate checklist, executable and negative PoCs; see [15](15-FP-CHECK-VERIFICATION.md)).

| Category | Count |
|---|---|
| Critical | 0 |
| High (true positive) | 1 (SEC-01) |
| Medium (true positive) | 3 (SEC-02, SEC-03, SEC-04) |
| Low (true positive) | 1 (SEC-07) |
| **True-positive vulnerabilities** | **5** |
| Rejected as vulnerabilities, kept as hardening | 16 |
| Needs information | 1 (SEC-22) |

## Scores (1–10)

| Area | Score | Area | Score |
|---|---|---|---|
| Authentication | 6 | Data protection | 6 |
| Authorization | 5 | Infrastructure | 5 |
| API | 5 | Dependencies | 7 |
| Database | 6 | Architecture | 5 |
| Supabase | 5 | Maintainability | 5 |
| Subscription | 6 | Reliability | 5 |
| Exam integrity | 3 | Security-testing maturity | 6 |

**Overall security: 5.5 / 10. Overall architecture: 5 / 10. Overall technical maturity: 5.5 / 10.**

## Top three actions

1. Seal answer keys while an exam is in progress or before a mock opens: withhold keys until a practice question is finished, and exclude live or unopened tests from practice (one migration plus tests).
2. Add an admin check to the AI import routes, and limit free essay grading per user.
3. Confirm which Supabase project is production, apply a corrected migration 007, turn on leaked-password protection, and add CI that runs the existing tests.

Full detail is in [14-FINAL-AUDIT-REPORT](14-FINAL-AUDIT-REPORT.md) and [04-SECURITY-FINDINGS](04-SECURITY-FINDINGS.md).
