# Evidence and limitations

Investigation date: 2026-12-19. Target: https://milliymock.uz/ (public pages only).
Investigator: Claude Code cloud session, for 189Prep.

## Method

| Step | Tool | What it produced |
| --- | --- | --- |
| 1 | `curl` | `robots.txt`, `sitemap.xml`, landing HTML (shell of a single-page app) |
| 2 | Playwright 1.66 (Chromium, headless) | 10 sitemap pages × 3 viewports (1440×900, 820×1180, 390×844): screenshots, visible text, links, buttons, form inputs, console errors, network hosts, horizontal-overflow check |
| 3 | REA 7.2.0 `analyze-web-bundle` over CDP | Framework fingerprint (Vite + Vue), 44 client route declarations, 38-route inventory |
| 4 | Marker scan of the public JavaScript chunks (64 files, 2.4 MB, all served to anonymous visitors) | Presence and counts of browser APIs, i18n keys, and Uzbek UI strings that describe exam features. Endpoint *names* only. No code was copied into 189Prep. |

The raw bundle files, the REA evidence bundle and the crawl JSON were kept in the
session scratchpad. They are not committed, because they are the competitor's code and
are not needed to reproduce the findings below.

## Rules followed

- **robots.txt respected.** `/test`, `/result-exam`, `/explanation`, `/profile` and
  `/login` are disallowed for automated agents. None was visited.
- **No account was created and no login was attempted.** Every exam, results and history
  screen is behind registration (phone number confirmed through a Telegram bot). No
  authorized test account was provided, so these screens were **not observed directly**.
- **No private API was called.** The public landing page itself requests
  `api.milliymock.uz/api/test` and `/api/stats/public`. That host was not added to the
  network allow-list, so those requests failed in the capture (`ERR_TUNNEL_CONNECTION_FAILED`)
  and their payloads are **unknown**.
- No question bank content, personal data, testimonials or brand assets were copied.
  The testimonial page (`/fikrlar`) was read but its screenshots were deleted, since they
  show people's names.

## Confidence levels used in these documents

| Label | Meaning |
| --- | --- |
| **Observed** | Seen on a rendered public page, in a screenshot in `screenshots/` |
| **Stated** | Written in the competitor's own public marketing copy. A claim, not a test result |
| **Inferred (bundle)** | Derived from route declarations, i18n keys or UI strings shipped in the public JavaScript. Shows that the client *has* the feature; does not show how the server implements it |
| **Unknown** | Not determinable without an account |

## Screenshot index

| File | Page | What it shows |
| --- | --- | --- |
| `home-{desktop,tablet,mobile}.jpg` | `/` | Landing page, subject list, "how it works" steps |
| `platforma-*.jpg` | `/platforma` | Product mockup of the dashboard: tests solved, average %, best %, last 5/10 tests line chart, calendar with next exam, coin balance |
| `essay-tekshirish-*.jpg` | `/essay-tekshirish` | Mockup of essay results: score /24, 75-point scale, word count, error count, error-category filter chips, inline highlights with side comments, "on topic" and "no plagiarism" checks |
| `subject-gate-*.jpg` | `/math` (same for `/tarix`, `/fizika`, `/ona-tili`) | Subject pages render the registration form, redirect target `/testlar/<subject>` |
| `natijalar-*.jpg` | `/natijalar` | Placeholder: "results will be published soon" |
| `kurslar-*.jpg` | `/kurslar` | Courses "in development" placeholder |

## Main limitations

1. The exam interface, timer, autosave, results and history were **not observed in a
   running session**. Every statement about them is *Stated* or *Inferred (bundle)*.
2. Timer accuracy, behaviour on connection loss, and duplicate-submission handling
   could not be tested. Testing them would require an account and would mean
   interacting with the competitor's live exam environment, which the brief forbids.
3. Bundle inference can show that a string or route exists, not that it is reachable
   or enabled in production.
4. The API host was blocked, so test catalogue sizes, prices per test and public
   statistics are unknown beyond the copy on the page ("6,500+ ishlangan test").

## To complete the observation

To observe the authenticated exam flow, a person needs to provide an authorized test
account and approve adding `api.milliymock.uz` to the network allow-list. The
same Playwright script (kept in the session scratchpad) can then be pointed at a free
test, with no answers submitted to a graded exam.
