# 189Prep exam system: final report

Date: 2026-12-19. Branch: `claude/charming-tesla-u7yv9a` (commits `47a7795` … this report).
Base: `90d5dde` (production code at the start of the work).

## 1. Status at a glance

| | Implemented | Tested | Deployed |
|---|---|---|---|
| Competitor research (public pages only) and 189Prep audit | Yes, `docs/competitor-analysis/`, `docs/189prep-audit/` | n/a | n/a |
| DB: migration 009 (autosave, server pause, deadlines, lifecycle, new types, scoring config) | Yes | Yes: local PostgreSQL 16, 36 tests + rollback + production rehearsal | **Yes**, production 2026-12-19 08:37 UTC (+010), checksums unchanged |
| API: `lib/examApi.js` + `server.js` exam routes | Yes | Yes: 200 API tests (in-memory Supabase fake), 53 browser checks against the real `server.js` | **Yes**, production 2026-12-19 08:41 UTC |
| Scoring: true/false, numeric, multi-select, partial credit, negative marking | Yes | Yes: unit + API + DB (practice checker) | **Yes**, production 2026-12-19 08:41 UTC |
| Exam UI: server timer, autosave, offline queue, pause, flags, review dialog, auto-submit | Yes | Yes: 53 browser checks, desktop + mobile | **Yes**, production 2026-12-19 08:41 UTC |
| Results history ("Natijalarim"), persistent review, topic/time analytics | Yes | Yes: browser + API | **Yes**, production 2026-12-19 08:41 UTC |
| Admin: new question types, tolerance, scoring options, per-test results | Yes | Unit (validation helpers); UI not browser-tested | **Yes**, production 2026-12-19 08:41 UTC |
| EX-15 (P3): inline essay highlights, photo essays, video explanations, formula sheet | **No** (needs cost, storage and content decisions by the owner) | — | — |
| Essay submission and AI evaluation | Unchanged; existing flow kept and still works with the new submit | Existing tests pass | Already in production (unchanged) |

**Deployed 2026-12-19 with the owner's approval.** Migrations 009 and 010 were applied to the
production Supabase project after a read-only backup (all 18 tables keep identical checksums;
record in `docs/redesign/prod-backup/README.md`). PR #2 was merged into `main` and Vercel built
production deployment `dpl_DZDtrWxk6VaHxMBgpKjXpdNkuaXL` (commit `e60b62f`), serving 189prep.uz.
Post-deploy: the API function starts, no runtime errors. Not yet done: an end-to-end smoke test on
production with a test account. Rollback: Vercel rollback to `dpl_B3BAKAS4rE5Z6o7dJFCmbqjVTNyL`.

## 2. What was built

The roadmap items EX-01 to EX-14 from
[`technical-recommendations.md`](../competitor-analysis/technical-recommendations.md) are all
implemented. They close the P0 gaps found in the audit:

| Gap before (audit) | Now |
|---|---|
| Timer restarted at full length on refresh; the deadline was client-side | Server deadline plus clock offset; resync on focus and visibility (EX-01) |
| Pause only on the client, while the server deadline kept running | Server pause: 2 per session, 300 s in total, can end by itself; questions hidden while paused (EX-02) |
| Answers kept only in the device's `localStorage` | Debounced batch autosave to `exam_session_answers` with sequence numbers, an offline queue, and restore after refresh or on another device (EX-03) |
| Closing the page lost the attempt; the session stayed `in_progress` | Expired sessions are graded from saved answers, with `submit_reason = 'timeout'` (EX-04) |
| Nothing stopped a completed session from being changed | Trigger makes `completed`/`abandoned` terminal; only the service role can change a score (EX-05) |
| A double submit returned an error | Submit is idempotent: the second one gets the stored result (EX-06) |
| The result page existed once, in `sessionStorage` | `/results/:sessionId`, rebuilt from stored attempts, available any time (EX-07) |
| No per-topic or per-question time analysis | Topic and difficulty breakdown, time per question, accuracy (EX-08) |
| History only on the paid progress page | "Natijalarim" for every user, with a trend chart (EX-09) |
| Bookmarks were mixed up with "review later" | Per-attempt flags, saved on the server (EX-10) |
| No save state; leaving lost answers silently | Save indicator, unload warning, "leave and continue later" or "abandon" (EX-11) |
| Only mcq/matching/written/essay/multipart | Adds `true_false`, `numeric` (with tolerance), `multi_select`, through a renderer registry (EX-12) |
| Fixed scoring | Per-test partial or strict multi-select scoring and negative marking (EX-13) |
| Admin could not enter the new types | Editor and validation for the new types, scoring options, per-test results page (EX-14) |

## 3. Test evidence (real runs, 2026-12-19)

