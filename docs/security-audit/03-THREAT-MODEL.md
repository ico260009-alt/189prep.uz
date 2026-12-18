# 03 — Threat model (STRIDE)

**Method:** STRIDE per trust boundary from [02-SYSTEM-ARCHITECTURE](02-SYSTEM-ARCHITECTURE.md). Each threat records target asset, entry point, trust boundary, preconditions, impact, existing controls, control weaknesses and conclusion.

**Limitation:** the `claude-security:threat-model` command is user-invocable only (`disable-model-invocation: true`), so this model was built by hand following that method. See [12-SKILL-UTILIZATION-REPORT](12-SKILL-UTILIZATION-REPORT.md).

## Assets (ranked)

1. **A1 — integrity of exam results and answer keys** (the product)
2. **A2 — premium entitlement** (revenue)
3. **A3 — user accounts and sessions**
4. **A4 — personal data:** e-mail, name, Telegram id/username, phone, login IPs, results
5. **A5 — admin capability:** content, roles, subscriptions, blacklist
6. **A6 — server secrets:** service key, AI keys, bot token
7. **A7 — AI budget and availability**

## Adversaries

- **ADV-1:** anonymous internet user.
- **ADV-2:** registered free student, the most likely adversary. The motive is a better score or free premium.
- **ADV-3:** paying student.
- **ADV-4:** suspended user.
- **ADV-5:** malicious or compromised admin.
- **ADV-6:** someone with access to the hosting or CI environment.
- **ADV-7:** a compromised dependency.

## Threats

