# 189prep.uz: technical constraints for the redesign

This is what the redesign must keep working, or must change deliberately. Everything here was read from the code (December 2026). Issue IDs refer to [audit.md](./audit.md).

## 1. Stack and build

| Layer | Fact | Constraint |
|---|---|---|
| UI | React 19, Vite 8 SPA, `react-router-dom` 7 | No SSR. SEO pre-rendering would be an addition, not a framework switch, unless that is explicitly decided. |
| Styling | Plain CSS + inline styles. No Tailwind, no CSS-in-JS library. | A token layer (CSS custom properties) can be introduced without new dependencies. Adding a UI kit is a dependency decision to make explicitly. |
| Libraries in use | lucide-react, recharts, katex + react-markdown, html2canvas, jspdf, canvas-confetti, xlsx (installed from `cdn.sheetjs.com`), pdfjs-dist, vite-plugin-pwa | KaTeX rendering (`MathText`) and lucide icons are used everywhere. Keep them, or replace them everywhere. `xlsx` needs `cdn.sheetjs.com` reachable for `npm ci`. |
| Server | Express 5 (`server.js`), exported by `api/index.js` | Runs on Vercel serverless and locally with `node server.js` |
| Hosting | Vercel. `vercel.json` rewrites `/api/(.*)` → `/api/index.js`, everything else → `/index.html`, and sets security headers (CSP). | **Any non-`/api` server route is unreachable in production** (B1: `/parse-pdf`). New third-party origins (fonts, analytics, payments, Telegram) must be added to **both** the `vercel.json` CSP and Helmet in `server.js`. |
| PWA | `vite-plugin-pwa`, auto-update, precache about 2.1 MB | Icons referenced in the manifest are missing from `public/`. Large bundles also bloat the precache. |
| Lint/tests | oxlint; `npm test` (node:test: unit, API against an in-memory Supabase fake, and DB tests that run the migrations on a throwaway local PostgreSQL 16); `tests/e2e/verify_fixes.py` (Playwright, mocked backend) | Run `npm test` before every commit. DB tests need the PostgreSQL 16 binaries at `/usr/lib/postgresql/16/bin` (`PG_BIN` overrides). |
| Bundle | One chunk, 2,147 KB (615 KB gzip). `chunkSizeWarningLimit: 3000`. | Route-level `lazy()` is safe: guards and routes all live in `App.jsx`. |

## 2. Environment variables

| Name | Used by | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | client, server | Required, no default: without it `vite build` and `vite` stop, and a deployed API answers 503 |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | client, server | Publishable key; required, no default |
| `SUPABASE_SECRET_KEY` | server | Service role. Never expose to the client. |
| `TELEGRAM_BOT_TOKEN` | server | HMAC verification of the Telegram login |
| `VITE_TELEGRAM_BOT_USERNAME` | client | Widget `data-telegram-login` |
| `GEMINI_API_KEY` | server | PDF/image parsing, A-Level grading |
| `GROQ_API_KEY` | server | Essay grading, progress analysis, AI tutor |
| `REDIS_URL` | server (`lib/rateLimitStore.js`) | Optional shared rate-limit store; without it the store is in memory, per instance |
| `ALLOWED_ORIGIN` | server | CORS |
| `VITE_API_URL` | client (6 call sites) | API base; empty means same origin |
| `NODE_ENV`, `PORT` | server | |

## 3. API contracts (`server.js`)

All routes except `/api/health` require `Authorization: Bearer <supabase access token>` (`authMiddleware`), except the Telegram login.

| Method and path | Line | Purpose | Notes for redesign |
|---|---|---|---|
| GET `/api/health` | 179 | Health check | |
| POST `/api/auth/telegram` | 219 | Verify widget payload (timing-safe HMAC, at most 24 h old), create or fetch `tg_<id>@t.me`, return a session | Telegram widget must stay embeddable (CSP) |
| POST `/api/auth/log` | 306 | Login log (IP, UA) → `login_logs` | |
| POST `/parse-pdf` | 315 | Admin: Gemini PDF → questions | **Outside `/api`**: broken on Vercel (B1, still open) |
| POST `/api/detect-boxes` | 441 | Admin: detect question regions in images | 20 MB body |
| POST `/api/parse-cropped` | 540 | Admin: parse cropped images | 20 MB body |
| POST `/api/start-exam` | 655 | Check hidden/premium/schedule/suspension; create or resume session | 403 for premium without subscription, 404 for hidden. The RPC enforces the same rules (migration 003). |
| POST `/api/get-exam-questions` | 714 | Session questions **without answers** | The UI must never depend on answers before submit |
| POST `/api/submit-exam` | 804 | `{sessionId, answers}` → server grading (`lib/scoring.js`), saves session and attempts atomically (`finalize_exam_submission`) | Returns `{score, maxScore, correctCount, gradedQuestions}`. Accepted up to 60 s after `expires_at`; a second submit gets 400. Exam and practice sessions both use it; A-Level submits once per paper. |
| POST `/api/start-practice` | 922 | Practice session | |
| POST `/api/check-answer` | 985 | Per-question correctness and explanation (uz/ru) | |
| POST `/api/grade-answer` | 1026 | `{sessionId, questionId, userAnswer}`: re-check one written answer of the caller's **completed** exam against the stored key | Any `correctAnswer` sent by the client is ignored |
| POST `/api/grade-essay` | 1134 | Groq essay grading (`essayType`: onatili / `ielts_*`) | Plus/Pro: unlimited. Free: once per own exam session (send `sessionId`); otherwise 403 `subscription_required`. |
| POST `/api/analyze-progress` | 1258 | Groq progress summary | Plus/Pro only (403 `subscription_required`) |
| POST `/api/ai-tutor` | 1313 | Groq tutor chat | Plus/Pro only. `history` ≤ 50 items, roles user/assistant only. |

