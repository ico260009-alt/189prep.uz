# 189prep.uz: pre-redesign audit

Read-only audit, December 2026. No application code was changed.

Companion documents:
- [page-inventory.md](./page-inventory.md): every route, page by page
- [technical-constraints.md](./technical-constraints.md): stack, contracts and data rules the redesign must respect
- [browser-testing-setup.md](./browser-testing-setup.md): how the screenshots below were produced
- [screenshots/](./screenshots/): 78 captures (desktop 1440×900, tablet 834×1112, mobile 390×844) plus `report.json` with per-page checks

## How this audit was done

- **Code review.** I read every route, layout, view and shared component in `src/`, plus `server.js`, `api/index.js`, `vercel.json`, `vite.config.js`, `index.html`, `public/` and the SQL migrations in `supabase/migrations/`. Findings below cite `file:line`.
- **Browser testing.** I ran a Playwright script against the Vite dev server in four states: guest, free student, Pro student and admin. Each page was captured at three viewports. On each page the script measured:
  - horizontal overflow
  - tap targets smaller than 24 px
  - buttons without names
  - clickable non-buttons
  - inputs without labels
  - images without alt text
  - landmarks and `<h1>` count
  - fonts in use
  - console errors
- **Mocked data (important).** This sandbox cannot reach the production Supabase project, and has no Gemini, Groq or Telegram keys. Signed-in screenshots therefore use a fake session, and the Supabase REST and `/api/*` responses are fake fixtures I wrote: "Demo Student", sample Tarix questions, fake recent activity.
  - The layouts, copy, guards and client logic are real.
  - The numbers, names and question texts are not production data.
  - Realtime (WebSocket) presence, AI responses, Telegram login and PDF parsing could not be exercised live. Those findings come from code only.
- **Skills applied:**
  - Web Interface Guidelines (accessibility, forms, focus, motion, i18n)
  - React Best Practices (bundle, re-renders, effects)
  - UI UX Pro Max (product-type, colour and typography heuristics)
  - Hallmark (visual-slop review)
  - Webapp Testing (Playwright workflow)

### Severity scale

- **P0:** broken for users today, or a security/cost exposure.
- **P1:** wrong data, a misleading promise, or a major UX failure.
- **P2:** design or technical debt the redesign should fix.
- **P3:** polish.

---

## 1. Frontend architecture and project structure

| Aspect | Current state |
|---|---|
| Framework | React 19 SPA built by Vite 8. This is not Next.js: no SSR, no file routing. |
| Routing | `react-router-dom` 7, routes declared in `src/App.jsx`, with guards `PrivateRoute`, `GuestRoute`, `AdminRoute`, `ExamRoute` |
| State | Local `useState` in `App.jsx`, passed down as props (`user`, `lang`, `setLang`, `practiceConfig`). No context or store. Exam state persisted to `sessionStorage`/`localStorage`. |
| Styling | Global `src/index.css` (~29 KB), per-area CSS (`Workspace.css`, `ExamLayout.css`, `Admin.css`, `LegalPage.css`) and about **1,213 inline `style={{…}}` objects**. No tokens, no CSS modules, no Tailwind. |
| i18n | `src/translations.js` (uz, ru) plus a `t()` lookup in some views. Many strings are hard-coded Uzbek. |
| Data | Supabase JS client used directly from components (`src/lib/supabase.js`). Some flows go through the Express API (`/api/*`). |
| Backend | `server.js` (Express 5, ~1,300 lines), exported for Vercel by `api/index.js` |
| Charts / maths / export | recharts, KaTeX + react-markdown, html2canvas, jspdf, canvas-confetti, xlsx, pdfjs-dist |
| PWA | `vite-plugin-pwa` with auto-update; manifest icons are missing (see §12) |
| Lint | oxlint. Warnings only: unused imports/vars, `exhaustive-deps`. |
| Tests | None. No unit, e2e or visual tests in the repo. |

**Structure:**

