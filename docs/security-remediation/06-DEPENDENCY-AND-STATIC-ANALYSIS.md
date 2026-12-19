# 06 — Dependency and static analysis

Raw output: `docs/security-audit/raw/remediation/` (gitignored, as required by the rules of
engagement). Secret scanners ran with `--redact`; no secret value appears in this report.

| Tool | Status | Result | Compared with the audit |
|---|---|---|---|
| Semgrep 1.190.0 (local copies of `semgrep/semgrep-rules` js/ts/secrets/json/html and `trailofbits/semgrep-rules` js, 450 rules) | **Ran** | 327 findings on app code, 0 errors; 0 on `tests/` | One new match (`unsafe-formatstring`, a log line with constant values) — removed in `54a162d`; app code then equals the audit baseline (all previously triaged: style rules and the dismissed leads in audit doc 04) |
| Semgrep Registry (`p/…` rulesets) | **Unavailable** | `semgrep.dev` blocked by the sandbox network policy | Same as the audit; local rules used instead |
| Gitleaks (git history, `--redact`) | **Ran** | 83 matches | Identical to the audit (all triaged false positives: publishable key, screenshot JSON, test fixtures). No new secret in the remediation commits |
| Gitleaks (working tree, `--redact`) | **Ran** | 86 matches | One new: `jwt` in `dist/assets/index-*.js` = the publishable anon key compiled into the gitignored build output (same key as the known `src/lib/supabase.js:4` false positive) |
| Trivy 0.77 (`fs`: vuln, secret, misconfig) | **Ran** | 1 vuln (katex, LOW), 3 secrets (known publishable key), 0 misconfig | katex fixed afterwards (lockfile scanned before the upgrade commit); see npm audit |
| npm audit `--omit=dev` | **Ran** | **0 vulnerabilities** (was 1 low: katex) | Fixed by katex 0.18.11 |
| npm audit (all) | **Ran** | 4 moderate in the build chain (`vite-plugin-pwa` → `workbox-build` → `glob`/`minimatch`), 0 in production deps | Unchanged; build-time only; the offered fix is a semver-major downgrade of `vite-plugin-pwa` → deferred |
| OSV-Scanner 2.8.0 | **Failed / unavailable** | Lockfile parsed (682 packages); lookups blocked (`api.osv.dev` not allowed) | Same as the audit; Trivy and npm audit cover the same advisories |
| CodeQL | **Unavailable** | Not installed (download host blocked) | Same as the audit |
| oxlint | **Ran** | 0 errors, 42 warnings | 44 before |
| Post-fix security review | **Ran** | variant-analysis, differential-review, fp-check, post-patch-validation skills (doc 08) | — |

No scanner warning was suppressed and no rule was disabled.