Cross-cutting server behaviour:
- **Request timeout:** 10 s by default; 60 s for AI, PDF and exam-submit routes (`LONG_RUNNING_PATHS` in `server.js`, `maxDuration: 60` in `vercel.json`). AI-backed UI must still handle 408 and long waits.
- **Entitlements:** `shared/entitlements.js` `isSubscriptionActive()` is the one rule (tier `plus` or `pro`, `subscription_until` in the future, not suspended), used by the server and every client paywall; `has_active_subscription()` is its SQL twin.
- **Rate limits:** general API 60/min, strict 20 per 10 s, AI 30 per 15 min, keyed by IP. The UI should show friendly 429 states.
- **Body limits:** 100 KB by default, 20 MB for the PDF/image routes.
- **Helmet CSP:** see §8.

## 4. Database (Supabase Postgres)

Schema: `supabase/migrations/001_full_schema.sql` (+ `002`, `003_security_entitlements.sql`, `004_exam_submission.sql`, `005_presence_heartbeat.sql`, `006_subscription_renewals.sql`). **003–006 must be applied before the matching server and client are deployed.** The admin renewal button calls `admin_renew_subscription()` from 006. A proposed, not applied, score-scale migration is in `docs/redesign/proposals/`.

**Tables:**
- **profiles:**
  - `role` (`user`/`admin`)
  - `subscription_tier` **CHECK (`free`,`plus`,`pro`)** (migration 003) and `subscription_until`
  - `is_suspended`, `telegram_id`, `exam_date`, `full_name`, `phone`, `target_score`, `target_university`
- **mock_tests:**
  - `exam_system` ∈ dtm, milliy_sertifikat, sat, ielts, alevel, ap
  - `is_premium`; `is_hidden` (default true)
  - `available_from`/`available_until`
  - `paper_number`, `pdf_url`, `essay_topic`
- **questions:**
  - `options` jsonb, `correct_option_index`, `correct_answer_text`
  - `explanation_uz`/`explanation_ru`
  - `points`, `topic`, `difficulty`, `status`
  - `question_type` ∈ mcq, written, essay, multipart_ab, matching
- **Session and progress:** `test_sessions`, `session_questions`, `attempts`, `bookmarks`, `exam_integrity_events`, `error_reports`
- **Commercial and admin:** `transactions`, `notifications`, `ip_blacklist`, `login_logs`, `admin_audit_logs`
- **View:** `mock_tests_with_unique_users` (attempt counts on mock cards)

**RPCs:**
- `update_my_profile`: users cannot change role or tier through it.
- `create_exam_session`: refuses hidden, premium-without-subscription, out-of-window tests and suspended accounts (migration 003).
- `generate_random_practice_session`, `create_practice_session`, `get_question_metadata`: only questions of tests the caller may access, or already served to them (`can_access_test`, `was_served_question`). `get_practice_questions` still has no premium filter (B2, partly open).
- `finalize_exam_submission` (004): service-role only; completes a session and inserts its attempts in one transaction.
- `touch_presence()` (005): signed-in users record themselves in `user_presence` (admins-only read), at most once per 30 s.
- `check_practice_answer`, `get_question_metadata`.

**RLS facts the UI depends on:**
- `questions` are readable only by admins (since migration 015; before it a bookmark policy exposed them). A plain `attempts → questions(text)` join from the client returns null text (I5). The answer key is never readable by students.
- `test_sessions` has no user INSERT policy. Sessions are created by RPC or server only.
- Profiles: a user reads and updates their own row via the RPC. Admins can read and update all.