| Suite | Command | Result |
|---|---|---|
| Unit | `npm run test:unit` | 143 pass, 0 fail |
| API (real `server.js` + in-memory Supabase fake) | `npm run test:api` | 201 pass, 0 fail |
| DB (local PostgreSQL 16, full migration chain) | `npm run test:db` | 154 pass, 0 fail (includes the 4-test production rehearsal) |
| All | `npm test` | **498 pass, 0 fail** (baseline before this work: 408) |
| Browser: exam engine | `python3 tests/e2e/exam_engine.py` | 53/53 ([e2e-results.txt](e2e-results.txt)) |
| Browser regression: client fixes, A-Level | `python3 tests/e2e/verify_fixes.py` | 33/33 (after updating one selector for the typographic apostrophe) |
| Browser regression: sign-up / sign-in | `python3 tests/e2e/auth_flow.py` | 43/43 |
| Browser regression: practice | `python3 tests/e2e/practice_screens.py` | 3 widths, no overflow, no errors |
| Lint | `npm run lint` | 0 errors; only warnings that existed before |
| Build | `vite build` | OK |
| Secrets | `gitleaks git --redact` over the new commits | no leaks |

The 16 required browser scenarios, as checks in `exam_engine.py`:
open, start, answer, switch, flag, review, refresh, recover (refresh + offline), timer expiry
(`expiry:`, `away:`), submit confirmation (`confirm:`), submit, duplicate prevention
(`duplicate:`, double click), result calculation (`result:`, `integrity:`), history,
unauthorized access (`unauthorized:`), and mobile (`mobile:`). Screenshots are in
[screenshots/](screenshots/).

## 4. Ratings (1–10)

Each score rates the branch as it stands, not production. Production still runs the old system.

| Area | Score | Evidence | What keeps it from higher |
|---|---|---|---|
| UX | 8 | Server-true timer, visible save state, offline queue, pause that hides questions, flags, unanswered count before submit, persistent review with filters, history with trend; 44 px+ touch targets and no overflow on mobile (browser checks) | Not tested with real students. The essay flow is unchanged. EX-15 is missing |
| Functionality | 8 | EX-01…EX-14 implemented and tested; 3 new question types; partial credit and negative marking | EX-15 not done. Admin screens only unit-tested |
| Architecture | 8 | Rules enforced in SQL (row locks, terminal states, privileges); API in its own module; pure, tested helpers (`examEngine`, `scoring`, `examLogic`); renderer registry for question types; old-database fallback for safe deploy order | `ExamLayout.jsx` is still ~990 lines covering three modes (exam, A-Level, practice) |
| Security | 8 | Server-only score, time, ownership and status; keys withheld until completion; new functions callable only through the service role; forced RLS on the new table; size limits; rate limit; no leaks ([security-review.md](security-review.md)) | Residual R-1 (60 s submit grace allows late answers). API and browser tests use a fake, not real PostgREST |
| Reliability | 8 | Idempotent submit; one winner under concurrent submits (DB test); expiry sweep; autosave ordering by sequence; rehearsal shows no existing row changes and the old API works on 009 | No test on real Vercel or Supabase. `pagehide` keepalive delivery is not browser-tested |
| Performance | 8 | App shell unchanged; exam chunk +3 kB gzip; DB calls 0.1–2 ms with indexes on 100k sessions ([performance-review.md](performance-review.md)) | No measured end-to-end latency through Vercel and Supabase |
| Maintainability | 7 | 90 new automated tests; docs for design, deployment, rollback, security; small pure modules | JavaScript without types; the in-memory fake must be kept in step with PostgREST behaviour; one large component |

## 5. Known limitations

1. **Production smoke test with a test account** (start, answer, refresh, pause, submit, history) has not been run yet.
2. **EX-15 not implemented** (P3): inline essay error highlights, photo essays, video
   explanations, formula sheet.
3. **Fake backend in API and browser tests.** `tests/api/fakeSupabase.js` models PostgREST and
   GoTrue. The SQL itself is tested on real PostgreSQL. A smoke test on a preview deployment is
   the remaining gap.
4. **Practice (custom test) timer is client-side.** Practice is self-study and not ranked. Exam
   sessions are server-timed.
5. **60 s submit grace** (R-1): answers in a submit up to 60 s late are accepted, as before.
6. **`pagehide` keepalive** (saving while the tab closes) is implemented but not covered by a
   browser test. The offline queue and the expiry grading cover the same loss.
7. **Admin UI** for the new types is covered by unit tests of its validation only.
8. **Competitor facts** are limited to what public pages show. Where something was inferred
   rather than observed, `docs/competitor-analysis/evidence-and-limitations.md` marks it so. No
   login, paywall or private API was used.

## 6. Decisions waiting for the owner

1. Approve a read-only production backup step, then applying migration 009 to production.
2. Review and merge the pull request (not opened yet) so Vercel deploys it.
3. Choose whether to tighten R-1 (accept only answers autosaved before the deadline).
4. Decide on EX-15 (AI cost for highlights, storage for photo essays, content for videos).
