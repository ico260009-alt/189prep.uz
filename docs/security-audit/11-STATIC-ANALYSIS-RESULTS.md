# 11 — Static analysis and scanner results

- Raw output is in `docs/security-audit/raw/` (gitignored, never committed).
- All scanners ran locally. No source code was sent to an external service.
- Run date: 2026-12-18, commit `352fcec`.

## Semgrep

- **Version:** 1.190.0, run with `--metrics=off --disable-version-check`.
- **Command:**
  ```
  semgrep scan --metrics=off --disable-version-check \
    --config <scratch>/rules/semgrep-rules/javascript --config …/typescript \
    --config …/generic/secrets --config …/json --config …/html \
    --config <scratch>/rules/tob-rules/javascript \
    --exclude node_modules --exclude dist --sarif -o raw/semgrep.sarif --json-output=raw/semgrep.json \
    server.js api lib shared src supabase vercel.json vite.config.js index.html
  ```
- **Rules:** a local clone of `semgrep/semgrep-rules` (`bcee624`) and `trailofbits/semgrep-rules` (`31390b3`). The registry `semgrep.dev` is blocked by the network policy, so registry packs (`p/default`, `p/owasp-top-ten`) and Pro interfile rules **did not run**.
- **Scope:** 107 files tracked by git; 450 rules; parse rate about 100%; 0 errors.
- **Result:** 326 findings.
  - 284 `jsx-not-internationalized`
  - 9 `missing-template-string-indicator`
  - 9 `javascript-confirm`
  - 8 `no-stringify-keys`
  - 3 `jsx-label-not-i18n`
  - 3 `react-props-in-state`
  - 2 `detect-redos`
  - 2 `react-props-spreading`
  - 1 `missing-integrity`
  - 1 `robots-denied`
  - 1 `useless-ternary`
  - 1 `javascript-alert`
  - 2 JWT detections
- **Triage**
  - **No true security positive.**
  - Both ReDoS hits are not exploitable:
    - the e-mail regex runs after a length cap;
    - the MathText regex runs client-side on admin-authored content.
  - The JWT is the public anon key.
  - Everything else is code quality.
- **Limitations**
  - The rule set is intra-file.
  - Semgrep cannot see SQL RPC logic, so it could never find SEC-01, SEC-03 or SEC-02. These were found by manual review.
  - The JS rule packs have limited Express-authorization coverage.

## CodeQL

- Not installed in this environment, and it could not be installed through the allowed channels during Task 0. **Not run.**

## Gitleaks

- **Version:** 8.30.1.
- **Commands:**
  - `gitleaks git . --redact --report-format json` (history, 50 commits, 8.13 MB)
  - `gitleaks dir . --redact`
- **Result:** 83 hits in history and 85 in the working tree.
  - 78× `generic-api-key` in `docs/redesign/screenshots/report.json`: the anon key in Supabase realtime URLs.
  - 4× test fixtures: `tests/api/auth.test.js`, `tests/e2e/auth_flow.py`.
  - 1× `jwt` in `src/lib/supabase.js:4`: decoded claim `role=anon`, project ref `fleiexbcgxrfsfyjrdbn`.
  - 2× scanner output.
- **Verdict:** no real secret in the history or the working tree.
- **Limitations:** the default rule set only. Secrets in deleted branches or forks were not reachable.

## Trivy

- **Version:** dev build, vulnerability DB v2, downloaded successfully.
- **Command:** `trivy fs --scanners vuln,secret,misconfig --skip-dirs node_modules --skip-dirs .claude .`
- **Result**
  - **Vulnerabilities (production dependencies):** 1 — CVE-2026-103923 in `katex` 0.17.0 (LOW), fixed in 0.18.2.
  - **Secrets:** 3 — the same anon JWT.
  - **Misconfigurations:** 0, but there were no IaC or Docker files to check.
- **Limitations:** Trivy suppresses dev dependencies by default. `xlsx` (installed from a CDN tarball) has no registry identity.

## npm audit

- **Version:** npm 10.9.9.
- **Commands:** `npm audit --json` and `npm audit --omit=dev --json`. The registry advisory endpoint was reachable.
- **Result (all dependencies):** 5 = 1 low + 4 moderate.
  - `glob` (GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g)
  - `minimatch` (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4)
  - `workbox-build`
  - `vite-plugin-pwa`
  - These four are build-time only, through the PWA plugin.
- **Result (production only):** 1 low — `katex` GHSA-238p-pmpm-9mq7.

## OSV-Scanner

- **Version:** 2.8.0.
- **Command:** `osv-scanner scan source -L package-lock.json --format json`.
- **Result:** **failed — not a pass.** 682 packages were extracted, but `api.osv.dev` is blocked by the network policy (HTTP 403 from the proxy), and the tool exited with code 127. The empty `results` array in `raw/osv.json` does **not** mean "no vulnerabilities".

## Supply-chain risk auditor

- **Plugin:** `supply-chain-risk-auditor` 2.0.4 (`collect.py` + `render.py`).
- **Coverage:** 32 direct dependencies.
  - **Known advisories:** assessed for 0 of 32 (OSV unreachable).
  - **Archived/maintenance:** 0 of 32 (GitHub API unreachable).
  - **Weekly downloads:** `api.npmjs.org` blocked.
- **Flags**
  - Single-publisher concentration: `html2canvas`, `jspdf` (production); `@types/react`, `@types/react-dom` (dev).
  - No install-time scripts in 31 of 32 dependencies.
  - 10 dependencies lack publish provenance (`@google/generative-ai`, `cors`, `dotenv`, `helmet`, `html2canvas`, `jspdf`, `katex`, `react-markdown`, `@types/*`).
- **Notes**
  - `xlsx` comes from `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, outside every advisory feed used here. Its integrity rests on the lockfile hash.
  - `concurrently` and `dotenv` are declared as runtime dependencies although only scripts or the server need them.
- **Report:** `raw/scra-report.md` (gitignored).

## Existing test suite

- `npm test`: **273 tests, 53 suites, 273 pass, 0 fail**.
- The DB suite ran against a throwaway local Postgres 16.
- No CI runs it.

## Audit reproduction tests (not committed)

- `audit-poc.test.mjs` (scratchpad, real Postgres): 13 tests, all pass. Covers SEC-01 and its variants (including SEC-01b, keys before a mock opens), SEC-04, SEC-06 (local), SEC-08, and the retake and bookmark checks, with negative cases.
- `api-poc.test.mjs` (scratchpad, offline Express harness, AI stubbed): 9 tests, all pass. Covers SEC-02, SEC-03, SEC-07 and SEC-09, with negative cases.
- `db-poc2.test.mjs` (11), `api-poc-prod.test.mjs` (7), `api-poc-misconfig.test.mjs` (3) and `unit-poc.test.mjs` (4) cover every remaining finding with exploit attempts and negative cases. That makes **47 tests in total, all passing**.
- Verdicts are in [15](15-FP-CHECK-VERIFICATION.md).

## Score

**Dependencies: 7/10.**
- There is no high or critical advisory in the production dependency set.
- The dependency tree is small and well-known, and there are no install scripts.
- Points are lost for: OSV/transitive coverage could not be established here; a CDN-sourced `xlsx`; a pinned KaTeX advisory; no automated dependency checking in CI.