```
src/
  App.jsx                 routes, auth bootstrap, presence, pending-exam flush
  lib/supabase.js         client with hard-coded fallback URL/key
  translations.js
  components/             Navbar, Footer, TelegramLoginWidget, MathText,
                          HighlightableText, exam/ (ScoreReportModal,
                          CertificateModal, ALevelConfigModal,
                          DraggableCalculator - unused)
  pages/
    LandingPage/  Auth/  Legal/  NotFound/
    Workspace/    WorkspaceLayout + views/ (Dashboard, Mocks, Bookmarks,
                  Progress, AiTutor, EssayReview, Profile, Pricing,
                  Mistakes, CustomTest, NotificationsDropdown)
    ExamArena/    ExamLayout (~1,300 lines)
    PracticeArena/PracticeLayout
    Admin/        AdminLayout + views/ (Dashboard, Users, Tests/Questions
                  manager, Analytics, Reports, Notifications, Audit,
                  Security, Settings)
```

**Architectural problems:**

- **P2: very large components.**
  - `ExamLayout.jsx` mixes timer, navigation, grading, A-Level orchestration, essay AI calls, persistence and UI.
  - The admin question manager and `WorkspaceLayout` are also large.
  - The redesign needs these split before restyling is practical.
- **P2: no design-system layer.** Colours, radii and spacing are literal values repeated in inline styles (§4). Restyling has to touch every file.
- **P2: duplicated business rules.** Premium checks, DTM scoring and stats calculation are implemented several times, in different places (§7, §9, §10).
- **P2: no route-level code splitting.** Everything ships in one chunk (§12).
- **P3: repo hygiene.**
  - The README is the Vite template.
  - `temp_schema.sql` (UTF-16), `FULL_PLATFORM_AUDIT.md` and `AUDIT_FIXES_APPLIED.md` sit loose in the root.
  - Unused assets: `hero.png`, `react.svg`, `vite.svg`, `icons.svg`, and `exam-preview.png` (360 KB, invalid PNG header).

## 2. Pages and routes

There are 20 distinct routes/screens, plus 9 admin tabs that share the single `/admin` URL. The full list, with purpose, preserved behaviour and opportunities for each, is in [page-inventory.md](./page-inventory.md).

Cross-cutting route issues:

- **P1: `/mistakes` and `/custom-test` are unreachable from the UI.** No nav item or link points to them.
- **P2: admin tabs have no URLs.** They are internal state, persisted only in `localStorage.admin_activeView`, so a tab cannot be linked or bookmarked and browser Back does not move between tabs.
- **P2: one title and description for every route.** `index.html` sets them once, and the app never updates `document.title`.
- **P2: `/` redirects signed-in users to `/dashboard`.** Logged-in users therefore can never see the marketing site or its pricing.
- **P3: `ResetPasswordView` (`/reset-password`) is vestigial.** Sign-in is Google or Telegram only; there is no email/password account to reset.

## 3. Reusable components

| Component | Notes |
|---|---|
| `Navbar` (landing) | Desktop links are hidden below 768 px and **there is no mobile menu replacement** (P1). Language switcher works. |
| `Footer` | Static links to legal pages and Telegram |
| `TelegramLoginWidget` | Injects `telegram.org` script. Blocked by the production CSP (§6). |
| `WorkspaceLayout` sidebar | Collapsible on desktop, drawer with hamburger on mobile. Hamburger, collapse and bell buttons have no accessible name. |
| `NotificationsDropdown` | Reads `notifications`. Not a dialog/menu semantically, and has no focus management. |
| `MathText` | Splits `$…$` / `$$…$$` and renders KaTeX. Reused by exam, practice and results. Keep it. |
| `HighlightableText` | Manipulates DOM ranges inside React-managed nodes. Fragile (P2). |
| `ScoreReportModal`, `CertificateModal` | Results summary and certificate (html2canvas → PNG). The certificate uses gold `#C5A059`. |
| `ALevelConfigModal` | Paper picker. Always selects the first variant of a paper (P2). |
| `DraggableCalculator` | Unused (dead code). |
| `LeaderboardSection`, `AnalyticsSection` (landing) | Dead code with mock data. Not rendered. |

**Missing primitives.** There are no shared `Button`, `Input`, `Card`, `Modal`, `Tabs`, `Badge` or `EmptyState` components; each page re-implements them inline. Modals use ad-hoc fixed `div`s. There is no `role="dialog"`, no focus trap and no Esc handling, except where noted.

## 4. Typography, colour, spacing, layout

Measured from source and confirmed in screenshots:

- **Colour.**
  - About 80 distinct hex values in source. Top two: `#0F172A` ×283 and `#2563EB` ×208.
  - Slate greys come in at least 8 near-duplicates.
  - Accent colours include blue, emerald, amber, orange, purple, red and certificate gold, with no defined role for each.
  - The admin badge is a red pill. Premium actions use dark navy in some places and blue in others.
