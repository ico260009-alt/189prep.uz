# Responsive design

Viewports: desktop 1440×900, tablet 820×1180, phone 390×844 (Playwright, Chromium).
Screenshots: `screenshots/*-{desktop,tablet,mobile}.jpg`.

## MilliyMock public pages

| Check | Result |
| --- | --- |
| Horizontal overflow (`scrollWidth > innerWidth`) | None on any of the 10 pages at any viewport |
| Navigation on phones | Collapses to a menu button with the UZ/RU switch visible |
| Product mockups | Desktop screenshots scaled down; unreadable on a 390 px phone |
| Console errors | Only the blocked analytics beacon and blocked API host of this test environment |
| Mobile meta | `viewport-fit=cover` and `interactive-widget=resizes-content`, with a comment that the in-app math keyboard must stay above the native keyboard; bottom tab bar padded with `safe-area-inset` |
| Exam screen on phones | Not observable. Testimonial: "you can solve comfortably from a phone" (Stated) |

## 189Prep exam screen (before)

Phone layout already exists: the question grid is a drawer (`exam__side`, toggled by
"Savollar"), tools collapse to icons. Gaps: no save indicator, the pause and timer
share one row, and no `interactive-widget` viewport hint for written answers.

## Recommendations

- **P2** Add `interactive-widget=resizes-content` so the on-screen keyboard does not
  cover written-answer inputs.
- **P1** Keep the countdown and save state visible on phones; keep touch targets
  at least 44 px in the question grid.
- Verified by the 189Prep Playwright suite at 390 px (see the final report).
