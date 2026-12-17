# Milliy sertifikat: proposed score estimation methodology

**Status:** proposal for your approval. Only the labelling (section 5) is implemented. The migration in [proposals/007_session_score_scale.proposed.sql](./proposals/007_session_score_scale.proposed.sql) is **not applied**, and no historical record has been changed or backfilled.

## 1. What the official score is

- UZBMB reports National Certificate results on a **75-point scale computed with the Rasch model**, a form of item-response theory.
- In a Rasch model, a candidate's score depends on **which** questions they answered correctly and on how difficult those questions proved to be for **the whole population of candidates** sitting that exam.
- Certificate grades are bands on that scale: A+ 70+, A 65–69.9, B+ 60–64.9, B 55–59.9, C+ 50–54.9, C 46–49.9. Below 46 no certificate is issued.

Sources are listed in [decisions.md §2](./decisions.md#2-milliy-sertifikat-scoring).

189prep cannot reproduce this. It has no calibrated item difficulties, and its candidates are a small, self-selected group. **Any number the platform shows is an estimate, not an official score.**

## 2. Proposed estimate

### Step 1. Raw score

This is unchanged from today: the server stores it, and it is never modified.

```
raw      = sum of points for correctly answered auto-graded questions
raw_max  = sum of points of all auto-graded questions in the paper (essay excluded)
```

### Step 2. Linear estimate on the 75-point scale

This is what the results page computes today.

```
test_estimate = round(raw / raw_max × 75, 1)
```

### Step 3. Grade band

Take the official cut-offs and apply them to `test_estimate`: A+ ≥ 70, A ≥ 65, B+ ≥ 60, B ≥ 55, C+ ≥ 50, C ≥ 46.

The current code uses 93 / 86 / 80 / 73 / 66 / 61 % of the maximum. These are the same cut-offs to within rounding; for example, 70/75 = 93.3 %.

### Step 4. Essay (Ona tili), proposed

The AI grader returns the essay out of **24** points. The essay should be converted to the same scale before it is combined.

```
essay_75       = essay / 24 × 75
final_estimate = (1 − w) × test_estimate + w × essay_75
```

You need to choose the weight `w`. Two possible bases:

- **w = 0.5:** today's intent.
- **The essay's share of the paper's total points:** this needs the official paper structure, which is not in the code.

### Step 5. Storage, once you approve

New sessions store `max_score`, `scaled_score` and `score_scale = 'milliy75_linear'` next to the unchanged raw `score`, as in proposal 007. Historical sessions get those fields only if you approve the backfill. Backfilled rows are marked `score_source = 'backfill_current_questions'`.

## 3. Defect found while writing this: essay blend mixes scales

Today the results page does this:

```
final = (test_estimate + essay) / 2
```

Here `test_estimate` is out of 75 and `essay` is out of 24. A student with a perfect test (75) and a perfect essay (24) is shown **49.5**, which is band C. The real level would be A+.

- **Scope:** the value appears only on the results page and in the browser cache. It is not stored: the server keeps the raw score. No historical data is affected.
- **Not fixed in this change:** the correction depends on your choice of `w` (section 2, step 4). It is a one-line change in `src/pages/ExamArena/ExamLayout.jsx` once `w` is decided.

## 4. Limitations

1. **Not the Rasch score.** A linear percentage treats every question as equally informative. A Rasch score rewards correct answers to hard items more. The two can differ by several points, more so in the middle of the scale where the band boundaries are. A student near a cut-off can be shown the wrong band.
2. **Mock difficulty is not calibrated.** A mock that is easier or harder than the real paper shifts every estimate. The platform has no data to correct this.
3. **Question points are admin-entered.** `raw_max` depends on the points given to each question. If those differ from the official paper's weighting, the estimate changes.
4. **The essay grade comes from an AI model.** It is not the official examiners' grade. It can vary between runs and between essays of similar quality.
5. **Backfilled history is approximate.** `raw_max` for an old session is computed from the test's *current* questions. If an admin edited the test afterwards, the estimate for that session is off. Such rows are marked as reconstructed.
6. **The essay share for old sessions is not stored.** The blended value was never stored, so historical sessions can only show the test-part estimate.
7. **No conversion to university-entrance points.** Secondary sources disagree on it. The product should not claim it until checked against UZBMB's own publication.

## 5. What is implemented now (no data change)

| Place | Change |
|---|---|
| Results page (`ScoreReportModal.jsx`) | Milliy level titles read "TAXMINIY … DARAJA". The score reads "/ 75 TAXMINIY BALL". A note says it is not an official UZBMB score, that it is a linear calculation, and that the official score uses the Rasch model. |
| Certificate (`CertificateModal.jsx`) | "OVERALL SCORE" is now "ESTIMATED SCORE". The fabricated "PERCENTILE" (TOP 1 % … TOP 50 %, derived only from the grade) is replaced by "SCORE TYPE: ESTIMATE". The footer explains the linear estimate and the Rasch model. |
| Mocks list (`MocksView.jsx`) | Stored Milliy scores are labelled "xom ball" / "первичных баллов" (raw points). The certificate opened from the list no longer shows raw points as "x / 75" with a grade computed from that. It shows "RAW POINTS" and no grade, because the paper's maximum isn't known there until proposal 007 is applied. |

**Regression tests:** `tests/unit/client-fixes.test.js` ("Milliy results are labelled as estimates"). Three of these tests fail against the previous code and all pass now.

## 6. Decisions needed

1. **Approve the linear estimate** (section 2) as the platform's Milliy estimate, with the limitations in section 4 shown to users.
2. **Choose the essay weight `w`**, so the scale-mixing defect in section 3 can be fixed.
3. **Approve proposal 007** for new sessions, then separately decide whether to **backfill** historical sessions as marked reconstructions.
4. **The certificate itself:** keep the downloadable "MOCK NATIONAL CERTIFICATE" with its random certificate ID, or simplify it to a result summary. Even with the disclaimers, a certificate-styled image can be mistaken for an official document.