- **Type.**
  - Outfit (headings) + Inter (body), loaded with a **render-blocking `@import`** from Google Fonts in `index.css`.
  - About 23 font sizes from 10 px to 7 rem, with no scale.
  - Several buttons render in Arial because they don't inherit the font (visible on the landing CTA and the paywall buttons).
  - The landing mockup uses Cambria Math.
- **Radii.** 15 distinct border-radius values (4–40 px, plus 50%/999 px).
- **Spacing.** Arbitrary pixel values. Cards and gaps differ page to page: 16, 20, 24, 28 and 32 px all occur for the same role.
- **Branding.**
  - The logo text is inconsistent: "189 PREP" in the workspace, "189PREP" in admin, and "189prep" in copy.
  - The navbar logo and favicon are a **728 KB PNG** (1024×686).
- **Layout.**
  - The workspace is a fixed 280 px sidebar plus a fluid main area.
  - The exam is a 3-column layout (nav, question, question map/timer).
  - The results page is a single 900 px column.
  - **Max overflow-x measured: 0 px on all 78 captures**, so there is no horizontal scroll anywhere.
- **Visual quality** (Hallmark / UI UX Pro Max lens). The style is clean but generic "SaaS template":
  - soft pastel icon tiles
  - big rounded cards
  - a centred hero with a gradient wash
  - a hand-coded fake product screenshot

  Nothing communicates exam seriousness, Uzbek context or score outcomes. The dashboard's "Ko'nikmalar radari" (skills radar) is a **static CSS pentagon**, not data.
- **Copy errors.** There is a Cyrillic "м" inside the Latin word "rasмий". The fake hero mockup shows the real-looking username "mirafzalr2".
- **Dark mode is dead code.**
  - `WorkspaceLayout.jsx:135` adds `.dark` to `<html>` when the OS prefers dark.
  - CSS only styles `body.dark` (`index.css:42`), so nothing changes.
  - `toggleDarkMode` is never wired to UI.

## 5. Navigation and user journeys

**Guest → student:**
1. Landing.
2. Any CTA. All "Testni boshlash" buttons go to `/login`; the subject the user clicked is discarded.
3. Google or Telegram sign-in.
4. `/dashboard`.

There is no onboarding: exam type, target score and exam date are never asked. The exam date defaults to the hard-coded `2026-08-01` (`DashboardView.jsx:30`) until set in Profile.

**Take a mock:**
1. `/mocks`: filter by system/subject.
2. Card. Locked if premium or not yet open.
3. The client calls `create_exam_session` / `/api/start-exam`.
4. `sessionStorage.session_examConfig` is stored, then `/exam`.
5. Submit → `/api/submit-exam` → `/exam/results`.

Problems:

- Opening `/exam` directly correctly bounces to `/mocks` (captured: `guard-exam-direct`).
- **P1: the results "Qayta topshirish" and "Bosh sahifa" buttons do the same thing.**
- There is no way back to the mock list except the browser or sidebar.

**Practice / review:**
- Bookmarks → practice.
- Mistakes → practice: **hidden route**.
- Custom test: **hidden route**.
- `/practice` depends on in-memory `practiceConfig`, so a refresh loses the session and redirects.

**Upgrade:**
- Paywall overlay → `/pricing`. The overlay is fixed full-screen at z-index 9999 and **covers the sidebar**, so the only exits are its two buttons (see `free-ai-tutor--desktop.jpg`).
- On `/pricing`, the paid plan buttons link to the **personal Telegram account `t.me/maxmuraliyev`** (`PricingView.jsx:121`).
- There is no checkout and no confirmation; an admin grants Pro manually.
- The Essay page upgrade button is `alert("Ta'riflarni ko'ring")` (`EssayReviewView.jsx:138`) instead of a link.

**Admin:** `/admin` is reachable only by `role = 'admin'`; others see `/404`. A "Workspace'ga qaytish" link exists. Tabs are not URLs.

**Mobile:**
- The workspace has a working drawer (`free-dashboard-menu-open--mobile.jpg`).
- **The landing page has no menu at all**: nav links are hidden below 768 px.

## 6. Authentication and user roles

