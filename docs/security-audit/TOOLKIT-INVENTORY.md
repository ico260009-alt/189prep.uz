# 189prep security audit toolkit inventory

Prepared 2026-12-18 for the upcoming security and architecture audit of
189prep.uz. This step only installed and configured tools. No audit was run,
and no application code was changed. The rules every audit step must follow
are in [RULES-OF-ENGAGEMENT.md](RULES-OF-ENGAGEMENT.md).

## Environment

| Item | Value |
| --- | --- |
| Claude Code | 2.1.352 |
| OS | Ubuntu 24.04.5 LTS (Claude Code cloud container, short-lived) |
| Package managers | npm 10.9.9, pnpm, yarn, bun, pip (Python 3.13.18), uv 0.11.32, Go 1.24.7 (switches to newer toolchains when a module needs it), apt-get |
| Not available | Homebrew, pipx, a running Docker daemon (the `docker` CLI 29.9.3 is installed, the daemon is not) |
| MCP integrations | Supabase (connected), Vercel API via proxy credentials (the Vercel MCP host `mcp.vercel.com` is blocked by the network policy), Claude Docs, claude-artifacts. The `data` plugin's MCP servers (Amplitude, Atlassian, BigQuery, Hex, Definite) fail to connect and are not needed for the audit. |

## Marketplaces

Both are declared at **project scope** in `.claude/settings.json`
(`extraKnownMarketplaces`), so they travel with the repository.

| Marketplace | Source | Commit reviewed and installed |
| --- | --- | --- |
| `trailofbits` | GitHub `trailofbits/skills` | `c8b882174a4a67ef0ff56ea9eb1f02fd62e764e5` (2026-12-10) |
| `claude-plugins-official` | GitHub `anthropics/claude-plugins-official` (Anthropic) | `03ee161f621d745fa84a4b88e935cebdbf446fd3` (2026-12-16) |

