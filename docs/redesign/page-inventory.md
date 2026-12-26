# 189prep.uz: page inventory

Each entry covers:
- **Purpose**
- **Functionality** (as implemented)
- **Design problems**
- **Must preserve**
- **UX opportunities**

Screenshots live in [`screenshots/`](./screenshots/) as `<label>--{desktop,tablet,mobile}.jpg`.

> **Signed-in screenshots use mocked data.** Supabase and the AI providers were unreachable from the test sandbox, so the session, profile, mocks, questions and results are fixtures. Layout, copy and client logic are real. Issue IDs (E1, S1, …) refer to [audit.md](./audit.md).

Route table (`src/App.jsx`):

| Route | Guard | Component |
|---|---|---|
| `/` | guests; signed-in users go to `/dashboard` | `LandingPage` |
| `/login` | GuestRoute | `AuthPage` |
| `/reset-password` | none | `ResetPasswordView` |
| `/legal/:type` (`privacy`, `terms`, `offer`; unknown → privacy) | none | `LegalPage` |
| `/dashboard`, `/mocks`, `/bookmarks`, `/progress`, `/ai-tutor`, `/essay-review`, `/profile`, `/pricing`, `/mistakes`, `/custom-test` | PrivateRoute | `WorkspaceLayout` + view |
| `/exam` | ExamRoute (needs `sessionStorage.session_examConfig`, else `/mocks`) | `ExamLayout` |
| `/exam/results` | needs `session_examResult` | `ScoreReportModal` page |
| `/practice` | needs in-memory `practiceConfig` | `PracticeLayout` |
| `/admin` | AdminRoute (non-admin → `/404`) | `AdminLayout` (9 internal tabs) |
| `/404`, `*` | none | `NotFoundPage` |

---

## Public

### Landing `/`
Screenshots: `landing`, `landing-faq-open`, `landing-lang-menu`.

- **Purpose:** marketing and acquisition for DTM, Milliy sertifikat, SAT, IELTS and A-Level prep.
- **Functionality:**
  - Sticky navbar: logo, anchor links, uz/ru switch, CTA.
  - Hero with a badge, H1 and two CTAs, plus a hand-coded exam-UI mockup.
  - Six feature cards, four subject cards ("Testni boshlash"), three pricing cards, FAQ accordion, footer.
  - All start buttons go to `/login`.
- **Design problems:**
  - No mobile menu.
  - The hero mockup becomes an unreadable strip on mobile.
  - The mockup is fake UI showing a real-looking username.
  - 83 clickable non-buttons: FAQ and cards are `div`s.
  - Buttons fall back to Arial.
  - ~~Pricing and FAQ claim Payme/Click/Uzum and automatic activation (S1).~~ Resolved: the FAQ now describes the manual Telegram payment.
  - ~~The Plus plan doesn't exist in the data (S2).~~ Resolved: migration 003 allows `plus`.
  - Dead Leaderboard and Analytics sections.
  - Cyrillic "м" typo.
  - Generic SaaS look.
- **Must preserve:**
  - uz/ru switch persisted in `localStorage.app_lang`.
  - Routing to login.
  - Legal links in the footer.
  - The FAQ content, with truthful payment copy.
  - The exam-system list.
- **UX opportunities:**
  - A real product screenshot or video.
  - Subject CTAs that carry the chosen subject through login.
  - Social proof only if it is real.
  - A mobile menu.
  - Pre-rendering for SEO.
  - A pricing table that matches the actual tiers.

### Login `/login`
Screenshot: `login`.

- **Purpose:** sign in or sign up.
- **Functionality:**
  - Google OAuth button (Supabase).
  - Telegram Login Widget, verified by `/api/auth/telegram`.
  - Links to the legal pages.
  - Redirects signed-in users away.
- **Design problems:**
  - No `<main>`.
  - The Telegram widget is an iframe with a fixed style and doesn't fit the design.
  - It is likely blocked by the CSP in production (A1).
  - Nothing tells the user what happens after sign-in.
