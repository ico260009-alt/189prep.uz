# 189prep original mathematics mock tests

There are **40 tests × 30 questions = 1,200 multiple-choice questions** (A–D).
- Style: Milliy sertifikat (`exam_system = 'milliy_sertifikat'`, subject `Matematika`).
- Language: Uzbek.
- Every question was written for 189prep from a parameterised template. None is copied from past papers, textbooks or other sites.

| File | Role |
|---|---|
| `generate.js` | 29 question templates. Computes each key exactly (integers and fractions). Deterministic, so the same seed gives the same tests and ids. |
| `verify.js` | Independent checker (see below). Shares no answer code with the generator. |
| `build.js` | Generates, verifies, then writes `supabase/seed/original_math_mocks.sql`. It writes nothing if any check fails. `--check` fails if the file is out of date. |

## What "verified" means here

For **every** question, `verify.js` reads the problem back from the **displayed text**, the LaTeX a student sees. It then solves the problem by a different method from the generator:
- substitution into the equation;
- brute-force search for roots or integer solutions;
- enumeration of all dice outcomes, subsets or pairs;
- numeric derivative and Simpson integration;
- `BigInt` modular powers;
- loops over progressions.

It parses the four displayed options back to numbers and requires exactly one to equal the solution: the keyed one. It also checks that:
- every `$…$` segment of the text, options and worked solution compiles in KaTeX strict mode;
- the Uzbek prose contains nothing that the app's `MathText` auto-formatter would rewrite;
- each worked solution ends at the keyed answer;
- question texts and ids are unique across all 40 tests.

Evidence, re-run by `npm test`:
- `tests/unit/original-math-mocks.test.js`:
  - all 1,200 keys verify;
  - the committed seed equals the verified output;
  - the app's grader (`lib/scoring.js`) marks only the keyed option correct;
  - the checker rejects all 3,600 wrong keys and all 1,200 altered key values.
- `tests/db/original-math-mocks.test.js`, against the real migrations:
  - the seed loads, and loading it twice changes nothing;
  - the tests stay hidden from students until an admin publishes them;
  - a published test can be started and scores 30/30 with the keys and 0/30 with wrong answers;
  - its questions then appear in practice.
- **One-off checks:**
  - Changing one number in a question's text was caught 1,056 times out of 1,106. Each of the remaining 50 was a case where the changed question really has the same answer, for example a median or a derivative at a point that the edit does not affect.
  - All 7,200 strings (text, four options and the solution for each question) were rendered through the real `MathText` component, with no KaTeX errors and no stray `$`.

**Limits.** The worked solutions (`explanation_uz`) are written alongside each question. Only their final value is machine-checked; samples of the intermediate steps were reviewed by hand. The Uzbek wording is plain, standard textbook phrasing; a native-speaking teacher may still want to polish it.

## Content per test

Each test follows the same pattern:
- It opens with easy questions and ends with hard ones.
- It covers:
  - arithmetic: fractions, percentages, GCD/LCM;
  - algebra: linear, quadratic, absolute-value, exponential and logarithmic problems, systems, inequalities, arithmetic and geometric progressions, roots;
  - functions: composition, vertex of a parabola;
  - trigonometric values;
  - plane and solid geometry: right triangles, circles, polygons, cylinders;
  - derivative and definite integral;
  - combinatorics, probability and statistics;
  - remainders of powers;
  - a motion word problem.

Each question has a topic, subtopic, difficulty, 1 point and a worked solution in Uzbek.

## Loading and publishing

The tests are created **hidden** (`is_hidden = true`) and **free** (`is_premium = false`).

1. Run `supabase/seed/original_math_mocks.sql` once on the target database, for example in the Supabase SQL editor. It is idempotent: it uses fixed ids with `ON CONFLICT DO NOTHING`.
2. In the admin panel, open each test, review it, choose free or premium, and publish it.

To change or add content:
1. edit `generate.js`;
2. run `node content/original-math-mocks/build.js`;
3. commit the regenerated seed.

If any question fails verification, the build refuses to write the file.