- **Providers.** Google OAuth via Supabase, plus the Telegram Login Widget.
  - Telegram flow: the widget sends its payload to `POST /api/auth/telegram`.
  - The server verifies the HMAC, then creates or fetches the user `tg_<id>@t.me` with a derived password.
  - The client then signs in with that password.
- **Roles.**
  - `profiles.role` is `user` or `admin`.
  - `profiles.subscription_tier` is `free` or `pro`, together with `subscription_until`.
  - `profiles.is_suspended` exists; I did not check whether every route enforces it.
- **Guards.** These are client-side in `App.jsx`. Server and row-level security (RLS) are the real enforcement layer (§13).

Findings:

| # | Sev | Finding | Where |
|---|---|---|---|
| A1 | **P0** | The production CSP (`vercel.json` headers and Helmet in `server.js`) allows neither `telegram.org` scripts/frames nor `api.ipify.org`. **Telegram login is very likely blocked in production**, and so is the presence IP lookup. | `vercel.json`, `server.js` Helmet config |
| A2 | **P0** | **Presence privacy leak.** Every visitor, including guests, joins the public realtime channel `global_online` and broadcasts IP, email and user agent. Any client that subscribes can read them. | `App.jsx:234`, `App.jsx:261-268` |
| A3 | P1 | Runtime error on every page load: "cannot add `presence` callbacks for realtime:global_online after `subscribe()`". The channel is reused across the StrictMode double-mount. | `App.jsx:234`; seen in every capture's console |
| A4 | P1 | The Telegram HMAC comparison uses `!==`, which is not timing-safe. Use `crypto.timingSafeEqual`. | `server.js:230` |
| A5 | P1 | An admin "toggleAdminPro" button on Profile lets an admin give themselves Pro with one click, with no audit trail in the UI. | `ProfileView.jsx:113-160` |
| A6 | P2 | Profile offers a password reset, but there are no passwords; `ResetPasswordView` is vestigial. | `ProfileView.jsx`, `/reset-password` |
| A7 | P2 | The Supabase URL and anon key are hard-coded fallbacks. The key is publishable, but this ties builds to one project. | `src/lib/supabase.js` |
| A8 | P2 | `processPendingExamSubmit` inserts into `test_sessions` from the client, but RLS has no user insert policy, so this path is dead. | `App.jsx:162-209` |

## 7. Examination and assessment system

The core of the product: it must be preserved functionally.

**What works (from code, and the UI captured):**
- Server-issued sessions; questions are fetched **without answers**.
- Timer with 2 pauses of up to 5 min.
- Question map with answered/current/unanswered/bookmarked states.
- Bookmark from the exam; "Xatolik haqida" error reports.
- Written answers.
- PDF-paper mode: split view with the paper beside the answers.
- Review modal before submit; server-side grading in `/api/submit-exam`.
- Results with a per-question review and all/wrong/correct filter; PNG certificate.
- Integrity events: `exam_integrity_events` on tab switch, with a warning in the footer.
- Progress persisted in storage so a reload resumes the exam.

**Scoring rules (keep exactly):**
- **DTM:** points by question index: 1.1 for questions 1–30, 3.1 for 31–60, 2.1 for 61–90. Applied on both server (`server.js:813`) and client (`ExamLayout.jsx:466-470`). This depends on question order.
- **Multipart A/B** questions get half credit.
- **Milliy sertifikat:** scaled to 75 (`ExamLayout.jsx:494-495, 590-591`). The grade bands are shown on results and the certificate.
- **Essays:**
  - Onatili essays use the 75 − (24 − raw)·2 mapping.
  - IELTS returns a band.
  - Essays are blended into the score as (test + essay)/2.