- **Must preserve:**
  - Both providers.
  - The Telegram HMAC flow and its `tg_<id>@t.me` account mapping.
  - Consent to the legal terms.
- **UX opportunities:**
  - A short value reminder.
  - Onboarding right after the first sign-in: exam system, target, date.
  - Clear error states, e.g. Telegram failed or popup blocked.

### Reset password `/reset-password`
Screenshot: `reset-password`.

- **Purpose:** set a new password from an email link.
- **Functionality:** a two-field form calling `supabase.auth.updateUser`.
- **Design problems:**
  - Vestigial: there are no password accounts.
  - Unlabelled inputs, an icon button with no name, small targets.
- **Must preserve:** nothing user-facing, unless email/password login is planned.
- **UX opportunities:** remove it, or keep it only if email login is introduced.

### Legal `/legal/privacy|terms|offer`
Screenshots: `legal-privacy`, `legal-offer`.

- **Purpose:** privacy policy, terms of use, public offer (legally binding).
- **Functionality:** static long-form text; an unknown type falls back to privacy.
- **Design problems:**
  - No `<main>`.
  - Partly Uzbek-only.
  - The offer describes payment and activation flows that don't exist (S1).
  - No table of contents.
- **Must preserve:** all three documents and their URLs (they are referenced by the footer and login).
- **UX opportunities:**
  - Table of contents with anchors.
  - "Last updated" date.
  - Russian versions.
  - Print styles.

### 404 `/404`
Screenshot: `not-found`.

- **Purpose:** catch-all.
- **Functionality:** message plus a link home. Also used for non-admins on `/admin`.
- **Design problems:** no `<main>`; Uzbek-only.
- **Must preserve:** the catch-all, and the admin-denial behaviour.
- **UX opportunities:** links to dashboard and mocks when signed in.

---

## Student workspace (`WorkspaceLayout`)

Shell:
- Sidebar: Bosh sahifa, Mocklar, Eslatmalar, Progress, AI ustoz, AI Esse; at the bottom Profil, language, Chiqish.
- Collapses on desktop; drawer on mobile (`free-dashboard-menu-open`).
- Notifications bell with dropdown.
- **Not in nav:** Pricing, Mistakes, Custom test.

Shell problems:
- Icon buttons without names.
- Dark-mode code is dead.
- Paywall overlays cover the shell.

### Dashboard `/dashboard`
Screenshot: `free-dashboard`.

- **Purpose:** daily home: motivation and next action.
- **Functionality:**
  - Greeting.
  - "Mock test ishlash" CTA.
  - Bell.
  - Streak (days).
  - Live countdown to the exam date: profile value, else hard-coded 2026-08-01.
  - Average score out of 189.
  - "Ko'nikmalar radari".
  - Recent activity (last attempts, with score and relative time).
- **Design problems:**
  - The radar is a static decorative pentagon.
  - Duplicate keys in recent activity.
  - The "/189" average is wrong for non-DTM systems.
  - The bottom half is empty.
  - Bell and CTA wrap awkwardly on mobile.
- **Must preserve:** streak, countdown, average, recent activity, quick start.
- **UX opportunities:**
  - Real per-topic mastery from `attempts`.
  - A "continue where you left off" card for an unfinished exam.
  - A recommended next mock.
  - Per-exam-system score scales.
  - An onboarding checklist.

### Mocks `/mocks`
Screenshots: `free-mocks`, `pro-mocks`.

- **Purpose:** catalogue of mock exams.
- **Functionality:**
  - Filter by exam system and subject.
  - Cards show title, subject, question count, minutes, attempt count (from `mock_tests_with_unique_users`), solved status and score.
  - Premium lock, scheduled availability (`available_from`/`until`), closed state.
  - A-Level is shown as one virtual card that opens `ALevelConfigModal`.
  - Start: `create_exam_session` / `/api/start-exam` → `/exam`.
- **Design problems:**
  - The premium check uses only `subscription_until` (S5).
  - Hard-coded Uzbek fragments ("ta odam yechgan", "da ochiladi", "Yopilgan", "min", "savol").
  - The solved score shows the raw Milliy value (E3).
  - Long lists have no search, sort or pagination.
