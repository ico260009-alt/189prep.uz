# 189prep security audit: rules of engagement

These rules apply to any security audit, penetration test, vulnerability
verification or security fix work on 189prep.uz, whoever or whatever runs it
(a person, Claude Code, a plugin, a subagent). The toolkit is listed in
[TOOLKIT-INVENTORY.md](TOOLKIT-INVENTORY.md).

## Scope and authorization

- **Authorized testing only.** In scope: this repository's source code, its
  git history, its Supabase migrations and schema files, and app instances
  that you run locally (`localhost`) or in a preview environment created for
  testing.
- **No unauthorized external scanning.** Never run active scanners (ZAP active
  scan, fuzzers, brute force, nuclei-style probing) against the production
  domain 189prep.uz, its Supabase project, Vercel production deployments, or
  any third-party host. Passive reading of public responses (for example,
  response headers from a single `curl -I`) needs explicit approval first.
- Do not test third-party services (Supabase platform, Vercel platform,
  payment or email providers). Test only how *this* app uses them.

## Data and production safety

- **No destructive production testing.** Do not run SQL that writes, migrates,
  deletes or locks anything on the production database. Read-only inspection
  of the production schema or advisors (for example Supabase `get_advisors`,
  `list_tables`) needs explicit approval for each session.
- **No real-user data manipulation.** Never create, change or delete real user
  accounts, profiles, results, payments or content. Do not read real users'
  personal data unless a specific finding needs it and the owner approves.
  Use seeded test accounts on a local or branch database.
- **No automatic production deployment.** Do not deploy, promote, roll back,
  change environment variables, firewall rules or domains on Vercel, and do
  not apply migrations to the production Supabase project. Fixes ship through
  a pull request that a person reviews and merges.

## Secrets

- **Never expose secrets.** Do not print, paste, log, commit, or send to any
  external service the value of a key, token, password, connection string or
  `.env` entry. Refer to a secret by its name and location (`file:line`) only.
- Run secret scanners with redaction on (`gitleaks ... --redact`), and keep
  raw scanner output out of git (see `.gitignore`: `docs/security-audit/raw/`,
  `CLAUDE-SECURITY-*/`).
- A secret found in the repository or its history is reported as a finding
  with a rotation recommendation. It is not "tested" by using it.

## Findings

- **Every finding is independently verified before it is reported** as
  confirmed: trace the source-to-sink path in code, then reproduce it locally
  (unit test, integration test or local request) or show why it cannot be
  reached. Use the `fp-check` skill for anything rated High or Critical.
- Record for each finding: location (`file:line`), affected component,
  preconditions, impact, CVSS v4.0 vector (`cvss-scoring` skill), evidence,
  and status (confirmed, likely, false positive, needs info).
- Scanner output alone is never a finding. It is a lead to verify.

## Fixes

- **Every fix includes a regression test** that fails before the fix and
  passes after it, in the project's existing test setup (`tests/`).
- Check each fix for variants elsewhere in the codebase (`variant-analysis`)
  and validate the patch (`post-patch-validation`, `differential-review`).
- Fixes must not change application behaviour beyond closing the
  vulnerability. Keep each fix small and in its own commit or pull request.
- No fixes are made during the audit phase itself, only once the owner asks.