| # | Sev | Finding | Where |
|---|---|---|---|
| E1 | **P0** | **A-Level grading is broken.** The A-Level path grades on the client using `correct_option_index` / `correct_answer_text`, which `/api/get-exam-questions` deliberately strips. Every A-Level attempt therefore scores 0. It also never calls `/api/submit-exam`, so the session is never completed or recorded. | `ExamLayout.jsx:377-430` |
| E2 | **P0** | **Premium paywall bypass.** The `create_exam_session` RPC is granted to `authenticated` and does not check `is_premium` / `is_hidden`, and `/api/get-exam-questions` does not re-check. A free user can therefore start premium or hidden mocks by calling the RPC directly. Only `/api/start-exam` checks. | migration 001, `server.js` |
| E3 | P1 | The Milliy sertifikat 75-point scaling happens only on the client. The server stores the raw score, so MocksView's "Yechilgan • X ball", dashboard averages and later reads disagree with the results page. | `ExamLayout.jsx:590`, `server.js` submit-exam |
| E4 | P1 | Essay feedback is computed but **never displayed**: `essayFeedback` is destructured in `ScoreReportModal.jsx:20` and never rendered. Also, the (test + essay)/2 blend mixes scales for IELTS (band 0–9). | `ExamLayout.jsx:500-639`, `ScoreReportModal.jsx:20` |
| E5 | P1 | `/api/grade-essay` crashes with a TypeError when `essayType` is undefined (`essayType.startsWith`). | `server.js:1169` |
| E6 | P1 | The exam header hard-codes "\| 10-sinf" for every exam. | `ExamLayout.jsx:826` |
| E7 | P2 | The review-modal close button shows mojibake "вњ•" instead of "✕". The same bug is in practice. | `ExamLayout.jsx:1280`, `PracticeLayout.jsx:578` |
| E8 | P2 | Pause is enforced only on the client; the timer is not server-authoritative. | `ExamLayout.jsx` |
| E9 | P2 | Answer options are clickable `div`s (30 per page in the report), with no radio semantics and no keyboard support. | `exam-question` checks |
| E10 | P2 | `alert()`/`confirm()` are used for errors and submit confirmation paths. | `ExamLayout.jsx` |
| E11 | P2 | The PDF split layout reads `window.innerWidth` during render, so it does not respond to resize or rotation. | `ExamLayout.jsx:839` |
| E12 | P2 | The exam UI is Uzbek-only, while the rest of the app supports Russian. | `ExamLayout.jsx`, results |
| E13 | P3 | "Texnik yordam" in the footer is plain text, not a link. | `ExamLayout.jsx` footer |
| E14 | P2 | `ALevelConfigModal` always takes the first variant of each paper. | `ALevelConfigModal.jsx` |

## 8. AI tutoring and essay evaluation

**Endpoints:**
- `/api/ai-tutor`: Groq llama-3.3-70b chat. Context: the user's recent attempts.
- `/api/grade-essay`: Groq. Onatili out of 24 → 75; IELTS band.
- `/api/analyze-progress`: Groq summary on the Progress page.
- `/api/grade-answer`: Gemini 2.5 Flash, grading A-Level written answers.
- `/parse-pdf`, `/api/detect-boxes`, `/api/parse-cropped`: Gemini, used by admin question import.

**UI:**
- **AI ustoz:** a chat with suggested prompts, Markdown and KaTeX rendering.
- **AI Esse:** essay type select, topic, textarea with word count, result card with criteria.
- Both are fully covered by a paywall overlay for free users.

| # | Sev | Finding | Where |
|---|---|---|---|
| I1 | **P0** | `/api/ai-tutor`, `/api/grade-essay` and `/api/analyze-progress` check only that the user is logged in, **not their subscription**. Any free account can call paid LLM endpoints directly (cost exposure). The only limit is the AI rate limiter: 30 calls per 15 min per IP. | `server.js:1073, 1183, 1238` |
| I2 | P1 | `/api/grade-answer` trusts `correctAnswer` from the request body, so a client can make any answer "correct". | `server.js:1003-1031` |
| I3 | P1 | The AI tutor accepts client-supplied history with arbitrary roles, which allows prompt-injection by role (a fake `system` turn). | `server.js:1238+` |
| I4 | P1 | A global **10 s request timeout** (`server.js:111`) applies to AI calls too. Essay grading, PDF parsing and tutor answers can exceed it and fail with 408. | `server.js:111` |
| I5 | P1 | Mistakes and the AI-tutor context join `questions(text …)` via `attempts`, but RLS on `questions` only allows admins or bookmarked rows. Question texts likely come back `null`, so the tutor gets empty context. | `MistakesView`, `AiTutorView`, migration 001 |
| I6 | P2 | The essay upgrade button uses `alert()`. | `EssayReviewView.jsx:138` |

## 9. Payments and subscriptions

**There is no payment integration.**

