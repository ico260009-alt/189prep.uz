# 189prep: execution progress

Branch: `claude/pensive-fermi-fqqoev`. This file is updated after every major phase.

## Current status

Redesign in progress. The design system and the public site are done. The student app, the exam and the admin panel are being moved onto it.

## External blockers (need the owner)

| Step | What is missing | What the owner must do |
|---|---|---|
| Production deploy to https://189prep.uz | The domain is served by a Vercel project that the connected Vercel account cannot see. `get_domain 189prep.uz` returns 403. None of the 10 projects in the connected team is 189prep. | Deploy from the Vercel project that owns 189prep.uz (merge this branch, or run `vercel --prod` there), or invite the connected account to that project. |
| Database migrations 003 to 006 | The production Supabase project (`fleiexbcgxrfsfyjrdbn`) is not accessible to the connected Supabase account ("You do not have permission"). No backup or staging verification is possible from here. | Take a backup (Dashboard: Database, Backups), apply `supabase/migrations/003…006` to a staging branch, run the checks in `docs/redesign/` and then apply to production. Or grant access and ask for this to be done. |
| Live verification | The sandbox network does not allow 189prep.uz or the Supabase host. | Nothing, once deployed: the checks can be rerun with access. |
| Legal pages | The uz/ru offer and privacy drafts in `docs/redesign/legal/` are unreviewed. They are NOT published. | A lawyer reviews them; then they replace the current legal page text. |

## Completed phases

| Phase | Commits |
|---|---|
| Audit, test harness (node:test + local Postgres), security fixes, exam integrity | earlier commits, see `git log` |
| Plans (Free, Pro 1 month 99,000 UZS, Pro 3 months 199,000 UZS), claims removed, Milliy labelled as an estimate | `1d2add8`, `85870b0`, `e16d16a` |
| Renewal policy: migration 006, ledger, idempotent admin RPC | `93e117f` |
| Essay reported separately, never blended into the test score | `0011503` |
| Admin IP blacklist: validation and error handling | `7f999d9` |
| Design system (Coral: warm paper, ink board, cotton stock; Onest + Geist Mono, self-hosted) in `src/styles/` | `c6cf901` |
| Public site: bar, landing, footer | `7c94d83` |

## Tests

- `npm test`: 180/180 (unit, API, DB) after the public-site commit.
- `npx vite build`: passes.

## Known failures

None open in tests. The legacy stylesheets still load on the screens not yet redesigned.

## Remaining work

Auth and legal screens, student shell and views, exam and results, admin, route-level code splitting, legacy CSS removal, e2e selector updates, screenshots, deployment (blocked, see above).