**Storage buckets (public read):**
- `mock-test-pdfs`: admin write
- `question-images`: admin write; used by the question manager
- `avatars`: exists, but has no UI

**Realtime:** the public presence channel `global_online` only counts visitors (random key, `{online_at}` payload); it feeds the admin dashboard "online now". Never put user data on it. The Security tab's online list reads `user_presence` (admin-only) instead. Admin views also use `postgres_changes` channels, which respect RLS.

## 5. Client storage keys

| Key | Store | Purpose |
|---|---|---|
| `app_lang` | localStorage | `uz` / `ru` |
| `theme` | localStorage | Dark-mode flag (feature not visible) |
| `admin_activeView` | localStorage | Current admin tab |
| `189prep_goal_<userId>` | localStorage | Personal goal (dashboard/progress) |
| `pending_exam_submit` | localStorage | Offline/pending submit (dead insert path, A8) |
| `exam_progress:<examKey>` / `exam_result:<examKey>` | localStorage | Exam resume and result cache. Cleared by `App.jsx:42-48`. |
| `session_examConfig` | sessionStorage | Required by `/exam` guard |
| `session_examResult` | sessionStorage | Required by `/exam/results` |
| `sb-<project>-auth-token` | localStorage | Supabase session |

Renaming any of these logs users out of in-progress exams or loses their preferences. Migrate deliberately.

## 6. Scoring and business rules (must stay identical)

- **DTM:** points by question position: 1–30 = 1.1, 31–60 = 3.1, 61–90 = 2.1 (max 189). Implemented in `lib/scoring.js` (DTM exams only; practice sessions use each question's own points) and duplicated on the client for display (`ExamLayout.jsx`). Question order is therefore load-bearing.
- **Milliy sertifikat:** score scaled to 75; grade bands (C … A+) shown on results and the certificate. The scaling currently happens on the client only (E3).
- **Multipart A/B:** half credit per correct part (server).
- **Essays:**
  - Ona tili raw /24 → 75 via 75 − (24 − raw)·2.
  - IELTS returns a band.
  - The exam total blends (test + essay)/2.
- **A-Level:** multi-paper with breaks. Each paper is submitted to `/api/submit-exam`; written answers that don't match the key exactly are checked by Gemini on the server. The result is the sum of the paper scores.
- **Exam integrity:** 2 pauses, maximum 5 min each (client); tab-switch events written to `exam_integrity_events`.
- **Premium:** `isSubscriptionActive()` (tier `plus`/`pro`, `subscription_until > now`, not suspended). Plus and Pro currently grant the same access. The server and database are authoritative; client checks are UX only.

## 7. Internationalisation

- `src/translations.js` holds the `uz` and `ru` dictionaries; components also inline `lang === 'uz' ? … : …`.
- The exam, results, mocks fragments, custom test, legal and 404 pages are Uzbek-only.
- `<html lang>` is fixed to `uz`.
- Question content carries `explanation_uz` / `explanation_ru`.
- Any new copy must ship in both languages. Uzbek Latin text must not contain Cyrillic look-alike letters.

## 8. Security headers / CSP

The CSP is set in **two** places, which must stay in sync:
- the `vercel.json` `headers`
- Helmet in `server.js`

`telegram.org` (script) and `oauth.telegram.org` (frame) are allowed in both. `api.ipify.org` is no longer used.

Google Fonts is currently loaded through a CSS `@import`, so `fonts.googleapis.com` and `fonts.gstatic.com` must stay allowed unless fonts are self-hosted. **Any payment provider, analytics or CDN added during the redesign needs CSP entries.**

## 9. Constraints and decisions for the redesign

1. **Preserve every route and guard** listed in `page-inventory.md`, or redirect old URLs. In particular, keep `/legal/*` (referenced by the offer) and `/exam` → `/exam/results`.
2. **Do not move grading or answer keys to the client.** The answer-free question contract is a security property.
3. **Single source for premium, plan and scoring logic.** Plans in the UI must match `profiles.subscription_tier` values (`free`, `plus`, `pro`).
4. **Server timeouts and rate limits** shape AI UX: design loading, timeout and 429 states.
5. **CSP** must be updated for every new origin.
6. **No SSR today.** SEO improvements need pre-rendering or a deliberate framework decision.
7. **Mobile is required** for student pages, including the exam. Admin may stay desktop-first.
8. **Accessibility baseline:** keyboard-operable exam options, labelled forms, dialog semantics, focus-visible, reduced motion.
9. **Performance budget:** split admin (xlsx, pdfjs, jspdf), exam, charts (recharts) and certificate (html2canvas, jspdf) out of the landing bundle; replace the 728 KB logo; self-host fonts.
10. **Copy must reflect reality.** No payment methods, features or tiers that are not implemented. This matters especially in the public offer, which is a legal document.