| # | Sev | Finding | Where |
|---|---|---|---|
| S1 | **P1** | Landing FAQ, Pricing and the public offer claim **Payme / Click / Uzum** payments and **automatic activation**. In reality the paid buttons open a personal Telegram chat (`t.me/maxmuraliyev`) and an admin sets the tier by hand. This is a misleading promise, and also a legal one (public offer). | `PricingView.jsx:121`, `translations.js`, Legal offer |
| S2 | P1 | Plan names don't match tiers. The UI sells **Plus** (99,000 per month) and **Pro** (199,000 per 3 months), but the database allows only `free`/`pro`. AdminUsers offers "Plus" (`AdminUsers.jsx:338`), which **fails** the `CHECK` constraint (`001_full_schema.sql:51`). | as cited |
| S3 | P1 | Advertised features that don't exist: "24/7 mentors", "personal mentor", the "1 free simulation" limit, "national leaderboard". The leaderboard component is dead code. | landing, pricing |
| S4 | P2 | The Free-plan button is a no-op (`onClick={() => {}}`, `PricingView.jsx:116`). `paymentComingSoon` is defined and unused. | |
| S5 | P2 | Premium is checked inconsistently on the client. MocksView checks only `subscription_until` (`MocksView.jsx:179`). AI, Essay and Progress also require `tier !== 'free'` (`AiTutorView.jsx:8`, `EssayReviewView.jsx:7`, `ProgressView.jsx:120`). The server checks both. | |
| S6 | P2 | The `transactions` table is never written by the app; only admin analytics reads it for "revenue". | |

## 10. Dashboards, analytics, profiles

- **Student dashboard:**
  - Greeting, streak, live countdown to the exam date, average score out of 189.
  - "Skills radar" is a **static placeholder** (P1, misleading).
  - Recent activity: duplicate React keys (`test_id`) warned in the console.
  - Stats are computed twice, once in the layout and once in the dashboard.
- **Progress (Pro only):**
  - Recharts score history, subject breakdown, AI analysis.
  - **Free users cannot see their own history at all** (P1). A basic history should be free.
- **Profile:**
  - Full name, phone, email (read-only), target university, target score, exam date and time, saved via `update_my_profile`. The avatar is an initial only: the `avatars` storage bucket exists but the profile has no upload.
  - **P0: saving always reports an error.** After a successful `update_my_profile`, the code calls the undefined `onUpdateProfile` (`ProfileView.jsx:84`). That throws, and the catch shows the failure alert, even though the data was saved.
  - 6 inputs whose `<label>` is not linked to them (no `htmlFor`/`id`); 6 tap targets under 24 px on mobile.
- **Admin dashboard:**
  - User totals, today's sign-ups, tests taken, online now (from presence), a 7-day bar chart, recent sign-ups.
  - Other tabs: users (role/tier/suspend), tests and question manager (PDF/AI import, xlsx import/export), QA analytics, reports, notifications, audit log, security (IP blacklist, login logs, live sessions), settings.
  - **Settings "save" is a mock** (P1).
  - Role toggles when the badge is clicked (P2, easy to hit by accident).
  - Large unpaginated queries (P2).
  - Many `alert()`/`confirm()` calls.

## 11. Responsive behaviour

Measured at 1440×900, 834×1112 and 390×844:

- **No horizontal overflow anywhere** (0 px on all captures).
- **Landing, mobile (P1):**
  - The nav collapses to logo + language + CTA with **no menu**, so anchors to features, pricing and FAQ are unreachable.
  - The hero product mockup **scales down into an unreadable strip** (`landing--mobile.jpg`).
  - The page is a very long single column.
- **Workspace, mobile:**
  - A hamburger drawer works.
  - Dashboard stat cards stack well.
  - The header action row (bell + CTA) wraps under the greeting.
  - The fixed full-screen paywall works, but hides navigation.
- **Exam, mobile/tablet:**
  - The 3-column layout collapses: the question map moves into an off-canvas panel and a mobile submit button appears.
  - Small targets remain in the question-number strip and the review modal (1–2 per page).
  - PDF split mode depends on the width at render time (E11).
- **Results:** a single 900 px column works on mobile. The 30-card question review makes a ~8,000 px page with no collapse or pagination.
- **Admin:** desktop-first. Tables become cramped on tablet and mobile. Mobile was captured for the dashboard only; admin is not intended for phones, but nothing prevents it.

## 12. Accessibility, performance, SEO

### Accessibility (Web Interface Guidelines)

