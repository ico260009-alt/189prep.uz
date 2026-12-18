# 12 — Skill and tool utilization report

This report states plainly what each required plugin actually contributed.

"Loaded" means its `SKILL.md` was read in this session. "Invoked" means its agent or script was actually run, or its documented method was followed step by step. Where a workflow could not run, the reason is given.

**Session constraint**
- The `Workflow` tool is not available in this session, so plugin *workflow commands* could not run as pipelines. Their methods were followed by hand, and their dispatchable agents were used where available.
- `claude-security` scan sub-agents are marked "not for direct invocation" and were not used.

| Plugin / skill | Loaded | Invoked | What it examined | Contribution | Limits / reason not used |
|---|---|---|---|---|---|
| audit-context-building | yes | **yes** — 2 `function-analyzer` agents | (1) the practice-answer chain: `check_practice_answer`, `create_practice_session`, `was_served_question`, `/api/start-practice`, `/api/check-answer`; (2) auth and identity: Telegram, register, `authMiddleware`, `handle_new_user` 001/007 | Invariants and unenforced assumptions. Led directly to SEC-01 (A2/A3 assumptions) and SEC-04 (leading-zero normalisation). Also found SEC-13 and SEC-18 | `/audit-context` workflow not runnable (no Workflow tool) |
| static-analysis (semgrep) | yes | **yes** (method followed; `run-scans.sh` pipeline replaced by one direct `semgrep scan`) | 107 files, 450 local rules | 326 results triaged; no true positive (see 11) | Registry blocked, so no `p/*` packs or Pro rules; plan approval step skipped because the brief pre-authorised scanning |
| static-analysis (codeql) | yes | no | — | — | CodeQL not installed and not installable through allowed channels |
| static-analysis (sarif-parsing) | yes | partly | `raw/semgrep.sarif`/`.json` | Aggregation by rule and file | — |
| variant-analysis | yes | **yes** (method by hand) | Variants of SEC-01: free tests, random practice, bookmark path, retakes after review. Variants of SEC-02: `/parse-pdf`, edge function. Suspension checks across all routes | Confirmed 2 variants, dismissed the bookmark variant as a false positive (reproduced), found SEC-07 | Workflow `/variants` not runnable |
| insecure-defaults | yes | **yes** (method by hand) | Fallback secrets and fail-open switches in `server.js`, `lib/*`, migrations, `vercel.json` | SEC-10, SEC-14, SEC-15, SEC-21; Turnstile and Telegram missing-secret paths checked (Telegram fails closed; Turnstile is skipped when unset) | `/insecure-defaults:audit` workflow not runnable |
| fp-check | yes | **yes**: full process, recorded in [15](15-FP-CHECK-VERIFICATION.md). SEC-01 took the deep route with the `data-flow-analyzer` and `exploitability-verifier` agents; the rest took the standard route | All 22 findings: Step 0, Phases 1–5 per finding, 13-item devil's advocate, six-gate matrix, verdicts | 5 TRUE POSITIVES; 17 rejected as vulnerabilities (16 kept as hardening, SEC-22 needs information). The agents corrected SEC-01's root cause (it predates 003) and its remediation (`can_access_test` also admits), and found variant SEC-01b (keys before a mock opens), which was then reproduced. 47 executable PoCs or attempts, with a negative case for every finding. The round also corrected SEC-18 (the `p_limit` claim was wrong) and confirmed the SEC-13 race | `poc-builder` agent not dispatched; the auditor wrote the PoCs on the project's own harnesses. **Correction:** the first version of this report said "gates applied by hand" without recording them. That claim was incomplete and has been replaced by document 15 |
| supply-chain-risk-auditor | yes | **yes** (`collect.py`, `render.py`) | 32 direct dependencies, 650 transitive | Publisher-concentration and provenance flags; the coverage gap was stated honestly | OSV, GitHub API and npm downloads API were blocked, so advisory and maintenance criteria were not assessed |
| sharp-edges | yes | **yes** — 1 `sharp-edges-analyzer` agent | Supabase clients, DB grants, Express configuration, serverless state | 18 footguns. Confirmed SEC-02 (no role check), SEC-07, SEC-10, SEC-11, SEC-14, SEC-15, SEC-19, SEC-21. Corrected the auditor on `/parse-pdf` reachability and limiter ordering | — |
| differential-review | yes | **yes** (method by hand on git history) | Security commits `9b96526` (003), `5b332af` (server grading), `e7a4d83` / `f4f8440` (auth), `4fa8c45` (presence) | Root cause of SEC-01 traced to `9b96526`. Confirmed later commits fixed what they claimed | `adversarial-modeler` agent not dispatched; the threat model covers its attacker modelling |
| cvss-scoring | yes | **yes** | All Low-or-higher findings | CVSS v4.0 vectors, computed with the `cvss` library's v4 calculator. Severity adjustments are explained per finding | — |
| patching-bugs | yes | reference only (as the brief instructs) | — | Shaped the remediation directions (invariant-level fixes, regression tests) in 04 and 13 | No patches made (brief §15) |
| post-patch-validation | yes | reference only | Existing fixes' regression coverage: 003 (`security.test.js`), 004 (`submission.test.js`), 005, 006, 007 | Existing fixes have good regression tests. Gaps: no test for the in-progress state of `was_served_question`, no leading-zero Telegram test, the stub lacks hosted ACLs | `validate-patch` workflow not runnable; no new patch to validate |
| claude-security | yes | partly | Threat model (by hand, following the method); attack surface (endpoint inventory in 05) | Threat model 03, endpoint/attack-surface inventory, challenge of findings through reproduction | `threat-model` is user-invocable only (`disable-model-invocation`); the scan/triage workflows need the Workflow tool; scan agents are internal |

## CLI tools

| Tool | Version | Ran | Outcome |
|---|---|---|---|
| Semgrep | 1.190.0 | yes | 326 results, 0 true positives |
| Gitleaks | 8.30.1 | yes (history + directory, `--redact`) | No real secret |
| Trivy | dev, DB v2 | yes | 1 low vulnerability (katex) |
| npm audit | npm 10.9.9 | yes | 1 low (production), 4 moderate (dev) |
| OSV-Scanner | 2.8.0 | **failed** | `api.osv.dev` blocked; not a pass |
| psql / Postgres 16 | 16 | yes | Throwaway DB for reproduction |
| `cvss` (Python) | latest from PyPI | yes | CVSS v4 base scores |

## Supabase MCP (read-only)

- **Used:** `list_projects`, `list_migrations`, `list_tables`, `list_edge_functions`, `get_advisors(security)`.
- **Not used:**
  - `execute_sql`: an `ask` rule; the user-data restriction applies.
  - Every write or migration tool.
- **Vercel MCP:** not used, because settings and environment variables are off-limits.