- **Must preserve:**
  - Every filter.
  - Lock, schedule and closed states.
  - The A-Level paper picker.
  - Attempt counts and solved status.
  - The server-side start checks.
- **UX opportunities:**
  - Group by exam system.
  - A clear pre-exam sheet: duration, rules, pause policy, integrity notice.
  - Previous attempts per mock.
  - A free/premium legend.

### Bookmarks `/bookmarks` ("Eslatmalar")
Screenshot: `free-bookmarks`.

- **Purpose:** review saved questions.
- **Functionality:** lists bookmarked questions (read through `/api/learning/bookmarks`, without keys); remove; start practice from the bookmarks.
- **Design problems:** no `<h1>`; minimal empty state.
- **Must preserve:** list, remove, practice from bookmarks.
- **UX opportunities:** filter by subject or topic; show the answer and explanation inline; spaced-repetition prompts.

### Mistakes `/mistakes` (hidden route)
Screenshot: `free-mistakes`.

- **Purpose:** review wrongly answered questions.
- **Functionality:** reads incorrect `attempts` joined with `questions`; practice from mistakes.
- **Design problems:**
  - Unreachable from navigation.
  - Question text is likely null because of RLS (I5).
  - No `<h1>`.
- **Must preserve:** the feature, once the data access is fixed.
- **UX opportunities:** merge with Bookmarks into a "Review" hub with tabs (Saved / Mistakes / Custom).

### Custom test `/custom-test` (hidden route)
Screenshot: `free-custom-test`.

- **Purpose:** build a practice set by subject, topic and count.
- **Functionality:** form → `generate_random_practice_session` → `/practice`.
- **Design problems:**
  - Unreachable from navigation.
  - 3 unlabelled inputs, small targets.
  - Uzbek-only.
  - Ignores premium and hidden questions (B2).
- **Must preserve:** generation by subject, topic and count.
- **UX opportunities:** part of the Review hub; presets ("10 weakest-topic questions").

### Practice `/practice`
Not captured: it needs in-memory config.

- **Purpose:** untimed practice with instant feedback.
- **Functionality:**
  - `create_practice_session` / `/api/start-practice`.
  - `/api/check-answer` per question returns correctness and explanation (uz/ru).
  - Bookmarks panel.
- **Design problems:**
  - Lost on refresh.
  - Mojibake close button (E7).
  - Clickable `div` options.
- **Must preserve:** instant check, explanations, bookmarks.
- **UX opportunities:** persist the session; keyboard answering; show progress through the set.

### Progress `/progress`
Screenshots: `free-progress` (paywall), `pro-progress`.

- **Purpose:** score trends and AI analysis.
- **Functionality:**
  - Pro: recharts history, subject breakdown, `/api/analyze-progress` AI summary.
  - Free: full-screen paywall.
- **Design problems:**
  - Free users see none of their own history.
  - The paywall hides the shell.
  - Unlabelled inputs (Pro filters).
- **Must preserve:** charts, subject breakdown, AI analysis for Pro.
- **UX opportunities:** basic history free with AI insight as the upsell; inline paywall instead of a blocking one.

### AI ustoz `/ai-tutor`
Screenshots: `free-ai-tutor`, `pro-ai-tutor`.

- **Purpose:** chat tutor.
- **Functionality:**
  - Chat with suggested prompts, Markdown and KaTeX replies.
  - Context from recent attempts.
  - `/api/ai-tutor` (Groq).
  - Paywalled on the client only (I1).
- **Design problems:**
  - Full-screen paywall.
  - Context likely empty (I5).
  - Unnamed buttons.
  - No conversation persistence.
- **Must preserve:** chat, Markdown and maths rendering, attempt context, uz/ru.
- **UX opportunities:**
  - "Explain this question" entry points from results and mistakes.
  - Saved threads.
  - Streaming responses.
  - A visible usage limit.