| # | STRIDE | Target | Entry point | TB | Preconditions | Impact | Existing controls | Weaknesses | Conclusion |
|---|---|---|---|---|---|---|---|---|---|
| T1 | Information disclosure | A1 answer keys during an exam | `create_practice_session` + `check_practice_answer` (RPC or `/api/check-answer`) | TB1→TB3 | ADV-2/3 can start the exam | Full key while the exam is live | Premium/hidden gates; ownership checks | `was_served_question` counts in-progress exams; the key is returned on the first wrong attempt | **Realised: SEC-01 (High)** |
| T2 | Tampering | A1 scores | `/api/submit-exam`, `finalize_exam_submission` | TB1→TB2→TB3 | Own session | Forged score | Server-side grading; service-role-only RPC; atomic finalize; grace window | Retakes allowed after viewing the keys | Controlled; retake caveat noted in SEC-01 |
| T3 | Tampering | A1 attempts/sessions | Direct PostgREST insert/update | TB1→TB3 | Authenticated | Forged history | No user INSERT/UPDATE policy on sessions or attempts (`001:390-407`); tested (`security.test.js:249`) | — | Controlled |
| T4 | Elevation of privilege | A2 premium | `create_exam_session`, practice RPCs, `/api/*` paid routes | TB1→TB3 | Free account | Premium content | SQL `can_access_test`, `has_active_subscription`; `requirePaidSubscription` | — | Controlled (verified by existing tests and reproduction) |
| T5 | Elevation of privilege | A2 premium features | `/api/grade-essay` via practice sessions | TB1→TB2 | Free account | Unlimited AI essay grading | One free grading per session | Unlimited sessions | **Realised: SEC-03 (Medium)** |
| T6 | Elevation of privilege | A5 admin | `profiles` update (`role`, `subscription_*`) | TB1→TB3 | Authenticated | Self-promotion | No user UPDATE policy; `update_my_profile` field whitelist; insert restricted to a plain free profile (003); tested | — | Controlled |
| T7 | Elevation of privilege | A5 admin AI tools | `/api/detect-boxes`, `/api/parse-cropped` | TB1→TB2 | Authenticated | Use of admin-only AI tooling; cost | `aiLimiter` | No role check in Express | **Realised: SEC-02 (Medium)** |
| T8 | Spoofing | A3 Telegram identity | `/api/auth/telegram` | TB1→TB2 | Forged payload | Account takeover | HMAC-SHA256 with bot-token key; `timingSafeEqual`; 24 h freshness | Replay within 24 h; no nonce | Controlled; INFO (SEC-19) |
| T9 | Denial of service / spoofing | A3 Telegram identity | Direct Supabase signup with `telegram_id` metadata | TB1→TB3 | Victim's numeric id; victim not yet registered | Victim cannot sign in with Telegram | 007 restricts the e-mail format (not applied) | Pre-007 trigger trusts metadata; 007 leading-zero bypass | **Realised: SEC-04 (Medium)** |
| T10 | Spoofing | A3 password accounts | Supabase password grant | TB1→TB3 | Leaked password list | Credential stuffing | Supabase Auth rate limits; password rules | Leaked-password protection off; Express limits not on this path | SEC-05 (hardening) |
| T11 | Spoofing | A3 any Telegram account | Password grant with `HMAC(service key, id)` | TB2 | ADV-6 holds the service key | Sign in as anyone | Secret stays server-side | Key reuse; rotation breaks every Telegram login | INFO (SEC-19); ADV-6 already holds the service key, so full DB access is assumed anyway |
| T12 | Repudiation | A5 admin actions | Direct table writes | TB1→TB3 | ADV-5 | Untraceable changes to roles, subscriptions, questions | Audit trigger on `mock_tests`; renewal ledger for `admin_renew_subscription` | `profiles`, `questions` and direct subscription toggles not audited | SEC-20 (INFO) |
| T13 | Repudiation / tampering | login history | `/api/auth/log` | TB1→TB2 | Authenticated | Fake "success" rows; flooding | Auth required | No limiter | SEC-09 (hardening) |
| T14 | Information disclosure | A4 other users' data | PostgREST selects | TB1→TB3 | Authenticated | PII leak | RLS select-own on profiles, sessions, attempts; tested (`security.test.js:243`) | Default `GRANT ALL` for future tables | Controlled; SEC-14 latent |
| T15 | Information disclosure | A4 presence | Realtime | TB1→TB3 | Any visitor | User ids of who is online | Fixed in `4fa8c45` / 005 | — | Controlled |
| T16 | Information disclosure | premium question images | Public storage bucket URL | TB1→TB3 | URL known | Premium images readable without a subscription | Unguessable file names | Bucket is public | INFO (DB review) |
| T17 | Information disclosure | A6 secrets | Repository and history | — | Repository access | Key compromise | `.env` gitignored; anon key only in the client | — | **No secret found** (Gitleaks history + dir, Trivy) |
| T18 | Information disclosure | A6 Gemini key | Logs / URL query | TB2→TB4 | Log access | Key exposure | Server-side only | Key in the query string; raw AI output logged | SEC-17 (INFO) |
| T19 | Denial of service | A7 AI budget | AI routes | TB1→TB2 | Free accounts | Cost and quota exhaustion | Per-user `aiLimiter` | Per instance; free accounts; admin routes open | SEC-02, SEC-03, SEC-10 |
| T20 | Denial of service | API | Large bodies | TB1→TB2 | None | Memory/CPU | Vercel ~4.5 MB cap; 100 kb default | 20 MB parser before auth on 3 paths | INFO (SEC-02 note) |
| T21 | Elevation of privilege | suspended user | Practice/exam routes | TB1→TB2/TB3 | ADV-4 | Keeps using the service | Checks at start-exam, essay, paid routes | Not in `authMiddleware` or the RPCs | SEC-07 (Low) |
| T22 | Tampering (XSS) | A3 sessions | Question/notification text rendered by `MathText` | TB1 | Admin-authored or user-influenced text | Token theft from localStorage | `escapeHtml`, KaTeX `trust:false` | CSP allows `'unsafe-inline'` scripts | SEC-11 (hardening); no sink found |
| T23 | Tampering | supply chain | npm and `cdn.sheetjs.com` (xlsx) | build | ADV-7 | Code execution in the bundle | Lockfile; KaTeX is the only production advisory | xlsx from a non-registry URL (outside advisory feeds); no CI; OSV unreachable | SEC-12; see 11 |
| T24 | Elevation of privilege | A5 via CSRF/CORS | Cross-origin requests | TB1 | Victim visits a hostile page | Actions as the victim | Bearer token (not a cookie) | CORS reflects any origin outside production | Not exploitable without a token; SEC-21 |
| T25 | Information disclosure | infrastructure | `/api/health` | TB1→TB2 | None | DB error text | Only when unhealthy | Raw message | SEC-16 (INFO) |

## Abuse cases ranked by likelihood × impact

1. A student opens a practice session on the open mock's questions to get the answers (T1). This is trivial and highly motivated.
2. A free user grades essays without limit (T5).
3. Someone scripts calls to the admin AI endpoints with free accounts (T7, T19).
4. A targeted Telegram lock-out of a known user (T9).