| Sev | Finding |
|---|---|
| P1 | **No `aria-*` attributes anywhere**, and no `role="dialog"`/`aria-modal`. Modals and dropdowns have no focus trap, no Esc handling and no focus return. |
| P1 | No `:focus-visible` styles. About 28 `outline: none` rules remove focus indication. |
| P1 | Clickable `div`s: landing FAQ and cards (83 pointer non-buttons), exam options (30), sidebar items. They are not keyboard-operable. |
| P1 | Inputs without associated labels: Profile 6, Essay 3, Custom test 3, Admin users 3, Admin settings 3, Admin security 2. |
| P2 | Icon-only buttons without names: hamburger, sidebar collapse, bell, pause (1–2 per workspace page). |
| P2 | Missing `<h1>`: bookmarks, mistakes, custom test, progress (free), AI tutor (free), exam, review modal, 5 admin tabs. |
| P2 | No `<main>` landmark on login, legal, 404, reset-password and results. |
| P2 | No `prefers-reduced-motion` support. Confetti on results, animated countdown, hover lifts. |
| P2 | `<html lang="uz">` is fixed and is not switched to `ru` when the language changes. |
| P3 | Low-contrast grey helper text (`#94A3B8` on white) is common in cards and the exam footer. |

### Performance (React Best Practices)

| Sev | Finding |
|---|---|
| **P1** | **A single JS chunk of 2,147 KB (615 KB gzip)**, with no route splitting. The guest landing page downloads xlsx, pdfjs-dist and jspdf (admin only), plus recharts, html2canvas and KaTeX. `chunkSizeWarningLimit: 3000` (`vite.config.js:45`) hides the warning. |
| P1 | Render-blocking Google Fonts `@import` inside CSS. CSS is 82 KB. |
| P1 | The logo/favicon/og:image is a 728 KB PNG. |
| P2 | The PWA precaches about 2.1 MB. Manifest icons `pwa-192x192.png`, `pwa-512x512.png`, `favicon.ico`, `apple-touch-icon.png` and `mask-icon.svg` are **missing** from `public/`, so install prompts and icons are broken. |
| P2 | About 1,213 inline style objects are recreated on every render. Layout-level stats are duplicated, and timers re-render the large ExamLayout every second. |
| P2 | Presence `fetch('https://api.ipify.org')` runs on every page load, for every visitor. |

### SEO

| Sev | Finding |
|---|---|
| P1 | Client-side rendering only. The landing page content is invisible without JS. One static `<title>`/description for all routes. |
| P2 | `sitemap.xml` lists only `/`. Legal pages and the Russian version are absent. No `hreflang`. |
| P2 | og:image is the 728 KB logo, not a 1200×630 card. |
| P3 | `robots.txt` is fine. |

## 13. Backend/API and database interactions

See [technical-constraints.md](./technical-constraints.md) for the full contract list. Findings not already listed above:

| # | Sev | Finding |
|---|---|---|
| B1 | **P1** | `/parse-pdf` is mounted **outside `/api`**. In production `vercel.json` rewrites everything except `/api/*` to `index.html`, so the admin PDF import sends its request to the SPA HTML and fails. |
| B2 | P1 | The custom test and practice RPCs (`get_practice_questions`, `generate_random_practice_session`, `create_practice_session`) do not filter by `is_premium`/`is_hidden`/`status`, so draft and premium questions leak into free practice. |
| B3 | P2 | Rate limits are per IP, held in memory when `REDIS_URL` is unset. On Vercel each instance has its own memory, so the limits are weak. |
| B4 | P2 | Admin views run many direct table queries with no pagination (users, attempts, logs). |
| B5 | P2 | Business rules are split three ways: client, Express and SQL RPCs. Examples: DTM points, premium checks, the 75-scale. |

## 14. Bugs and technical debt: consolidated list

### P0: fix before or alongside the redesign

1. A-Level grading always 0, and sessions never recorded (E1)
2. Premium mocks reachable via the `create_exam_session` RPC (E2)
3. Paid AI endpoints callable by free users (I1)
4. Presence channel leaks IP/email/UA of all visitors (A2)
5. Telegram login blocked by the production CSP (A1); verify on production
6. Profile save always shows an error (`ProfileView.jsx:84`)

### P1

