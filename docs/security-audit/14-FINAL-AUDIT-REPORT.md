# 14 — Final audit report

## 1. Engagement

- **Target:** the 189prep.uz repository at commit `352fcec`, branch `claude/epic-wright-66e1d9`, including its git history (50 commits), Supabase migrations, configuration and documentation.
- **Authorization:** the owner's audit brief. Production access was passive and read-only. The rules are in [RULES-OF-ENGAGEMENT](RULES-OF-ENGAGEMENT.md).
- **Changes made:** only files under `docs/security-audit/`. No application code, schema, configuration, deployment, Vercel setting or production data was changed. No migration was applied. No real user's records were read.
- **Reproduction:** a throwaway local Postgres 16 with every migration applied, synthetic UUIDs, and the project's own `tests/db/pg.js` harness. The reproduction scripts stay in the session scratchpad and are not committed.

## 2. Documents

| # | Document |
|---|---|
| 01 | [Executive summary](01-EXECUTIVE-SUMMARY.md) |
| 02 | [System architecture](02-SYSTEM-ARCHITECTURE.md), with Mermaid diagram and trust boundaries |
| 03 | [Threat model](03-THREAT-MODEL.md) (STRIDE, 25 threats) |
| 04 | [Security findings](04-SECURITY-FINDINGS.md) (register, evidence, CVSS 4.0, false positives) |
| 05 | [API security review](05-API-SECURITY-REVIEW.md) (endpoint inventory, OWASP API Top 10) |
| 06 | [Database and Supabase review](06-DATABASE-SECURITY-REVIEW.md) |
| 07 | [Authentication and authorization](07-AUTHENTICATION-AUTHORIZATION-REVIEW.md) (matrix, ASVS) |
| 08 | [Business logic](08-BUSINESS-LOGIC-SECURITY.md) (subscriptions, exam lifecycle, data protection) |
| 09 | [Infrastructure](09-INFRASTRUCTURE-SECURITY.md) |
| 10 | [Architecture assessment](10-ARCHITECTURE-ASSESSMENT.md) |
| 11 | [Static analysis results](11-STATIC-ANALYSIS-RESULTS.md) |
| 12 | [Skill utilization](12-SKILL-UTILIZATION-REPORT.md) |
| 13 | [Roadmap](13-SECURITY-ROADMAP.md) |
| 15 | [fp-check verification](15-FP-CHECK-VERIFICATION.md) (gates, devil's advocate, PoCs, verdicts) |
| — | [Toolkit inventory](TOOLKIT-INVENTORY.md), [Rules of engagement](RULES-OF-ENGAGEMENT.md) |

## 3. Results

### Findings by severity

All findings were verified with fp-check ([15](15-FP-CHECK-VERIFICATION.md)):
- two fp-check agents (data flow, exploitability) for SEC-01;
- standard verification for the rest;
- executable and negative PoCs for every true positive.

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | — |
| High | 1 true positive | SEC-01 (including variant SEC-01b: keys before a mock opens) |
| Medium | 3 true positives | SEC-02, SEC-03, SEC-04 |
| Low | 1 true positive | SEC-07 |
| Hardening (rejected as vulnerabilities by fp-check gates) | 16 | SEC-05, 06, 08–21 |
| Needs information (also a false positive as a vulnerability) | 1 | SEC-22 |

### OWASP Top 10 (2021) mapping

| Category | Findings |
|---|---|
| A01 Broken access control | SEC-01, SEC-02, SEC-03, SEC-07, SEC-08 |
| A02 Cryptographic failures | none (Telegram HMAC correct); SEC-19 is design |
| A03 Injection | none found (parameterised Supabase client and SQL functions; KaTeX `trust:false`; CSV formula neutralisation) |
| A04 Insecure design | SEC-01, SEC-03, SEC-19, W1/W2 |
| A05 Security misconfiguration | SEC-05, SEC-06, SEC-11, SEC-14, SEC-15, SEC-21 |
| A06 Vulnerable components | SEC-12 |
| A07 Identification and authentication failures | SEC-04, SEC-05 |
| A08 Software and data integrity | no CI; `xlsx` from a CDN (11) |
| A09 Logging and monitoring failures | SEC-09, SEC-17, SEC-20 |
| A10 SSRF | none |

### Scores and reasoning

| Area | Score | Reasoning |
|---|---|---|
| Authentication | 6 | Correct token verification and Telegram HMAC; leaked-password protection off; Telegram squatting and replay; derived passwords |
| Authorization | 5 | Strong RLS and RPC core; function-level gaps (SEC-02, SEC-07); business-logic key disclosure; duplicated rule planes |
| API | 5 | Good ownership checks; weak resource-consumption controls; unvalidated inputs; RPC path bypasses Express caps |
| Database | 6 | Forced RLS, no user writes to results, atomic RPCs; broad default grants; incomplete revokes; oracle logic |
| Supabase | 5 | Correct use of platform features; security settings live in the dashboard and are not recorded; hosted ACL drift; ambiguous project |
| Subscription | 6 | Entitlement checks tested; idempotent ledger; no gateway surface; free-grading bypass; unaudited toggle |
| Exam integrity | 3 | Excellent submit pipeline, undermined by a trivial key oracle during live exams and unlimited retakes after key review |
| Data protection | 6 | Good isolation; no secrets in git; no retention policy; unsanitised names in the live trigger; raw-text logging |
| Infrastructure | 5 | Good headers; no CI; fail-open fallbacks; serverless state |
| Dependencies | 7 | Only one low advisory in production; OSV coverage unavailable; CDN-sourced `xlsx` |
| Architecture | 5 | Right DB-centric idea; monolithic service-role API duplicates policy |
| Maintainability | 5 | Well commented; very large files |
| Reliability | 5 | Atomic and idempotent core; fail-open configuration; weak observability |
| Security-testing maturity | 6 | 273 tests including real-Postgres RLS tests and regression tests for past audit items; no CI; the stub misses hosted ACLs; the in-progress exam state is not tested |

**Overall security: 5.5 / 10. Overall architecture: 5 / 10. Overall technical maturity: 5.5 / 10.**

## 4. Most serious architectural weaknesses

1. **Two authorization planes.** A 1564-line Express service runs most logic with the service role and re-implements rules that PostgREST/RLS enforces separately. The rules drift (SEC-02, SEC-07), and Express-only caps are bypassable through RPCs.
2. **Invariants that live only in comments.** "Keys sealed during an exam" is never checked (SEC-01).
3. **Security state outside the code.** Supabase Auth settings, Vercel environment and production project identity are not recorded, and several controls fail open when a variable is missing.
4. **Stateful controls on stateless hosting.** Rate limits, the IP blacklist and the cache are in memory.
5. **No CI.** The good test suite does not gate deploys.

## 5. What was examined

- **Express API:** all of `server.js` and `api/index.js`, `lib/*`, `shared/*`.
- **Database:**
  - every Supabase migration 001–007, read in full and replayed locally;
  - the legacy `temp_schema.sql`;
  - the edge function source.
- **Configuration and docs:** `vercel.json`, `index.html`, `package.json` / `package-lock.json`; project docs under `docs/redesign/`, including the production backup and rollback records.
- **Frontend:** the Supabase client, admin views (users, reports/CSV, questions manager), `ProfileView`, `MathText`, route guards, and the exam and practice layouts (for API usage).
- **Git history:** all 50 commits, scanned for secrets. Security commits reviewed: `9b96526`, `5b332af`, `e7a4d83`, `f4f8440`, `4fa8c45`.
- **Read-only Supabase metadata** for project `huypttxfusayjkacsuod`: projects, migrations, tables and row counts, edge functions, security advisors.
- **Scanners:** Semgrep, Gitleaks (history and working tree), Trivy, npm audit, OSV-Scanner (failed), supply-chain-risk-auditor.
- **Tests:** the existing suite (273 pass) and 47 local reproduction tests in 6 files (DB, Express and library; exploit and negative cases for every finding).

## 6. What was not examined

- The live site's HTTP responses and headers. A passive `curl -I` needs explicit approval under the rules of engagement, and no active testing of production was done.
- Vercel project settings, environment variables, firewall, deployment protection and logs.
- Supabase dashboard settings: confirm-e-mail, CAPTCHA, redirect allowlist, storage limits. Also live function ACLs and policies (no `execute_sql`).
- The Supabase project `fleiexbcgxrfsfyjrdbn`, which may be the real production project; it is not accessible through the connector.
- End-to-end HTTP calls to Gemini or Groq (third-party APIs; cost).
- Client-side code beyond the security-relevant views; no full DOM-XSS sweep of every component; no browser-based testing.
- CodeQL (not available). Semgrep registry and Pro rules (registry blocked). OSV, GitHub-API and npm-API supply-chain data (blocked).
- Mobile/PWA service-worker behaviour; build pipeline integrity on Vercel.

## 7. Uncertainties

- **Which Supabase project serves https://189prep.uz** (SEC-22). Every "production" statement in this report describes `huypttxfusayjkacsuod`, which has 0 tests and 0 questions and may be staging.
- Whether `REDIS_URL`, `TURNSTILE_SECRET_KEY` and `NODE_ENV=production` are set on Vercel. This affects SEC-10, SEC-15 and SEC-21.
- Whether Supabase "Confirm email" and CAPTCHA are on. This affects SEC-04 variants and registration abuse.
- Whether scores are, or will be, used competitively (rankings, certificates, prizes). This would raise SEC-01 toward Critical.
- Transitive dependency advisories (OSV unreachable). `npm audit` covered the tree, but only through one advisory source.
