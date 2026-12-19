# Question engine

Confidence labels: [evidence-and-limitations.md](evidence-and-limitations.md).

## Question formats

| Format | MilliyMock | Evidence | 189Prep before this work |
| --- | --- | --- | --- |
| Single-choice (A–D…) | Yes | Landing illustration (A B C D grid), `testPage.selectOption`, `bank.questionType.multipleChoice` | Yes (`mcq`) |
| Multiple-choice, several correct | **Not found** | No string or type for multi-select | No |
| True/false | Not found as a separate type | — | No (only as a 2-option `mcq`) |
| Short / free answer | Yes, with "also accepted" alternatives | `bank.questionType.freeAnswer`, `bank.question.alsoAccepted` | Yes (`written`, comma-separated accepted answers) |
| Numeric answer | Free answer with a math keyboard; numeric tolerance unknown | `openMathInput` | Only as exact text match |
| Two-part answer (a/b) | Unknown | — | Yes (`multipart_ab`, half credit per part) |
| Matching / option bank | Probably (`optionBank`, drag hint) | i18n | Partly (`matching` type graded like `mcq`) |
| Essay | Yes, typed or photographed | `testPage.essay.*` | Yes (`essay`, typed only) |
| Written work photographed, AI partial credit | Yes | `testPage.aiReview.*` | No |
| Image in question | Yes | `testPage.imageAlt` | Yes (`image_url`) |
| Passage / reading text | Yes in the bank | `bank.question.passage` | No dedicated field |
| Maths notation | KaTeX | chunk content | KaTeX (`MathText`) |
| Question language filter | Uzbek / Russian | `bank.questionLanguage.*` | No |

## Grading and explanations (inferred)

- Results page groups questions (`explanationPage.questionGroup`) with columns:
  question, your answer, correct answer, **complexity**, actions.
- Per-question feedback states: correct, incorrect, **omitted** (a separate category,
  not counted as "wrong").
- Each question can have a text explanation and a **video** (`explanation.watchVideo`).
- A question can be reported from the review, with an attachment.

## Conclusions for 189Prep

1. Treat "unanswered" as its own result category (P1).
2. Add numeric answers with a tolerance and a true/false type; add multi-select with
   configurable partial credit. MilliyMock does not appear to have these, so they are a
   differentiator, and DTM/SAT-style papers use them (P2).
3. Keep the renderer extensible: one component per type, chosen from a registry, so
   new types do not touch the exam shell (P1).
4. AI-graded photographed work and video explanations are larger product decisions
   (AI cost, storage); recorded as P3.
