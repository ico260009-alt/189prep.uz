# 09 — Infrastructure security

**Scope:** what the repository configures (`vercel.json`, `server.js` start-up, `api/index.js`, `vite.config.js`, Supabase migrations), plus read-only Supabase metadata.

**Out of scope or not observed**
- Vercel project settings, environment variables, firewall, deployment protection and domains. They were not read: changing or reading settings is restricted by the brief and the rules of engagement.
- Live HTTP headers of https://189prep.uz. A passive `curl -I` needs explicit approval under `RULES-OF-ENGAGEMENT.md` and was not done.

## Hosting (Vercel)

| Item | Observation | Assessment |
|---|---|---|
| Routing | `/api/(.*)` goes to one Express function; everything else goes to `index.html` (`vercel.json:8-17`) | Simple; `/parse-pdf` is unreachable (dead code) |
| Function limits | `maxDuration` 60 s; Vercel body cap of about 4.5 MB | Limits the 20 MB parser exposure |
| Statelessness | In-memory rate limits, IP blacklist and cache per instance | SEC-10 |
| Proxy trust | `trust proxy 1` (`server.js:52`) | Correct for Vercel; spoofable when run without a proxy; wrong if a CDN is added in front |
| Static headers | CSP, X-Frame-Options DENY, nosniff, Referrer-Policy, HSTS (2 y, preload), Permissions-Policy | Good baseline. CSP has `'unsafe-inline'` scripts (SEC-11); `frame-ancestors 'self'` conflicts with XFO DENY |
| API headers | helmet (its own CSP, mostly irrelevant for JSON) | Two CSPs to keep in sync |
| Run-mode switches | `NODE_ENV !== 'production'` opens CORS and starts `listen` (`server.js:100, 1557-1562`) | SEC-21: depends on Vercel setting `NODE_ENV=production` |
| Fail-open configuration | `supabaseAdmin` fallback (SEC-15); Redis is optional (SEC-10); Turnstile is skipped if its secret is missing (`server.js:417-424`) | Should fail closed in production |
| Error handling | Global handler returns a generic message (`server.js:1544-1555`); `uncaughtException` is logged and swallowed | Mostly OK |
| Observability | `console.*` only; no structured security logging; no alerting | Weak |

## Supabase project

| Item | Observation |
|---|---|
| Project identity | Ambiguous (SEC-22). The observed project `huypttxfusayjkacsuod` has migrations 003–006, no edge functions, and RLS on all 16 tables. |
| Advisors (security) | 14 anon-executable and 16 authenticated-executable SECURITY DEFINER functions (SEC-06); leaked-password protection disabled (SEC-05). No RLS-disabled tables reported. |
| Edge functions | None deployed. The repository's `gemini-parser` is unused. |
| Backups and rollback | `docs/redesign/prod-backup/` has a rollback script for 003–006 and a staging-rehearsal record |

## CI/CD and change control

- There is **no CI** in the repository. The 273 tests (`npm test`: unit, API and a throwaway-Postgres DB suite) pass locally but nothing enforces them before a Vercel deploy.
- Deploys appear to come from Vercel's Git integration. Branch protection and review requirements could not be observed: `gh api` is scoped, and settings were not queried.
- Migrations are applied by hand, and the docs record them inconsistently (SEC-22).

## Secrets management

- Secrets are expected in Vercel environment variables:
  - `SUPABASE_SECRET_KEY`
  - `GEMINI_API_KEY`
  - `GROQ_API_KEY`
  - `TURNSTILE_SECRET_KEY`
  - `TELEGRAM_BOT_TOKEN`
  - `REDIS_URL`
- The repository holds none of them; `.env` is gitignored (Gitleaks history and working tree are clean apart from the public anon key).
- **Key reuse:** the service key also derives Telegram passwords (SEC-19).
- **Key exposure risk:** the Gemini key appears in request URLs (SEC-17).

## Score

**Infrastructure: 5/10.** The headers baseline is good, there are no secrets in git, and the hosting model is simple. Points are lost because:
- there is no CI gate;
- several controls fail open;
- security-relevant settings live only in dashboards (Supabase Auth, Vercel), with no code record;
- serverless state undermines the rate limits and the blacklist;
- the identity of the production project is ambiguous.
