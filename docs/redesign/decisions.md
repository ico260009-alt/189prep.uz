# 189prep.uz: outstanding issues and decisions before the redesign

December 2026. This follows the fixes recorded in [audit.md §15](./audit.md#15-resolution-status-pre-redesign-fixes-december-2026). Nothing has been deployed.

Each item below separates three things:
- **Done:** implemented, tested and committed.
- **Needs your decision:** a legal or business choice. Nothing has been changed for these.
- **Blocked by external configuration:** settings in Vercel, Supabase or BotFather that cannot be checked from the code.

The decision report is the last section, [Decision report](#decision-report). The outcome of the five decisions you approved is in [Approved decisions: outcome](#approved-decisions-outcome-december-2026). Sections 1–6 below describe the situation before that work.

---

## 1. Legal public offer

**Status:** proposal only. `src/pages/LegalPage/LegalPage.jsx` has **not** been changed.

### Current wording that does not match how the service works

The public offer (`PUBLIC_OFFER`, Uzbek only) says:

| § | Current text | Problem |
|---|---|---|
| 3 | "Xaridor sayt orqali o'ziga kerakli xizmat (ta'rif)ni tanlab, **to'lov sahifasiga o'tadi** va jarayonni tasdiqlaydi." | There is no payment page. "Sotib olish" opens a Telegram chat with @maxmuraliyev. |
| 4 | "To'lov usullari: **Click, Payme** kabi elektron to'lov tizimlari orqali amalga oshiriladi." | Click and Payme are not integrated. Payment is arranged in Telegram. |
| 4 | "Xizmat to'lov tasdiqlanganidan so'ng **darhol faollashadi**." | Activation is manual: an admin sets the plan in the admin panel. It is not immediate. |
| 5 | "**Tizim avtomatik ravishda** xaridorga xizmatni yetkazib beradi." | Delivery is not automatic; it waits for the manual activation. |

These related texts also need checking by whoever reviews the offer. I have not changed them either.
- **Privacy policy §2:** "To'lov tizimlari orqali amalga oshirilgan tranzaksiyalar". In practice the admin receives payment confirmations (receipts or screenshots) in Telegram.
- **Privacy policy:** it does not mention:
  - Telegram or Google sign-in data;
  - that essay texts and tutor messages are sent to AI providers (Groq, Google Gemini);
  - hosting and processing by Supabase and Vercel.
- **Legal pages exist in Uzbek only**, while the app is bilingual (uz/ru).

### Proposed wording (draft for legal review)

This is a factual description of how the service works today. It is not legal advice. Text in **[brackets]** is a business decision for you.

> **3. Buyurtmani rasmiylashtirish tartibi**
> Xaridor saytdagi «Narxlar» sahifasida kerakli ta'rifni tanlaydi va «Sotib olish» tugmasi orqali Sotuvchining rasmiy Telegram akkaunti ([@maxmuraliyev]) bilan bog'lanadi. Buyurtma Xaridor to'lovni amalga oshirib, Sotuvchi to'lovni tasdiqlaganidan so'ng rasmiylashtirilgan hisoblanadi.
>
> **4. Narxlar va to'lov tartibi**
> - Xizmatlarning narxlari saytda ochiq e'lon qilinadi.
> - Saytda onlayn to'lov tizimi hozircha ulanmagan. To'lov usuli va rekvizitlar Xaridorga Sotuvchi tomonidan Telegram orqali ma'lum qilinadi ([masalan: bank kartasiga o'tkazma]).
> - Xaridor to'lovni tasdiqlovchi hujjatni (chek yoki skrinshot) Sotuvchiga Telegram orqali yuboradi.
>
> **5. Xizmat ko'rsatish tartibi**
> Xizmatlar onlayn tarzda taqdim etiladi. Ta'rif Sotuvchi to'lovni tasdiqlaganidan so'ng Sotuvchi tomonidan qo'lda faollashtiriladi, odatda [24 soat] ichida. Obuna muddati faollashtirilgan kundan boshlab hisoblanadi.

§1, §2 and §6–§11 need no change for this issue. §6 (refunds) and §11 (offer accepted on payment) are already consistent with manual payment.

Russian translation of the same draft, if a Russian offer is published:

> **3.** Покупатель выбирает тариф на странице «Тарифы» и через кнопку «Купить» связывается с официальным Telegram-аккаунтом Продавца ([@maxmuraliyev]). Заказ считается оформленным после оплаты Покупателем и подтверждения оплаты Продавцом.
> **4.** Цены публикуются на сайте. Онлайн-оплата на сайте пока не подключена. Способ оплаты и реквизиты Продавец сообщает Покупателю в Telegram ([например: перевод на банковскую карту]). Покупатель отправляет Продавцу подтверждение оплаты (чек или скриншот) в Telegram.
> **5.** Услуги предоставляются онлайн. Тариф активируется Продавцом вручную после подтверждения оплаты, как правило в течение [24 часов]. Срок подписки отсчитывается с даты активации.

**Needs your decision:**
- approve the wording, or have it reviewed by a lawyer;
- fill in the payment method and the activation time;
- decide whether to publish a Russian offer.

Once approved, the change is a text-only edit of `PUBLIC_OFFER`, and I would add the offer page to the payment-copy regression test.