7. Payments advertised but not implemented; the Plus tier is impossible in the database (S1, S2, S3)
8. Milliy sertifikat score stored unscaled (E3)
9. Essay feedback never shown; IELTS blend mixes scales (E4)
10. `grade-essay` crash without `essayType` (E5)
11. `/parse-pdf` unreachable in production (B1)
12. `grade-answer` trusts the client's answer key (I2)
13. 10 s timeout kills AI calls (I4)
14. RLS hides question text in Mistakes and the tutor context (I5)
15. Practice RPCs leak premium/draft questions (B2)
16. Landing has no mobile menu, and the hero is unreadable on mobile
17. Results "retry" = "home"; "10-sinf" hard-coded (E6)
18. Static skills radar presented as data
19. Free users have no score history
20. Hidden routes `/mistakes` and `/custom-test`
21. Presence runtime error on every load (A3)
22. Accessibility baseline missing (no ARIA, focus or labels)
23. 2.1 MB single bundle; 728 KB logo; render-blocking fonts
24. Admin settings save is a mock

### P2/P3 debt

- About 80 colours, 23 type sizes, 15 radii, about 1,213 inline styles; no tokens or shared primitives
- Dead code: dark mode, DraggableCalculator, Leaderboard and Analytics sections, `paymentComingSoon`, ResetPasswordView, `processPendingExamSubmit` insert path, unused assets
- `alert()`/`confirm()` used for UX throughout
- Uzbek-only strings in the exam, results, mocks, custom test, legal and 404 pages
- Mojibake "вњ•"; Cyrillic "м" in "rasмий"; fake username in the hero
- Missing PWA icons
- No tests; the README is the Vite template; stray files in the root
- HighlightableText mutates the React DOM; `window.innerWidth` read at render
- Duplicate React keys in recent activity

---

## Assessment

189prep.uz already has a solid functional core:
- a real, server-graded mock exam engine with DTM and Milliy sertifikat rules
- PDF-paper mode, integrity logging, bookmarks and practice
- AI tutor and essay grading
- a capable admin back office for question import and user management

The visual layer is a clean but generic SaaS template. It lacks a design system, accessibility and mobile polish, and it makes promises the product does not keep: automatic payments, a Plus tier, mentors, a leaderboard, a skills radar.

The biggest risks are not visual. They are the P0 integrity, security and cost issues listed above:
- broken A-Level scoring
- the premium bypass
- open paid AI endpoints
- the presence data leak

A redesign that only reskins pages would leave these in place, and would make the gap between claims and behaviour more visible.

## Recommended next steps

1. **Stabilise before restyling (1–2 sprints).**
   - Fix the six P0 items.
   - Align plans with the database: either add `plus` to the `CHECK` constraint and the server checks, or remove it from the UI.
   - Make the payment copy truthful until Payme/Click/Uzum are actually integrated.
   - Move `/parse-pdf` under `/api`, and raise the timeout for AI routes.
2. **Decide the product truth.** Agree which advertised features are real: plans, mentors, leaderboard, radar, free simulation limit. The redesign should only design for real or committed features.
3. **Establish a design system first.**
   - Tokens: colour roles, a type scale with one self-hosted font pair, spacing, radii, elevation, motion with reduced-motion support.
   - Accessible primitives: Button, Input+Label, Select, Card, Modal/Dialog with focus trap, Tabs, Badge, Toast replacing `alert()`, EmptyState, Paywall.
   - Use UI UX Pro Max to choose a direction suited to an exam-prep product for Uzbek students: trustworthy and focused, with clear score semantics.
   - Use Hallmark to avoid template look-alikes.
4. **Architecture enablers.**
   - Route-level `React.lazy` (admin, exam, practice, charts) and replace the logo PNG.
   - Self-host fonts and add the missing PWA icons.
   - Put admin tabs in the URL.
   - Centralise scoring and premium rules in one module, server-authoritative.
   - Add Playwright smoke tests using the existing audit script as a base, so the redesign can be checked for regressions.
5. **Redesign in user-value order:**
   1. Exam arena and results: the core loop, with keyboard/ARIA options, show essay feedback, real retry.
   2. Mocks catalogue.
   3. Dashboard: real data, an honest radar or none, onboarding for exam type and date.
   4. Landing with a mobile menu and a real product image.
   5. Pricing/paywall: non-blocking, with honest checkout.
   6. Progress: a free tier for basic history.
   7. Profile.
   8. Admin last.
6. **Full i18n pass** (uz/ru) on exam, results, mocks and legal pages, with `<html lang>` switching and per-route titles. Consider pre-rendering the landing and legal pages for SEO.
