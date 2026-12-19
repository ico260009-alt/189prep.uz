# MilliyMock: overview

Sources and confidence labels: [evidence-and-limitations.md](evidence-and-limitations.md).

## Product

| Aspect | Finding | Confidence |
| --- | --- | --- |
| Positioning | "Milliy sertifikat testlari platformasi": mock tests for Uzbekistan's National Certificate exam, plus AI essay checking | Observed |
| Subjects on the site | Matematika, Tarix, Ona tili, Fizika, Biologiya (route keys `math`, `history`, `motherTongue`, `physics`, `biology`) | Observed + Inferred (bundle) |
| Languages | Uzbek and Russian UI (UZ/RU switch; full RU translation strings ship in the bundle) | Observed |
| Pricing model | Coins ("tanga"), not a subscription: 2 coins = 1 premium test or 1 AI essay check; first essay check free; coins never expire; charged when a test starts or an essay is sent | Stated (`/platforma`) |
| Certificate | Downloadable result certificate at ≥ 46 %. Before a test, the student must enter first, last and father's name "printed on the certificate" | Stated + Inferred (bundle `testPage.profile*`) |
| Registration | Phone number confirmed via a Telegram bot, or e-mail; first/last/father's name, password | Observed |
| Community | Telegram channel, Telegram support | Observed |
| Courses | "In development" | Observed |

## Technology (client side)

| Aspect | Finding | Confidence |
| --- | --- | --- |
| Framework | Vue 3 single-page app built with Vite, Tailwind-style utility classes | Inferred (REA fingerprint) |
| API | Separate host `api.milliymock.uz` | Observed (network) |
| Analytics | Cloudflare Web Analytics beacon | Observed (network) |
| Maths | KaTeX in the test, explanation and bank pages; an on-screen math input for free answers | Inferred (bundle) |
| Attempt model | Server-side attempts: `user-test-attempt/start-test`, `/resume`, `/submit`, `/get-results`, `/get-user-attempts`; exam URL `/test?testId=…&attemptId=…` | Inferred (bundle endpoint names) |

## Client route map (REA, 38 routes)

Public: `/`, `/platforma`, `/fikrlar`, `/essay-tekshirish`, `/natijalar`, `/kurslar`,
`/oferta`, `/maxfiylik`, `/math`, `/tarix`, `/fizika`, `/biologiya`, `/ona-tili`,
`/login`, `/register`, `/verify-phone`, `/complete-profile`.

Signed in: `/dashboard`, `/testlar`, `/testlar/:subject`, `/test` (exam),
`/explanation` (per-question review), `/result-exam`, `/result-exam/essay/:id`,
`/natijalarim` (my results), `/natijalarim/insho/:id`, `/statistika`,
`/savollar-banki`, `/savollar-banki/:subject`, `/savollar-banki/:subject/statistika`,
`/savollar-banki/sessiya/:id`, `/essay`, `/ai-tekshiruv`, `/tanga`, `/payment/result`,
`/kurslarim`, `/sozlamalar`, `/yordam`, `/community`.

## Main user workflow (as described by the site)

1. Register with a phone number (one minute, no card).
2. Choose a subject and a variant. Free tests cost no coins.
3. Solve in exam mode: "the timer starts, your answers are saved; until time runs out you
   can go back and correct them" (*Stated*).
4. See the analysis: correct answer and explanation for every question (*Stated*).

## Assessment

MilliyMock is a focused product: one exam family (Milliy sertifikat), five subjects, a
polished exam mode with server-side attempts, pause, and per-question explanations, and
a strong essay-feedback feature. 189Prep covers more exam systems (DTM, Milliy, A-Level,
SAT, IELTS, AP) but its exam engine kept answers and the timer on the device only. That
is the gap the implementation work addresses.