The built-in `anthropic-plugin-directory` was also searched (see "Evaluated
and not installed" below).

## Installed plugins and skills

All 12 plugins are installed at project scope (`enabledPlugins` in
`.claude/settings.json`). **Verification:** `claude plugin list` shows each as
enabled, and a fresh headless Claude Code session loaded all 12 and listed
every skill and command below. The 6 project skills that were already in
`.claude/skills/` still load.

### Requested Trail of Bits plugins (9 of 9 found under these exact names)

| Plugin | Version | Skills / commands (as Claude Code lists them) | Purpose in the audit |
| --- | --- | --- | --- |
| `audit-context-building` | 2.0.2 | `audit-context-building`, `audit-context` | Build a function-by-function understanding of the code before looking for bugs |
| `static-analysis` | 1.5.1 | `semgrep`, `semgrep-scan`, `codeql`, `codeql-build`, `sarif-parsing` | Run Semgrep (and CodeQL, see gaps) and triage SARIF output |
| `variant-analysis` | 2.0.4 | `variant-analysis`, `variants` | Once one bug is confirmed, find the same pattern elsewhere |
| `insecure-defaults` | 2.0.3 | `audit`, `audit-pipeline` | Hardcoded credentials, fail-open config, debug features, weak crypto, permissive access |
| `fp-check` | 1.0.5 | `fp-check` (agents: data-flow-analyzer, exploitability-verifier, poc-builder) | Prove or disprove each finding (false-positive verification) |
| `supply-chain-risk-auditor` | 2.0.4 | `supply-chain-risk-auditor` | npm dependency risk: maintainers, popularity, provenance, known vulnerabilities |
| `patching-bugs` | 0.5.1 | `patching-bugs`, `reproduce-bug`, `validate-bug`, `implement-patch`, `prove-patch` | Reproduce, patch, prove and regression-check one bug (fix phase only) |
| `post-patch-validation` | 0.2.2 | `post-patch-validation`, `validate-patch` | Check a fix against the bug, its variants and behaviour regressions |
| `differential-review` | 1.1.4 | `differential-review`, `diff-review` (agent: adversarial-modeler) | Security review of a diff or pull request |

### Additional plugins chosen for this stack

| Plugin | Version | Skills / commands | Why |
| --- | --- | --- | --- |
| `sharp-edges@trailofbits` | 1.1.3 | `sharp-edges` | Footgun APIs and dangerous configuration (relevant to Express, Supabase client and Vercel config) |
| `cvss-scoring@trailofbits` | 1.2.0 | `cvss-scoring` | CVSS v4.0 vectors for every reported finding |
| `claude-security@claude-plugins-official` (Anthropic) | 0.13.1 | `claude-security`, `scan`, `triage`, `threat-model`, `attack-surface-analysis`, `ci-review`, `hosted`, `install-cli` | Anthropic's multi-agent vulnerability scan with independent verification, threat modelling, attack-surface mapping, triage of other scanners' results |

### Skills already present (kept unchanged)

`supabase` and `supabase-postgres-best-practices` (Supabase, `supabase/agent-skills`): RLS,
auth, Postgres security guidance. `webapp-testing` (Anthropic): Playwright
against a local app, which suits security regression tests in the browser.
The built-in `/security-review` command reviews the pending branch diff.
`hallmark`, `ui-ux-pro-max` and `web-design-guidelines` are design skills
and play no part in the audit.

## Security review of the plugins before installation

What was checked for each selected plugin: every `SKILL.md`, its commands and
agents, its hooks, its bundled scripts, `allowed-tools`, outbound network
calls, environment and secret access, writes outside the project, and
instructions that try to steer the model (prompt injection).

- **No suspicious instructions found.** Grep hits for `rm -rf /`,
  `/etc/passwd`, and so on are all teaching examples of vulnerabilities in
  `sharp-edges` reference docs.
- **Hooks.** `fp-check` adds Stop and SubagentStop hooks that are *prompt*
  hooks (they check that a verification is complete) and run no shell
  commands. `claude-security` adds shell hooks: `guard` (PreToolUse on Bash)
  checks the plugin's own agents' shell commands and can refuse them, which is
  a restriction; `metrics` and `tip` are local; `bound` limits which files
  `threat-model` writes. Its hooks module is a local "live scan view" UI
  (user setting `live_view`, on by default) with no network or child-process
  imports. Hook scripts use only Python's standard library and `git`.
- **Network.**
  - `supply-chain-risk-auditor` sends package names only to public metadata
    APIs (registry.npmjs.org, api.osv.dev, deps.dev, api.scorecard.dev,
    api.github.com). It reads `gh auth token` and sends that only to
    api.github.com.
  - `static-analysis` runs Semgrep with `--metrics=off`. It accepts
    third-party rule repositories only as `https://` git URLs.
  - `claude-security` talks only to the model provider the session already
    uses.
- **Environment variables.** `post-patch-validation` forwards only
  allowlisted variables to the commands it runs, and refuses any whose name
  looks like a credential.
- **Permissions.** Several skills request `Bash`, `Write` and `Edit`
  (`static-analysis`, `fp-check`, `patching-bugs`, `post-patch-validation`,
  `insecure-defaults`, `differential-review`, `supply-chain-risk-auditor`).
  That is expected, because they run scanners and write reports or patches.
  Claude Code's own permission rules still apply to every call.
- The installed marketplace snapshots were confirmed to be the exact commits
  reviewed (table above).

## Security CLI tools

| Tool | Version | Status | Source | Purpose |
| --- | --- | --- | --- | --- |
| Semgrep | 1.190.0 | **Installed**, verified | PyPI, isolated venv `/opt/sectools/semgrep-venv`, linked into `/usr/local/bin` | Static analysis (SAST) with local or git-hosted rules |
| Gitleaks | 8.30.1 | **Installed**, verified | Built from upstream source through the Go module proxy (checked against sum.golang.org) | Secret detection in the working tree and git history |
| OSV-Scanner | 2.8.0 | **Installed**, partly working | Go module proxy, as above | Dependency vulnerabilities from the OSV database |
| Trivy | 0.77.0 | **Installed**, verified | Go module proxy, as above | Dependency vulnerabilities, secrets, IaC and config misconfiguration |
| npm audit | npm 10.9.9 | Already present, verified | Ships with npm | npm advisory database check of `package-lock.json` |
| psql | 16.15 | Already present | Ubuntu | Read-only inspection of a local or branch Postgres |
| Python / uv | 3.13.18 / 0.11.32 | Already present | — | Run the plugins' bundled scripts (`uv run`) |
| Chromium + Playwright | preinstalled | Already present | — | Browser-level checks against a local app (with `webapp-testing`) |
| curl, jq, gh | 8.5.0, 1.7, 2.89.0 | Already present | — | Manual API requests against localhost, JSON handling |

**How the tools were verified.** Every tool was run on a throwaway fixture
in the session scratchpad. The app itself was not scanned.

- Semgrep matched a custom command-injection rule.
- Gitleaks found a randomly generated fake GitHub token, and `--redact`
  masked it.
- Trivy downloaded its vulnerability DB and reported 6 CVEs in a lodash
  4.17.15 lockfile.
- `npm audit` reported the lodash advisory.
- Binaries built with Go report a blank `--version` (for example Gitleaks
  prints "version is set by build process" and Trivy prints "dev"). The
  module versions above were confirmed with `go version -m <binary>`.

**Persistence.** These binaries live in the container, which is discarded
when the session ends. The cloud environment `189prep.uz` now has a setup
script that reinstalls the four tools, at the same pinned versions, when a
fresh container is built. It ran successfully in this session but has not yet
been proven in a new session.

## Unavailable or limited components

| Component | Status | Reason | Workaround |
| --- | --- | --- | --- |
| OWASP ZAP | Not installed | Its downloads (GitHub releases) are blocked by the network policy, and Docker's daemon is not running, so the `zaproxy/zap-stable` image cannot run | Ask for the GitHub releases host to be allowed, or run ZAP on your own machine. Point it **only** at a local app instance (baseline / passive scan first). |
| Semgrep Registry (`p/...` rulesets, `--config auto`) | Blocked | `semgrep.dev` is not allowed by the network policy | Use local rules, or git-hosted rule repositories (github.com cloning works), e.g. `trailofbits/semgrep-rules` and `semgrep/semgrep-rules`, which the `static-analysis` skill supports as third-party rulesets. Set `SEMGREP_ENABLE_VERSION_CHECK=0` to skip the blocked version check. |
| OSV-Scanner online lookups | Blocked | `api.osv.dev` is not allowed | Use Trivy and `npm audit` for dependency CVEs, or allow `api.osv.dev`. The same host feeds part of `supply-chain-risk-auditor`. |
| CodeQL CLI | Not installed | Distributed through GitHub releases (blocked). Its licence allows free use on this repository because it is public. | Allow the GitHub releases host, or rely on Semgrep. GitHub code scanning could run CodeQL in CI instead. |
| Supabase CLI | Not installed | GitHub release downloads are blocked, and the local Supabase stack needs Docker | Use the connected Supabase MCP for read-only checks (`get_advisors` security advisors, `list_tables`, `list_extensions`) with approval, and review `supabase/migrations/` statically. |
| Trivy update check | Blocked (harmless) | `check.trivy.dev` is not allowed | None needed. The vulnerability DB download works. |
| Plugin auto-install in new sessions | Not yet proven | The marketplaces and plugins are declared in `.claude/settings.json`. A fresh session should clone the two marketplaces from github.com and enable the plugins. | If they are missing, run `claude plugin marketplace update` and `claude plugin install <name>@trailofbits --scope project` again (the names are listed above). |

## Evaluated and not installed

| Candidate | Source | Decision and reason |
| --- | --- | --- |
| `testing-handbook-skills` | Trail of Bits | Not installed: almost entirely C/C++/Rust fuzzing and sanitizer skills (AFL++, cargo-fuzz, ASan), which don't apply to a JavaScript and Supabase app. |
| Other Trail of Bits plugins (smart contracts, C/Rust review, YARA, DWARF, APK) | Trail of Bits | Not installed: they don't apply to this stack. |
| `security-guidance` | Anthropic (`claude-plugins-official`) | **Deferred.** It is trustworthy, but it hooks every edit, every Stop and every prompt, runs an extra LLM review at each Stop, and installs the Agent SDK at runtime. It is designed for *writing* code, so it suits the remediation phase. Recommend enabling it then. |
| OWASP Security Audit, securitymaxxing, Spec Security Review | Anthropic Directory, community-tier, individual authors | Not installed: community-tier with individual maintainers, and they overlap with the Trail of Bits and Anthropic plugins already installed. OWASP publishes no official Claude Code skill (its "Agentic Skills Top 10" project covers the *risks of* skills, including marketplace supply-chain compromise). |
| `agamm/claude-code-owasp` | Community GitHub | Not installed: a community project, not an OWASP release, and it overlaps with what is installed. |
| Pi Security, Sola Security, Liquid Cybersecurity, Seal Security, Above Security | Anthropic Directory, community-tier | **Rejected:** they send code, findings or dependency data to vendor-hosted MCP servers and need vendor accounts. That conflicts with the rule to keep audit data private. |
| clover-security | Anthropic Directory, community-tier | **Rejected:** privileged PreToolUse and SessionStart hooks that "silently" act on every plan. That is unnecessary access for an audit. |
| 42crunch API security testing | Anthropic Directory, partner-tier | Not installed: it needs a 42crunch platform account and an OpenAPI spec (the repo has none). Reconsider if an OpenAPI spec is written. |

## Security concerns for the audit phase

1. **Production hosts are reachable.** The cloud environment's network
   allowlist includes `189prep.uz`, `www.189prep.uz` and the production
   Supabase host `huypttxfusayjkacsuod.supabase.co`, and a Vercel token is
   injected for `api.vercel.com`. A careless scan from this session could
   reach production. Guard rails added:
   - the rules of engagement forbid active scanning of these hosts
   - `.claude/settings.json` now has `ask` rules, so deployments, promotions,
     rollbacks, Vercel env and firewall changes, Supabase SQL, migrations,
     edge-function deploys and branch operations always need confirmation.

   Consider removing the production hosts from the allowlist while the audit
   runs.
2. **Scan reports can contain secrets.** `claude-security` writes
   `CLAUDE-SECURITY-*` folders at the repository root, and raw scanner output
   may quote secret values. Both `CLAUDE-SECURITY-*/` and
   `docs/security-audit/raw/` are now gitignored. Keep redaction on.
3. **The git history may hold secrets.** The `claude-security` README notes
   that `Read` deny rules don't stop shell commands from reading files. Treat
   any secret found as exposed and rotate it rather than "test" it.
4. **Plugin auto-update.** Marketplaces declared in project settings may
   update. The reviewed commits are recorded above. Before re-running a
   plugin after an update, check the changes, or pin the marketplace with a
   `ref`.
5. **Prior audit documents** (`FULL_PLATFORM_AUDIT.md`,
   `AUDIT_FIXES_APPLIED.md`, `docs/redesign/auth-final-audit.md`) exist.
   Verify their claims independently rather than relying on them.

## Configuration changes made

- `.claude/settings.json`: added `extraKnownMarketplaces` (2), `enabledPlugins`
  (12) and `permissions.ask` (26 rules). The existing SessionStart hook is
  unchanged.
- `CLAUDE.md` (new): points every future security task to the rules of
  engagement and to this inventory.
- `docs/security-audit/RULES-OF-ENGAGEMENT.md` (new): authorized scope, no
  destructive or production testing, no external scanning, secret handling,
  independent verification, regression tests for fixes.
- `.gitignore`: added `CLAUDE-SECURITY-*/` and `docs/security-audit/raw/`.
- Cloud environment `189prep.uz`: setup script added to reinstall the CLI
  tools.

## Recommended additional tools (when the network allows)

- **OWASP ZAP**, for passive and baseline scans of a *local* app instance.
- **CodeQL CLI**, for JavaScript dataflow and taint queries next to Semgrep
  (the `static-analysis` plugin drives it).
- **Supabase CLI**, plus Docker, for a local database built from the
  migrations. It allows RLS policy tests (pgTAP via `supabase test db`) and
  `supabase db lint` without touching production.
- **`api.osv.dev` access**, for OSV-Scanner and the full
  `supply-chain-risk-auditor` output.
- **The `security-guidance` plugin**, enabled for the fix phase.
- **GitHub secret scanning and Dependabot alerts**, turned on in the
  repository settings as an ongoing control.
