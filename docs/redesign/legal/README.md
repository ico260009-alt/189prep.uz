# Legal document drafts: for review, not published

These drafts are **not** used by the site. The live text in `src/pages/LegalPage/LegalPage.jsx` has not changed. Publishing means replacing those strings, and it needs your approval after legal review.

| File | Document |
|---|---|
| [ommaviy-oferta.uz.md](./ommaviy-oferta.uz.md) | Public offer (Uzbek) |
| [publichnaya-oferta.ru.md](./publichnaya-oferta.ru.md) | Public offer (Russian) |
| [maxfiylik-siyosati.uz.md](./maxfiylik-siyosati.uz.md) | Privacy policy (Uzbek) |
| [politika-konfidencialnosti.ru.md](./politika-konfidencialnosti.ru.md) | Privacy policy (Russian) |

The Terms of Use are not revised: they say nothing about payment or data processing. The live site has no Russian legal text at all, so the Russian drafts are new.

## What changed compared with the live text, and why

| Live text | Draft | Basis in the code |
|---|---|---|
| Payment "through Click, Payme" | Manual payment via Telegram @maxmuraliyev, then manual activation by an admin | No payment integration exists. Activation is done in Admin → Users. |
| Service "activates immediately after payment"; "the system delivers it automatically" | Admin activates after checking the payment; activation time is a placeholder | Same |
| Generic "paid services, tests, monthly subscriptions" | Free, Pro 1 month and Pro 3 months, with identical features; prices refer to the Pricing page | `src/data/plans.js` |
| — | Term runs from the activation date; no automatic renewal or charge | `planExpiry()` counts from the day the admin saves; nothing renews. |
| — | Results, including Milliy scores, are estimates; no guarantee of admission, grant or benefits | Approved decisions 2 and 3 |
| Privacy: third parties "e.g. payment systems, **delivery services**" | Named processors: Supabase, Vercel, Google Sign-In, Telegram Login, Groq, Google Gemini, Google Fonts, with the data each receives | `server.js` AI calls, `AuthPage.jsx`, `index.css` font import, Vercel `api/` |
| Privacy: card transactions via payment systems | No card data is collected; payment happens outside the platform | Same |
| — | Login log (IP address, user agent), last-seen time, admin access, localStorage contents | `login_logs`, `user_presence` (migration 005), admin views, `localStorage` keys |
| "Encryption and secure servers" | HTTPS, per-user row-level security, answer keys and service keys kept server-side | Migrations 003–005, `server.js` |

## Placeholders you or counsel must fill (nothing invented)

1. Seller/operator identity: legal name or full name, form, INN (STIR), address, bank details.
2. Payment method(s) and what proof of payment is required.
3. Activation time after payment is confirmed.
4. Renewal semantics: the new term starts from activation or from the current expiry. The admin screen currently counts from the day of saving.
5. Refund policy. The live "non-refundable except as required by law" sentence is quoted for counsel, not adopted.
6. Compensation for outages, and the effect of a suspension on a paid subscription.
7. Limits of liability.
8. **Retention periods** for each data category. None exist today, and nothing is deleted automatically.
9. The Supabase project region, plus a legal check of Uzbekistan's personal-data localisation and cross-border transfer requirements: Supabase, Vercel and the AI providers may store or process data outside Uzbekistan.
10. Whether marketing messages are sent at all. The live policy says they are; the code sends none.
11. Response time for data-subject requests. Account deletion is by request only: there is no self-service delete.
12. How users are told about policy changes.
13. A contact email, if one exists.
14. Whether the platform uses any analytics or advertising cookies. None were found in the code; please confirm.