---

## 2. Milliy sertifikat scoring

**Status:** investigated, and the migration was trial-run locally. **Not applied:** it changes how results are stored and displayed.

### How the official score works

- The National Certificate result is on a **75-point scale computed with the Rasch model** (item-response theory), not a linear percentage.
- The certificate grade bands are A+ 70+, A 65–69.9, B+ 60–64.9, B 55–59.9, C+ 50–54.9 and C 46–49.9. Below 46 no certificate is issued.

Sources:
- [UZBMB: National certificate exam results announcement (gov.uz)](https://gov.uz/en/uzbmb/news/view/141243)
- [infoedu.uz: Rasch model and new rules](https://infoedu.uz/endi-milliy-sertifikat-test-natijalari-xalqaro-metodika-rash-modeli-asosida-hisoblanadi)
- [anhor.uz: score system](https://anhor.uz/uzl/yangiliklar/milliy-sertifikat-abituriyentlar-ball-tizimi)

The way certificate grades convert to university-entrance points differs between secondary sources. Check it against the agency's own publication before the product claims anything about entrance points.

A true Rasch score needs item difficulties calibrated on a large population of real candidates. 189prep does not have that calibration, so **no score computed by the platform can be the official score.** The honest option is a clearly labelled **estimate**.

### What the code does today

| Where | Behaviour |
|---|---|
| Server (`/api/submit-exam`) | Stores `test_sessions.score` = **raw points** (sum of question points, essay excluded). |
| Results page (`ExamLayout.jsx`) | Shows `raw / max × 75` (linear), then blends in the Ona tili essay as `(test75 + essay75) / 2`. This value is only kept in the browser's result cache. |
| Grade badge (MocksView, results) | Thresholds 93 / 86 / 80 / 73 / 66 / 61 % of the maximum. These equal the official 70 / 65 / 60 / 55 / 50 / 46 out of 75, so the band mapping is consistent with the official cut-offs. |
| Mocks list, dashboard, progress, admin reports | Show the stored **raw** value, so a student who saw "52.5 / 75" sees "28 ball" later. |

The essay blend is also an assumption: the real exam's written part and its weighting are not documented in the code.

### How historical results are preserved

The proposal never modifies `test_sessions.score`; it keeps meaning "raw points earned". It adds nullable columns that say how to display a score.

| Column | Meaning |
|---|---|
| `max_score` | Raw maximum of the auto-graded part. |
| `scaled_score` | Value to display, for example 0–75. |
| `score_scale` | `'raw'` or `'milliy75_linear'`. |
| `score_source` | `'submit'` for new rows, `'backfill_current_questions'` for old ones. |

- **Old Milliy sessions** are backfilled, and marked as reconstructed. Their maximum is computed from the test's *current* questions, so a test edited after the session gives an approximate value.
- **New sessions** would get the fields at submission (server change: `finalize_exam_submission` takes `max_score` and `scaled_score`).
- **Readers** use a `test_session_display_scores` view (`coalesce(scaled_score, score)`). Old rows, other exam systems and old clients keep working unchanged.

The proposed SQL is in [proposals/007_session_score_scale.proposed.sql](./proposals/007_session_score_scale.proposed.sql), deliberately outside `supabase/migrations/`. It was run on a local copy of the schema (migrations 001–005) with sample sessions:

| Check | Result |
|---|---|
| Raw `score` of every row is identical before and after | Pass |
| Milliy sessions scaled correctly (28/40 → 52.5; 40/40 → 75); the essay question is excluded from the maximum | Pass |
| DTM and other sessions untouched; abandoned sessions untouched | Pass |
| Running it twice changes nothing (idempotent) | Pass |
| Students still see only their own rows through the view (RLS via `security_invoker`) | Pass |
| The documented rollback drops only the added objects | Pass |

### Needs your decision

1. **Label:** show the platform's 75-point value as an *estimate* ("taxminiy ball"), which I recommend? It should not be presented as the official certificate score.
2. **Method:** keep linear scaling (simple and transparent), or invest in an approximate Rasch calibration. That needs enough attempts per question and a statistician.
3. **Essay:** keep the 50/50 blend of test and essay for Ona tili, show them separately, or use a documented official weighting.
4. **Backfill:** apply the backfill to historical sessions (marked as reconstructed), or scale only new sessions.

**After approval:**
- move the file into `supabase/migrations/`;
- extend `finalize_exam_submission` and `/api/submit-exam`;
- switch the mocks list, dashboard, progress and admin reports to the view;
- add the trial checks to `tests/db/`.

---

## 3. Advertised features

**Status:** inventory complete. No copy changed: what to offer is a business decision.

The claims appear in **two copies** of the plan cards, which must stay in sync: `src/data/translations.js` (landing page pricing, uz and ru) and `src/pages/Workspace/views/PricingView.jsx` (in-app pricing, uz and ru). `LeaderboardSection`, `AnalyticsSection` and the `TESTIMONIALS` data (`src/data/mockExamData.js`, with fake leaderboard rows) are **not rendered anywhere**; they are dead code.

| Plan | Claim (uz) | What exists | Assessment |
|---|---|---|---|
| Free | "1 ta to'liq Milliy Sertifikat (C1) simulyatsiyasi" | Free users can take **every non-premium mock, unlimited times**. No "1 simulation" limit exists. The free/premium split is the admin's per-test `is_premium` flag. | Misleading in the other direction (understates). |
| Free | "Matniy mantiq va o'qish bo'limi namunalari" | Depends on published content; not verifiable in code. | Content check needed. |
| Free | "Umumiy 189 ballik hisoblash tizimi" | DTM 189-point scoring is implemented. | True. |
| Free | "**Respublika reytingida ishtirok etish**" | **No leaderboard.** The only leaderboard component uses hard-coded fake data and is not rendered. | **Not implemented.** |
| Plus | "Cheksiz Milliy Sertifikat C1 simulyatsiyalari" | Premium mocks are unlocked for Plus/Pro; there is no attempt limit. | True, if premium Milliy mocks are published. |
| Plus | "Barcha savollar uchun ekspert tahlillari va izohlari" | Questions have `explanation_uz/ru` fields, shown in results and practice, to **free users too**. | "Barcha" and "ekspert" depend on content; not a Plus-only feature. |
| Plus | "Mavzular bo'yicha maxsus mashq rejimi" | Practice and custom-test modes exist (`/practice`, `/custom-test`); not paywalled; `/custom-test` is not in the navigation. | Exists, but not Plus-only. |
| Plus | "AI shaxsiy o'quv rejasi va zaifliklar tahlili" | `/api/analyze-progress` gives an AI summary of results on the Progress page (Plus/Pro). There is no stored study plan. | Partly true ("analysis" yes, "plan" no). |
| Plus | "**24/7 ustozlar ko'magi**" | No support or mentor feature. Only the admin's personal Telegram. | **Not implemented.** |
| Pro | "3 oylik barcha fanlar (O'zbek tili, Math, Tarix, Ingliz tili)" | Access is identical to Plus; subject coverage depends on content. | Duration true; coverage is a content check. |
| Pro | "Haqiqiy DTM 189 ball to'liq blok testlari" | DTM block tests and scoring exist. "Haqiqiy" (real or official) suggests official questions. | Wording risk. |
| Pro | "Sertifikat simulyatori + Yozma ish (esse) tahlili" | Essay grading exists; it is also in Plus, and free users get one in-exam grading per exam. | True, but not Pro-only. |
| Pro | "**Shaxsiy mentor va haftalik o'sish hisoboti**" | No mentor feature, no weekly report (no scheduled jobs or email). | **Not implemented.** |
| Pro | "**100% imtiyoz kafolati yo'riqnomasi**" | No such guide exists. | **Not implemented, and a guarantee claim.** |
| Landing | Hero: "Rasmiy C1 daraja (100% imtiyoz) … shaxsiy o'quv rejasi"; features: "…har bir daqiqangizni **aniq natijaga** aylantiradi" (ru: "**гарантированный** результат"); pricing subtitle: "C1 darajaga **kafolatli** tayyorlaning" (ru: "**с гарантией**") | — | Outcome guarantees cannot be backed by the product. |

### Recommendations

| Claim | Recommendation | If you want to implement it instead |
|---|---|---|
| Republic leaderboard | **Remove** the claim now. | Medium effort: a ranking view over `test_sessions`, an opt-in flag on profiles, display names. **Needs a privacy decision**: publishing names and scores requires consent and a privacy-policy update. |
| 24/7 mentor support | **Replace** with a promise you can keep, for example "Telegram orqali savollarga javob ([ish vaqtida])". | Staffing, not software. |
| Personal mentor and weekly report | **Remove**. | Weekly report: medium effort (scheduled job plus email or Telegram bot message). Mentor: staffing. |
| "100% imtiyoz kafolati" and the "kafolat / гарантия / гарантированный" wording | **Remove**. Outcome guarantees are the highest legal risk on the page. | — |
| "1 ta to'liq simulyatsiya" (free) | Make it true either way: **reword** to "Bepul mock testlar" (matches today), or implement a limit. | Small effort: a count of completed non-premium exam sessions in `create_exam_session`. That is a business decision about the free tier. |
| AI study plan | **Reword** to "AI natijalar tahlili" (what exists). | Medium: persist a generated plan per user. |
| Explanations, topic practice | Keep, but don't list them as Plus-only unless they get gated (see item 4). | — |

**Needs your decision:** which claims to remove or reword, and which features (if any) to build. Once decided, the copy change touches both copies of the plans and the ru translations, and I would extend the copy regression test in `tests/unit/client-fixes.test.js` to cover the removed claims.

---

## 4. Plus vs Pro

**Status:** proposals only. No entitlements were changed.

### Today

| | Free | Plus (99,000 / 1 month) | Pro (199,000 / 3 months) |
|---|---|---|---|
| Non-premium mocks, practice, explanations | Yes | Yes | Yes |
| Premium mocks (`is_premium`) | No | Yes | Yes |
| AI tutor (`/api/ai-tutor`) | No | Yes | Yes |
| Essay review page (`/api/grade-essay` outside an exam) | No | Yes | Yes |
| Essay inside a mock exam | Once per exam session | Yes | Yes |
| Progress page and AI analysis | No | Yes | Yes |

Plus and Pro are **the same entitlements** (one rule, `isSubscriptionActive()`). Pro is in effect the same plan bought for 3 months at about 66,000 a month.

### Options (proposals; the quotas are placeholders for you to set)

**Option A: one paid tier, two durations (no new features, recommended for now).**
- Present the plans honestly as "Premium: 1 month" and "Premium: 3 months (save about 33 %)".
- Keep `plus` and `pro` in the database for compatibility, but treat them identically. This is what the code already does.
- **Change needed:** copy only (both plan lists, uz/ru).

**Option B: distinct entitlements built from features that already exist.**

| Feature | Plus (proposal) | Pro (proposal) |
|---|---|---|
| Premium mocks | Yes | Yes |
| Progress page and AI analysis | Yes | Yes |
| AI tutor | **[N] messages per day** | Unlimited (fair use) |
| Essay review page | **[N] essays per month** | Unlimited (fair use) |
| Premium mocks of all exam systems | **[only Milliy sertifikat?]** | All (DTM, Milliy, SAT, IELTS, A-Level) |

Anything beyond this list (mentors, reports, guides) would be a new feature: see item 3.

### Required changes for option B

| Layer | Change |
|---|---|
| Database | Migration: an `entitlements` table (`tier`, `feature`, `quota`, `period`) or a SQL function `has_entitlement(feature)`. An `ai_usage (user_id, feature, period_start, count)` table with an atomic increment-and-check RPC, the same pattern as the essay claim. `can_access_test()` gains an exam-system check if premium access differs by exam system. |
| Server | Replace `requirePaidSubscription` with `requireEntitlement('ai_tutor')` and similar, checking and incrementing quotas; return 429/403 with `code: 'quota_exceeded'`. |
| Shared | `shared/entitlements.js`: an `ENTITLEMENTS` map and `hasEntitlement(profile, feature)`, so client and server stay in one source. |
| Client | The four paywalled views use `hasEntitlement(user, feature)`; show the remaining quota; the pricing cards are generated from the same map so copy cannot drift from code. |
| Admin | AdminUsers already sets `plus`/`pro`; add a usage column. |
| Tests | Entitlement matrix per tier (unit, API, DB), quota exhaustion and reset. |

**Needs your decision:** option A or B. For B, the quotas and which exam systems each tier includes.

---

## 5. Private live channels

**Status: done** (implemented and verified). An optional extra hardening step needs Supabase dashboard access and your approval.

### Problem

`global_online` is a public realtime channel: anyone with the publishable key can join it. After the first round of fixes, its payload had no email, IP or user agent, but each signed-in tab still used its **user ID** as the presence key and in the payload, so anyone could list the user IDs of everyone online.

### Implemented design (commit "Presence: stop publishing user IDs on the public channel")

1. **Counting visitors:** the public channel stays, but each tab joins with a random key (`v-…`) and publishes only `{ online_at }`. Nothing identifies the user. The admin dashboard's "online now" count (all visitors, guests included) still works.
2. **Knowing who is online:** signed-in tabs call a new `touch_presence()` database function about once a minute while the tab is visible (`src/lib/presence.js`).
   - It records `(user_id, last_seen_at)` in a new `user_presence` table (migration `005_presence_heartbeat.sql`).
   - RLS is forced and only admins can read the table.
   - Nobody can write it directly, the function writes at most once per 30 s per user, and suspended accounts are not recorded.
   - The admin Security page lists users seen in the last 2 minutes and joins the details from admin-only tables.
3. **No dashboard change is needed.** If migration 005 is not applied, the heartbeat fails quietly (one console warning) and the admin list stays empty; nothing else breaks.

Verification:

| Check | Result |
|---|---|
| DB tests (`tests/db/presence.test.js`, 8): users can record themselves; anonymous users cannot call or read; students cannot read presence (not even their own) or write or fake rows; admins see everyone; 30 s write throttle; suspended users not recorded; cascade on user deletion | Pass |
| `user_presence` added to the "anonymous users cannot read private tables" check | Pass (anon has no privilege at all) |
| Unit tests: payload is only a timestamp; keys are random; heartbeat fires on its interval, stops on cleanup, skips guests and hidden tabs, warns once on failure | Pass |
| Browser (realtime WebSocket captured): the `track` payload is `{online_at}` only; the user's ID, email, name and user agent appear nowhere on the socket; the `touch_presence` call is made; the admin list renders a user from `user_presence` with details | Pass |

Behaviour changes to be aware of:
- The admin Security list now shows **signed-in users only**, not guests.
- The dashboard count still includes guests.

### Optional extra hardening: Realtime Authorization (needs approval, not implemented)

The remaining public-channel risk is low: anyone can join and inflate or observe the anonymous *count*. To restrict the channel to signed-in users:

1. **Supabase Dashboard → Realtime → Settings:** turn off **"Allow public access"**, so only private channels are allowed.
2. **SQL policies on `realtime.messages`**, for example:
   ```sql
   create policy "signed-in users read online presence" on realtime.messages
     for select to authenticated
     using (realtime.topic() = 'global_online' and realtime.messages.extension = 'presence');
   create policy "signed-in users track online presence" on realtime.messages
     for insert to authenticated
     with check (realtime.topic() = 'global_online' and realtime.messages.extension = 'presence');
   ```
3. **Client:** `supabase.channel('global_online', { config: { private: true, presence: { key } } })`, joined only when signed in.

Why it is not implemented:
- Guests could no longer be counted.
- Turning off public access affects **every** channel in the project, including the admin `postgres_changes` channels. These would have to be checked on a staging project.
- `realtime.messages` policies cannot be exercised in the local test database. Setting `private: true` before the dashboard and SQL are in place would break presence.

**Needs your decision:** whether guest counting matters, and whether to test this on a staging Supabase project.

---

## 6. Dependencies

**Status: done** for the 10 advisories with semver-compatible fixes, including both critical ones (commit "Update locked dependency versions to fix security advisories"). The remaining 4 are low severity and need a major upgrade, so they are left for a decision.

### Advisories (production dependencies, before the update)

| Package (installed) | Severity | Reached through | Advisory in this app | Fixed in |
|---|---|---|---|---|
| `proxy-addr` 2.0.7 | **Critical** | Express (`trust proxy` is set to 1) | IP spoofing via IPv4-mapped IPv6 trust subnet ([GHSA-jqcg-44mw-7w3h](https://github.com/advisories/GHSA-jqcg-44mw-7w3h)). `req.ip` feeds rate limits, the IP blacklist and login logs. | 2.0.8 |
| `shell-quote` 1.8.4 | **Critical** | `concurrently` (local `npm run dev` only, not deployed) | Command injection in `quote()` ([GHSA-pqg4-j6r4-53mv](https://github.com/advisories/GHSA-pqg4-j6r4-53mv)); quadratic `parse()` ([GHSA-395f-4hp3-45gv](https://github.com/advisories/GHSA-395f-4hp3-45gv)). No production exposure: `concurrently` only starts the two dev servers with fixed arguments. | 1.12.0 (via `concurrently` 10.1.0) |
| `body-parser` 2.3.0 | High | `express.json()` | DoS via trailing bytes after a compressed body ([GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828)). | 2.4.0 |
| `compression` 1.8.1 | High | `app.use(compression())` | Memory leak on premature response close ([GHSA-vc2v-76pw-4v95](https://github.com/advisories/GHSA-vc2v-76pw-4v95)). | 1.8.2 |
| `ip-address` 10.2.0 | High | `express-rate-limit` (IPv6 key generation) | Several SSRF and classification issues and two DoS issues. Here only the rate-limit key derivation is affected. | 10.7.7 |
| `dompurify` 3.4.12 | High | `jspdf` (PDF export) | XSS and template-bypass issues in specific modes. jspdf is not fed untrusted HTML here; low practical exposure. | 3.5.1 |
| `react-router` / `-dom` 7.18.2 | High / moderate | Client router | Most advisories concern SSR or framework mode, which this SPA does not use. The client-side ReDoS in `matchPath` and the open-redirect fix still apply. | 7.18.8 |
| `qs` 6.15.3 | Moderate | Express query parsing | DoS issues ([GHSA-4mjr-xmp4-gh2g](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g) and others). | 6.17.2 |
| `katex` 0.17.0 / 0.16.47, `rehype-katex`, `remark-math`, `micromark-extension-math` | Low ×4 | `katex`: math rendering in `MathText` (every exam, practice and results page). `rehype-katex` and `remark-math` are **installed but not imported anywhere in `src/`**. | Prototype pollution that *already exists* can bypass KaTeX trust settings ([GHSA-238p-pmpm-9mq7](https://github.com/advisories/GHSA-238p-pmpm-9mq7)). Needs a prior pollution bug to matter. | `katex` 0.19.x: **semver-major**. npm's suggested fix *downgrades* `remark-math` to 3.x and `rehype-katex` to 1.x, which is wrong for this codebase. |

### What was done, and the regression plan used

- `npm audit fix` was run **without** `--force`. Only `package-lock.json` changed; no range in `package.json` changed, so no major upgrade happened.
- The plan was executed in a separate worktree before the change was applied:

| Step | Result |
|---|---|
| `npm ci` from the new lockfile | OK |
| `npm audit --omit=dev` | 14 → **4** (all low, KaTeX) |
| `npm test` (unit, API with Express and body parsing, DB) | 139 / 139 |
| `npx vite build` | OK |
| Playwright checks (`tests/e2e/verify_fixes.py`: routing, profile, presence, admin, pricing, A-Level exam) | 26 / 26 |
| `server.js` module load with the new Express chain | OK |

Not covered by the automated checks; please check them on a preview deployment before production:
- gzip responses from Vercel;
- real Supabase and AI provider calls;
- PDF export (`jspdf`/`dompurify`);
- rate limiting behind Vercel's proxy.

To revert, revert that single commit.

### Remaining (needs your decision)

- **KaTeX (4 × low):**
  - `rehype-katex` and `remark-math` are unused, so removing them from `package.json` clears three of the four advisories with no code change.
  - `katex` itself needs 0.19 (a major change). `MathText` renders math on every exam, practice and results page.
  - Recommended: remove the two unused packages and upgrade `katex` at the start of the redesign, with screenshot comparison of math-heavy questions (fractions, matrices, `\text`, Cyrillic inside formulas) on the exam, practice and results pages.
- **Dev-only advisories** (`npm audit` without `--omit=dev`): `glob`/`minimatch` (moderate) through `vite-plugin-pwa`. Fixing needs `vite-plugin-pwa` 1.x (breaking). Build-time only, so low priority; do it together with the PWA icon fix from the audit.

---

## 7. Telegram production configuration

**Status: blocked by external configuration.** None of this can be checked from the repository. No secret values are recorded here.

### How the login works (relevant for the checks)

1. The login page draws its own "Continue with Telegram" button (`src/pages/AuthPage/TelegramButton.jsx`, the same `.btn` as Google's). It loads `https://telegram.org/js/telegram-widget.js?22` and, on click, opens Telegram's official login popup with `Telegram.Login.auth({ bot_id })`. The numeric bot id comes from `GET /api/auth/telegram/config` (the public part of `TELEGRAM_BOT_TOKEN` before the colon). Since December 2026 the embedded widget iframe (fixed blue pill) is no longer used, so `VITE_TELEGRAM_BOT_USERNAME` is no longer read.
2. Telegram shows the widget **only on the domain linked to that bot** in BotFather.
3. The signed payload goes to `POST /api/auth/telegram`. The server verifies it with `TELEGRAM_BOT_TOKEN`; the token must belong to the **same bot** as the username.
4. The server signs the user in as `tg_<telegram id>@t.me`, with a password derived from `SUPABASE_SECRET_KEY` (HMAC). It creates the user on first login.

### Vercel environment variables (Production)

| Variable | Kind | Must be | Notes |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Secret, server | The token of the login bot | If it is missing, every login returns 500 "Server configuration error". A token from a different bot gives "Invalid Telegram signature" for everyone. |
| `VITE_TELEGRAM_BOT_USERNAME` | Public, build time | The bot's username **without `@`** | Baked in at build time (`VITE_`), so **redeploy** after changing it. If it is missing, the widget uses `placeholder_bot` and cannot work. |
| `SUPABASE_SECRET_KEY` | Secret, server | The project's service-role (secret) key | Also derives Telegram users' passwords. **Rotating it locks out every existing Telegram user**: their sign-in fails and re-creation fails with "already registered". Rotation needs a migration step first (reset those users' passwords with the new key). |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Public | The production project | The server's per-login client uses them. |
| `ALLOWED_ORIGIN` | Config | Includes `https://189prep.uz` (comma-separated list) | CORS for API calls. |

Each variable should exist for the **Production** environment only, or have separate test values for Preview.

### BotFather

1. `/setdomain` → choose the login bot → `189prep.uz`. Use the exact host users open; if `www.189prep.uz` is served too, make one redirect to the other.
2. Check that the bot's username equals `VITE_TELEGRAM_BOT_USERNAME`.
3. Preview deployments (`*.vercel.app`) cannot use the production bot, because a bot has one domain. Use a **separate test bot** with its own token and username in the Preview environment if Telegram login must work there.

### Supabase

- **Authentication → Providers → Email** must be **enabled**, because Telegram users sign in with email and password behind the scenes. Telegram users are created already confirmed. Since e-mail registration was added, **Confirm email** must be **on**: see [auth-registration.md](./auth-registration.md).

### Checks that don't expose secrets

1. **Bot token and username match:** in your own terminal (not in chat or CI logs), run `curl https://api.telegram.org/bot<TOKEN>/getMe`. The `username` in the reply must equal `VITE_TELEGRAM_BOT_USERNAME`.
2. **The server has the token:** `curl -X POST https://189prep.uz/api/auth/telegram -H 'Content-Type: application/json' -d '{}'` should return **400** "Invalid Telegram payload". A **500** means `TELEGRAM_BOT_TOKEN` is missing. This writes one failed entry (`missing_fields`) to the login logs.
3. **CSP:** the response headers of `https://189prep.uz/` must contain `https://telegram.org` in `script-src` and `https://oauth.telegram.org` in `frame-src`.
4. **End to end:** log in with Telegram on the production domain. In Admin → Xavfsizlik the login log should show success. Failures show a reason (`invalid_signature`, `expired_auth`, `create_user_failed`) without any secret.

---

## Renewal policy (approved December 2026)

**Status:** implemented and tested. Migration `006_subscription_renewals.sql` is **not applied**. Nothing deployed.

### Rules

| Situation when the admin processes the payment | New term starts | Example (1 month) |
|---|---|---|
| Active Pro (or legacy Plus): expiry later than now | At the current expiry | Active until 31 Jan 15:00 → until 28 Feb 15:00 |
| Expired | Now (when the admin processes it) | Expired 1 Nov, renewed 17 Dec 14:00 → until 17 Jan 14:00 |
| Never subscribed | Now (activation) | Same as expired |

- **Calendar months, not 30 or 90 days.** The day of the month is kept. It is clamped to the last day of a shorter month: 31 January + 1 month = 28 or 29 February. 30 November + 3 months = 28 February.
- **Tashkent time.** Month arithmetic runs in Asia/Tashkent (UTC+5, no daylight saving). A renewal processed at 01:00 on 1 May in Tashkent counts from 1 May, not from 30 April UTC. The result does not depend on the database session's time zone.
- **Boundary.** An expiry exactly equal to "now" counts as expired, the same rule as access checks (`expiry > now`).
- **Suspension** does not shorten a paid term. A suspended user with time left is extended from their expiry; suspension still blocks access separately.
- **Legacy Plus** is extended the same way and stored as `pro` from then on.

### Implementation

| Part | What it does |
|---|---|
| `supabase/migrations/006_subscription_renewals.sql` | `admin_renew_subscription(user, months, request_id, allow_recent)`: admin-only, `SECURITY DEFINER`. It locks the profile row, applies the rules, writes the `subscription_renewals` ledger (previous tier and expiry, basis, start, new expiry, admin, time) and updates the profile in one transaction. The ledger is readable by admins only. Nobody can write it directly. |
| Duplicate protection | Each renewal carries a request id generated when the admin opens the user. A double click or a network retry re-sends the same id, and the database returns the first result without extending again. A **different** renewal of the same user within 10 minutes is refused until the admin confirms. Two admins renewing at once are serialised by the row lock. The button also ignores clicks while a save is in flight. |
| `shared/subscriptionRenewal.js` | The same rule in JavaScript. It is used for the admin preview and the plan expiry, and is tested to match the SQL to the millisecond. |
| Admin → Users → user → "Obunani Boshqarish" | No action is preselected, so saving never renews by accident. The choices are "Pro — 1 oy", "Pro — 3 oy", "Bepul ta'rifga o'tkazish" and "Muddatni qo'lda tuzatish". Renewals show the computed new expiry before saving. A manual correction sets "valid through the end of that day, Tashkent time". Dates are shown in Tashkent time. |

Manual correction and downgrade to Free still write the profile directly, as before, and are not recorded in the ledger. They are for fixing mistakes and compensation, not for payments.

### Tests

- Unit (`tests/unit/subscription-renewal.test.js`, 15 tests): active, legacy Plus, suspended, expired and new subscriptions; the expiry boundary; month lengths, leap year, year end, end-of-month clamping and Tashkent day boundaries; the admin screen wiring. Four of these fail against the previous code: it used JavaScript `setMonth`, which turns 31 January + 1 month into 3 March.
- Database (`tests/db/renewal.test.js`, 11 tests), against migrations 001–006: the same three cases plus legacy Plus; the same request id applied once; a request id can't be reused for another user or term; the 10-minute confirmation; only 1 or 3 months accepted; students and anonymous users cannot renew, read or write the ledger; SQL and JS agree on the boundary dates; independence from the session time zone.
- Browser (`tests/e2e/verify_fixes.py`, 5 checks): nothing preselected; the preview extends from the expiry with clamping; a double click sends one request; the request carries a request id; the 10-minute confirmation retries with the same id.

### Before deploying

Apply migration 006 together with 003–005. Without it, the admin renewal button returns "function not found". Existing subscriptions are not changed by the migration.

---

## Approved decisions: outcome (December 2026)

You approved five decisions. Nothing has been deployed. No migration has been applied, no legal document published and no stored exam result changed.

| # | Decision | Done | Evidence |
|---|---|---|---|
| 1 | Legal documents reflect manual Telegram payment; privacy policy discloses processors | Drafts for review in [legal/](./legal/README.md): uz and ru public offer, uz and ru privacy policy, plus a change table and 13 placeholders. `LegalPage.jsx` is unchanged. | Every disclosure checked against the code (AI request payloads, auth providers, tables, localStorage keys) |
| 2 | Milliy shown as estimates; raw scores preserved; no migration or backfill | Results page, certificate and mocks list relabelled. The fabricated percentile is removed. List certificate no longer shows raw points as "x / 75". Methodology and limitations in [milliy-estimation-methodology.md](./milliy-estimation-methodology.md). | 4 new unit tests (3 fail on the old code); stored data untouched |
| 3 | Remove the misleading claims | 24/7 mentor, personal mentor, weekly report, leaderboard, guarantee / "100% imtiyoz" and "1 free simulation" wording removed. The unrendered Leaderboard and Analytics pages and the unused fake leaderboard and testimonial data were deleted. | Unit test scans `src` (admin excluded) for each claim |
| 4 | Option A: Free, Pro 1 month, Pro 3 months, identical features | Single source `src/data/plans.js`, used by the landing page, the in-app pricing page and the admin plan picker. Legacy `plus` users keep access and are shown as "Pro (eski Plus)". No DB change: both durations store tier `pro`. | 6 unit tests; prices 99,000 UZS (1 month) and 199,000 UZS (3 months), confirmed by you |
| 5 | Remove `rehype-katex` and `remark-math`; defer the KaTeX major | Removed; 23 transitive packages gone. Production advisories 4 → 1 (low, `katex` itself). | Tests, build and browser checks green |

Commits: `73764f4` (dependencies), `1d2add8` (plans and claims), `e16d16a` (Milliy labels), `8105142` (documents).

Regression: `npm test` 154/154 (unit, API, local Postgres), `vite build` OK, browser checks 26/26.

### Found while doing this

- **Milliy essay blend mixes scales.** The results page averages the 75-point test estimate with the essay graded out of **24**. A perfect paper shows 49.5 (band C). The value is display-only and never stored. The fix depends on the essay weight, which is your decision: see the methodology §3.
- **Other unverified marketing claims**, not in the approved list and left unchanged:
  - "shaxsiy o'quv rejasi" / "персональная траектория" (hero and features);
  - "DTM … mezonlariga 100% mos" / "100% соответствие";
  - FAQ "100% mos ravishda … ekspertlar";
  - the features card "A+/A Daraja = 100% Maksimal Ball", which equates C1 with 86%+;
  - the "C1 DARAJA — OLTIN SERTIFIKAT" badge on non-Milliy results.

---

## Decision report

### Resolved (implemented, tested, committed)

| # | Item | Evidence |
|---|---|---|
| 5 | User IDs no longer published on the public presence channel. Admin "who is online" comes from an admin-only table (migration 005). | 8 new DB tests, 7 new unit tests, 4 new browser checks; full suite 139/139, browser 26/26 |
| 6 | 10 of 14 production advisories fixed, **including both critical ones**, by a lockfile-only update | Regression plan executed: tests 139/139, build OK, browser 26/26 |
| 2 | Milliy methodology investigated; backward-compatible migration designed and trial-run (not applied) | 3 trial checks pass: raw scores untouched, idempotent, rollback clean |
| 1, 3, 4, 7 | Investigation and documentation complete | This document |
| 3, 4, 6 | Approved decisions implemented: claims removed, Free / Pro 1 month / Pro 3 months, unused packages removed | [Approved decisions: outcome](#approved-decisions-outcome-december-2026) |
| 1, 2 | Legal drafts and Milliy methodology ready for review; Milliy labelled as estimates | Same |
| — | Renewal policy: active subscriptions extend from expiry, calendar months, duplicate-safe (migration 006, not applied) | [Renewal policy](#renewal-policy-approved-december-2026); 15 unit, 11 DB and 5 browser tests |

### Requires your approval (nothing changed)

Prices were confirmed: 99,000 UZS for 1 month and 199,000 UZS for 3 months. The renewal policy was approved and implemented: see [Renewal policy](#renewal-policy-approved-december-2026).

1. **Legal drafts:** review with counsel and fill the 13 placeholders in [legal/README.md](./legal/README.md). These include the seller's identity, refunds, retention periods and the data-localisation check. Then approve publishing, which replaces the strings in `LegalPage.jsx`.
2. **Milliy:**
   - approve the linear estimate;
   - choose the essay weight, which fixes the scale-mixing defect;
   - approve proposal 007 for new sessions;
   - separately, decide whether to backfill history;
   - keep or simplify the certificate image.
3. **Remaining marketing claims** listed under "Found while doing this" above.
4. **Optional:** normalise legacy `plus` rows to `pro` in the database. This is not needed for access.
5. **Realtime Authorization** (item 5): optional.
6. **KaTeX 0.19 upgrade** (last low advisory) and `vite-plugin-pwa` 1.x: at the start of the redesign, with visual checks.

### Blocked by external configuration

| What | Where | Who |
|---|---|---|
| Apply migrations **003, 004, 005, 006** (staging first; production may differ from `001`) | Supabase SQL editor or CLI | You or the DB owner |
| `TELEGRAM_BOT_TOKEN`, `VITE_TELEGRAM_BOT_USERNAME`, `SUPABASE_SECRET_KEY`, `ALLOWED_ORIGIN` set for Production | Vercel → Project → Settings → Environment Variables | You |
| Bot domain `/setdomain` → `189prep.uz`; username matches | BotFather | Bot owner |
| Email provider enabled | Supabase → Authentication → Providers | You |
| Realtime "Allow public access" (only if item 5's optional step is approved) | Supabase → Realtime → Settings | You |
| Manual checks of the dependency update on a preview deployment | Vercel preview | You or me, once a preview exists |

### Found during this work, not fixed (out of scope)

- `AdminSecurity.jsx`: adding or removing a blacklisted IP calls an undefined `loadBlacklist()`. The change is saved, and the realtime subscription refreshes the list, but after a successful **add** the admin sees the error alert "Xatolik yoki IP allaqachon mavjud"; a **remove** throws an unhandled ReferenceError. This is a one-line fix whenever admin views are touched.

## Workspace: the dashboard board (December 2026)

The signed-in home page takes the language of the sign-in showcase and the landing page:

- **The board.** The greeting sits on the dark board with the coral glow. Today's main action and the score scale are laid on it as paper cards at slight angles and dealt in once on arrival (reduced motion: no movement).
- **Outline numeral.** Behind the cards: the days left to a fixed exam date, or 189 when there is none. Hidden on phones, where it would sit behind the greeting. The same number is written in the lead line ("DTM imtihonigacha 75 kun"), so the numeral never carries information alone.
- **Score scale.** The last result on a 0 to maximum ruler (189 for DTM), with marks for the target and for a better earlier result. The digits roll up from zero (the landing Odometer, now `src/components/ui/Odometer.jsx`). The goal card below no longer repeats the last and best results when the scale shows them.
- **Segments.** Today's set shows one slot per question, like the landing score bar; each recent exam has a short bar of its maximum.
- **Every workspace page.** A faint exam-paper grid behind the top of the page, as in the landing warm-up, and a coral marker on the current menu item.

All figures come from `GET /api/learning/summary` and the completed exams; nothing is invented. Screenshots: `screenshots/dashboard-board--*.png`.