### AI Esse `/essay-review`
Screenshots: `free-essay-review`, `pro-essay-review`.

- **Purpose:** AI essay grading (Ona tili out of 24 → 75; IELTS band).
- **Functionality:**
  - Essay type, topic, text with word count.
  - `/api/grade-essay`.
  - Result with score and criteria feedback.
- **Design problems:**
  - 3 unlabelled inputs.
  - The free-plan upgrade button is `alert()` (I6).
  - The 10 s timeout risk (I4).
- **Must preserve:** both rubrics, the score mapping, criteria feedback.
- **UX opportunities:**
  - Autosave drafts.
  - Rubric explained before writing.
  - History of graded essays.
  - Inline highlights.

### Pricing `/pricing`
Screenshot: `free-pricing`.

- **Purpose:** upgrade.
- **Functionality:**
  - Three plans: Free, Plus 99k/month, Pro 199k/3 months.
  - The Free button is a no-op.
  - Paid buttons open `t.me/maxmuraliyev`.
- **Design problems:**
  - Not in the sidebar.
  - ~~The claimed payment methods don't exist (S1).~~ Resolved: the info cards describe the Telegram payment and manual activation.
  - ~~The Plus tier is impossible in the data (S2).~~ Resolved (migration 003). Plus and Pro grant the same access.
  - Features are not implemented (S3).
- **Must preserve:** prices (if still current) and the manual Telegram purchase path until checkout exists.
- **UX opportunities:**
  - Truthful plan matrix.
  - Show the current plan and expiry.
  - A real checkout (Payme/Click/Uzum) with automatic tier update and `transactions` rows.

### Profile `/profile`
Screenshot: `free-profile`.

- **Purpose:** account settings.
- **Functionality:**
  - Full name, phone, email (read-only), target university/faculty, target score, exam date and time.
  - Initial-letter avatar (no upload, although an `avatars` bucket exists).
  - Plan status.
  - Sign out.
  - Admin-only "toggleAdminPro" button.
  - Password reset button.
- **Design problems:**
  - ~~**Save always shows an error** (`ProfileView.jsx:84`).~~ Resolved: success shows "Ma'lumotlar saqlandi!" and updates the app state; errors get specific messages.
  - 6 inputs with visually present but unlinked labels, and 6 small targets.
  - The password reset is meaningless.
  - The admin self-grant is exposed in the student UI.
- **Must preserve:** profile fields via `update_my_profile` (name, phone, target university, target score), exam date (drives the dashboard countdown).
- **UX opportunities:**
  - Inline validation and success toast.
  - Show linked providers (Google/Telegram).
  - Subscription management.
  - Data export and account deletion.

---

## Exam arena

### Exam `/exam`
Screenshots: `exam-question`, `exam-written-question`, `exam-review-modal`, `guard-exam-direct`.

- **Purpose:** timed mock exam under real conditions.
- **Functionality:**
  - Header: subject plus a hard-coded "| 10-sinf".
  - Numbered progress strip with % complete.
  - Question card: type badge, bookmark, MCQ/written/multipart/matching answers, KaTeX.
  - Previous/next.
  - Right panel: countdown, pause (2×, 5 min), legend, question grid.
  - "Imtihonni yakunlash" opens the review modal, then submits.
  - Left nav: Exam, error report, Bookmark.
  - Integrity footer and tab-switch logging.
  - Progress persisted for resume.
  - PDF split mode when `pdf_url` is set.
  - A-Level multi-paper flow with a break between papers.
  - Essay section graded by AI.
- **Design problems:**
  - Options are clickable `div`s with no keyboard support.
  - No `<h1>`.
  - Mojibake close icon.
  - `alert()`.
  - Uzbek-only.
  - The PDF layout uses `window.innerWidth`.
  - "Texnik yordam" is not a link.
  - Small targets in the strip.
  - ~~A-Level scoring is broken (E1).~~ Resolved: each paper is graded and saved by `/api/submit-exam`.
