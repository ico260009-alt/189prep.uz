# 189prep: execution progress

Branch: `claude/pensive-fermi-fqqoev`. This file is updated after every major phase.

## Current status

Redesign complete in code: public site, auth, student app, exam, practice, results, legal and 404 pages, and the whole admin panel use the Coral design system. All automated suites pass. Production deployment, production migrations and live verification are blocked on access (below).

## External blockers (need the owner)

| Step | What is missing | What the owner must do |
|---|---|---|
| Production deploy to https://189prep.uz | The domain is served by a Vercel project that the connected Vercel account cannot see. `get_domain 189prep.uz` returns 403. None of the 10 projects in the connected team is 189prep. | Deploy from the Vercel project that owns 189prep.uz (merge this branch, or run `vercel --prod` there), or invite the connected account to that project. |
| ~~Database migrations 003 to 006~~ DONE 2026-12-18, see `docs/redesign/prod-backup/README.md` | The production Supabase project (`fleiexbcgxrfsfyjrdbn`) is not accessible to the connected Supabase account ("You do not have permission"). No backup or staging verification is possible from here. | Take a backup (Dashboard: Database, Backups), apply `supabase/migrations/003…006` to a staging branch, run the checks in `docs/redesign/` and then apply to production. Or grant access and ask for this to be done. |
| Live verification | Network now allows 189prep.uz, www.189prep.uz and the Supabase host (2026-12-18). The live site still serves the old build (title "189PREP | SAT, IELTS, Milliy Sertifikat va Mock Testlar"). | Nothing more; runs once the new build is deployed. |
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
| Essay score on its own /24 scale as an AI estimate | `dda7f4a` |
| Student app: shell with lazy views, dashboard, tests, results, mistakes, bookmarks, AI tutor, essay, subscription, profile, auth | `780f3c0` |
| Exam: focus layout, answer grid, accessible options, in-page notices | `40ad0bb` |
| Results and result sheet; sheet PNG export fixed (it had broken when the tokens moved to oklch) | `7b12ac7` |
| Practice on the exam desk; checked answers marked in the grid | `a49d20e` |
| Route code splitting, legal and 404 pages, index meta, legacy CSS removed | `83ffffb` |
| Admin panel: shell, every view, in-page confirms, honest figures | `dd3f230`, `8daaf9b` |
| Design lint floor fixes; spreadsheet library loaded on demand | `d1eea3f` and the commit after it |

## Behaviour changes to know about

- Admin: deleting a test that has results is refused; hiding it is offered instead. Results are history.
- Admin: the "reset all results" action for a user is removed, for the same reason.
- Admin: test availability times are converted between local time and UTC. They were stored 5 hours off (Tashkent).
- Admin: invented figures are removed (revenue, conversion, retention, trend labels, a fixed "45s" average time, always-zero AI counters, a fake settings save with invented version and DB size, two "coming soon" security tabs, a no-op "verify email" button). Settings is now read-only and says where each thing is managed.
- Admin: CSV exports neutralise spreadsheet formulas; IP blacklist entries are validated (octets up to 255, or IPv6).
- Admin: every alert() and confirm() is replaced by an in-page dialog or notice; database errors are reported instead of ignored.
- Admin questions: an approval, topic or difficulty set on an unsaved imported question is kept when it is saved (it was reset to pending).
- Practice: a query on columns the attempts table does not have was removed; behaviour unchanged.
- Results: the invented C1/B2 levels and random certificate IDs are removed; the Milliy grade is labelled as an estimate.

## Tests

- `npm test`: 184/184 (unit, API, DB on local Postgres 16).
- `tests/e2e/verify_fixes.py`: 33/33 (mocked Supabase, API and realtime).
- `tests/e2e/practice_screens.py`: practice flow at 1440, 768 and 375, no overflow, errors or native dialogs.
- `tests/e2e/screens.py`: 16 public and student routes at 3 widths, no overflow or page errors.
- `tests/e2e/admin_screens.py`: 10 admin views at 3 widths, no overflow, page errors or native dialogs.
- Excel question import checked in the browser after the library became lazy.
- `npx vite build`: passes. `npx oxlint src`: warnings only, no errors.
- Hallmark sloplint: 1 FAIL left, a false positive: gate 56 sees the sidebar and the mobile top bar as two sticky bars, but they are never sticky at the same width (the sidebar is sticky only above 60rem, the top bar exists only below it).

## Performance

- Entry script: 474 kB (140 kB gzip), down from about 2.1 MB in one file.
- Lazy chunks: each student and admin view, the exam, the result sheet exporter (html2canvas, 199 kB) and the spreadsheet importer (xlsx, 486 kB, admin only, loaded on import).

## Known failures

None in the suites. Not measured: real-device performance and Lighthouse on the live domain (blocked with deployment).

## Remaining work

Only the blocked steps above: deployment, production migrations 003 to 006 with backup and staging, live verification, legal review.

## Production deployment — 2026-12-18

- Pushed `e7e1ab2` to `ico260009-alt/test` main; Vercel deployment `dpl_84UM8asdeBUyntYnNazd9CRuproj` is READY in production.
- https://189prep.uz → 308 → https://www.189prep.uz, 200, title "189prep: DTM va Milliy sertifikat mock testlari", bundle `index-hJKMBeIj.js`. `/api/health` returns 200.
- Live browser check (public pages only, no logins, no writes) at 1440, 768 and 375: landing, login, `/legal/offer`, `/legal/privacy` and the 404 page all render with no horizontal overflow.
- Legal pages still show the site's original text, restyled; the drafts in `docs/redesign/legal/` stay unpublished pending a lawyer's review.
- AI PDF import fixed: pdf.js now loads from the app bundle (`pdfjs-dist`, on demand) instead of cdnjs, which the CSP blocked. Regression test `tests/e2e/pdf_import.py` uploads a real PDF to the production build under the production CSP; it fails on the old code and passes on the new.
- One console error found live: the CSP `font-src` blocked a KaTeX font that Vite inlines as a `data:` URL. Fixed in `vercel.json` by adding `data:` to `font-src`; it ships with the next push.
- Rollback: Vercel → Deployments → previous production deployment (`e0fd243`) → Instant Rollback. The database rollback is `prod-backup/2026-12-18_rollback_003-006.sql`.
