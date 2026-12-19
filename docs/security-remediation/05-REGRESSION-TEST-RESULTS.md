# 05 — Regression test results

All tests run locally against the real implementation: `server.js` against an in-memory
Supabase HTTP fake (`tests/api/fakeSupabase.js`), and every SQL function against a real,
throwaway PostgreSQL built from the migrations (`tests/db/pg.js`). Synthetic accounts
only; no real user data; no remote database.

## Totals (`npm test`, branch head)

| | Before remediation (`5f45f45`) | After |
|---|---|---|
| Tests | 273 | **401** |
| Pass | 273 | **401** |
| Fail / skipped / cancelled | 0 / 0 / 0 | 0 / 0 / 0 |

No existing test was removed, skipped or weakened. `tests/api/server.test.js` gained the new
RPCs in its fake (mirroring migration 008); its assertions are unchanged.

## New permanent tests (128)

| File | Tests | What they exercise |
|---|---|---|
| `tests/db/remediation.test.js` | 37 | SEC-01 (7), SEC-01b (7), SEC-13 (2, real concurrency), SEC-18 (2), SEC-07 (3), SEC-03 (5, incl. 5 concurrent claims), SEC-04 (2), SEC-06 (1), SEC-08 (3), SEC-20 (2), upgrade from a 007 database (3) |
| `tests/db/rollback008.test.js` | 2 | rollback restores the 007 schema and privileges; 008 re-applies |
| `tests/api/remediation.test.js` | 77 | SEC-02 (18), SEC-03 (8), SEC-04 (8), SEC-07 (6), SEC-18 check-answer (18) and start-practice (11), SEC-01 submit redaction (3), hardening: SEC-09, SEC-16 (2), SEC-21 (2) |
| `tests/api/config.test.js` | 4 | SEC-15 fail-closed and no false alarm; SEC-21 dev vs Vercel CORS (each in a child process with its own environment) |
| `tests/unit/ip-blacklist.test.js` | 3 | cold-start enforcement, cache reuse, bounded wait |
| `tests/unit/csp-config.test.js` | 3 | Report-Only CSP, enforced CSP intact, no inline scripts in `index.html` |
| `tests/unit/katex-version.test.js` | 2 | patched katex, rendering unchanged |

Each security group has the four parts the brief asks for: the property (named
`property: …`), an unauthorized case, a legitimate case (`legitimate: …`) that must keep
working, and assertions on the resulting state (database rows, claim table, attempt
counts), not only on status codes.

## Fail-before / pass-after evidence

| Run | Result |
|---|---|
| DB remediation suite without migration 008 (`PG_TEST_EXCLUDE_MIGRATIONS`) | 36 tests: 26 fail, 10 pass (the 10 are legitimate/unchanged-behaviour checks). The 37th test (SEC-08 future column) was added later and fails with the previous guard (run with 008 at `c1ce14b`). |
| New API/unit tests against the pre-fix `server.js` and `lib/` | 81 tests: 55 fail, 26 pass (legitimate cases and behaviour that already held) |
| SEC-16 health test | fails before (DB error text returned), passes after |
| CSP config test without the `vercel.json` change | 1 of 3 fails |
| Post-patch validation (doc 08) | every exploit/variant group fails on `5f45f45` and passes on `2be20f0` |

## Other checks

| Check | Result |
|---|---|
| `npm run lint` (oxlint) | exit 0; 0 errors; 42 warnings (44 before; none new in changed code) |
| `npm run build` (vite) | success |
| Browser (Playwright/Chromium), built SPA with the strict CSP **enforced** | `/`, `/login`, `/register`, `/legal/terms`, `/404` render; 0 CSP violations; 0 page errors |
| E2E Python suites in `tests/e2e/` | not run (they need a running dev stack and were not part of `npm test`) |