- **Must preserve:**
  - Server-issued sessions without answers.
  - Timer and pause rules.
  - Question grid states.
  - Bookmarks and error reports.
  - Written and multipart answers.
  - PDF mode.
  - Integrity logging.
  - Resume.
  - Review-before-submit.
  - Server grading and DTM/Milliy scoring.
- **UX opportunities:**
  - Keyboard shortcuts (1–4/A–D, ←/→, B to bookmark).
  - Radio semantics.
  - Server-synced timer.
  - Calm, distraction-free styling.
  - Flag-for-review distinct from bookmark.
  - Unanswered warning in the review modal.

### Results `/exam/results`
Screenshot: `exam-results`.

- **Purpose:** score report and review.
- **Functionality:**
  - Grade badge (Milliy band), title, subject, time.
  - Score ring (/75 or /189).
  - Correct count, accuracy, level.
  - "Qayta topshirish", "Bosh sahifa", "Sertifikatni ko'rish" (certificate modal → PNG via html2canvas).
  - Per-question review with your answer vs the correct one, and all/wrong/correct filter.
  - Confetti.
- **Design problems:**
  - Retry and home do the same thing.
  - Essay feedback is never shown (E4).
  - Very long page (30+ cards, ~8,000 px).
  - No `<main>`.
  - Confetti ignores reduced motion.
  - Score scale confusion (E3).
- **Must preserve:** score, accuracy, level, certificate, per-question review with filters, explanations.
- **UX opportunities:**
  - Topic breakdown.
  - "Practice these mistakes" and "Ask AI about this" actions.
  - Collapsible review.
  - Share card.
  - Comparison with the previous attempt.

---

## Admin `/admin` (single URL, 9 tabs)

Screenshots: `admin-dashboard`, `admin-foydalanuvchilar`, `admin-testlar`, `admin-analitika`, `admin-hisobotlar`, `admin-xabarnomalar`, `admin-audit`, `admin-xavfsizlik`, `admin-sozlamalar`.

| Tab | Purpose and functionality | Problems | Must preserve |
|---|---|---|---|
| Boshqaruv paneli | Totals, today's sign-ups, tests taken, online now (presence), 7-day activity bars, recent sign-ups | Bars show percentages, not counts; online count comes from presence (now user IDs only, A2 resolved) | KPIs, activity, recent users |
| Foydalanuvchilar | Search, list users, change tier/role/expiry, suspend | "Plus" option violates the database CHECK (S2); role toggles when the badge is clicked; unpaginated; 3 unlabelled inputs | Tier/expiry management, suspend, role |
| Testlar | Mock CRUD (system, subject, premium, hidden, schedule, paper, PDF upload, essay topic) and question manager (manual edit, PDF/image AI import via `/parse-pdf`, `/api/detect-boxes`, `/api/parse-cropped`, xlsx import/export, bulk select/delete) | `/parse-pdf` broken in production (B1); heavy libraries in the main bundle; large component | All authoring and import paths |
| Analitika (QA) | Question quality stats, revenue from `transactions` | Revenue is always empty (S6); no `<h1>` | Question QA metrics |
| Hisobotlar | User error reports (`error_reports`) with status | No `<h1>` | Triage workflow |
| Xabarnomalar | Send notifications to users | No `<h1>` | Broadcast and targeted send |
| Audit jurnali | `admin_audit_logs` viewer | Unpaginated; unlabelled filter | Audit trail |
| Xavfsizlik | IP blacklist, login logs, live sessions from presence | Live sessions now show details from the latest login log ("oxirgi kirish") instead of presence data; guests show as "Mehmon"; 2 unlabelled inputs | Blacklist, login logs |
| Sozlamalar | Platform settings form | **Save is a mock**; 3 unlabelled inputs | Decide which settings are real |

Admin-wide:
- No deep links: the active tab is kept only in `localStorage.admin_activeView`.
- `alert()`/`confirm()` used everywhere.
- Desktop-only layout.
- **UX opportunity:** URL-based tabs, data tables with pagination/sorting, toast and confirm dialogs, an audit entry for every privileged action (including tier grants).
