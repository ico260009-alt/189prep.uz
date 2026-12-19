// Original 189prep mathematics mock tests (content/original-math-mocks/): every answer
// key is re-verified independently, the committed seed file is exactly what the
// verified generator produces, and the checker itself is shown to reject wrong keys.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build, SEED_FILE, MOCK_COUNT } from '../../content/original-math-mocks/build.js';
import { verifyMocks, verifyQuestion, parseOption, parsePoly } from '../../content/original-math-mocks/verify.js';
import { gradeQuestion } from '../../lib/scoring.js';

const { mocks, sql } = build(); // throws if any question fails verification
const questions = mocks.flatMap((m) => m.questions);

describe('original mathematics mock tests', () => {
  test(`${MOCK_COUNT} tests of 30 questions each, 1200 unique questions`, () => {
    assert.equal(mocks.length, MOCK_COUNT);
    for (const m of mocks) assert.equal(m.questions.length, 30, m.title);
    assert.equal(new Set(questions.map((q) => q.text)).size, questions.length);
    assert.equal(new Set([...mocks.map((m) => m.id), ...questions.map((q) => q.id)]).size, mocks.length + questions.length);
  });

  test('every answer key matches an independent solution of the displayed question', () => {
    assert.deepEqual(verifyMocks(mocks), []);
  });

  test('the committed seed file is exactly the verified generator output', () => {
    assert.equal(fs.readFileSync(SEED_FILE, 'utf8'), sql, 'run: node content/original-math-mocks/build.js');
  });

  test("the app's own grader awards the keyed option and nothing else", () => {
    for (const q of questions) {
      const row = { ...q, question_type: 'mcq', correct_answer_text: null };
      for (let i = 0; i < 4; i++) assert.equal(gradeQuestion(row, i).isCorrect, i === q.correct_option_index, q.text);
    }
  });

  test('the checker rejects every wrong key', () => {
    for (const q of questions) {
      for (let k = 1; k < 4; k++) {
        assert.notDeepEqual(verifyQuestion({ ...q, correct_option_index: (q.correct_option_index + k) % 4 }), [], q.text);
      }
    }
  });

  test('the checker rejects a wrong value in the keyed option', () => {
    for (const q of questions) {
      const options = [...q.options];
      options[q.correct_option_index] = options[q.correct_option_index].replace(/\d+/, (n) => String(Number(n) + 7));
      assert.notDeepEqual(verifyQuestion({ ...q, options }), [], q.text);
    }
  });

  test('the checker rejects prose that the MathText formatter would rewrite, and broken LaTeX', () => {
    const q = questions[0];
    assert.match(verifyQuestion({ ...q, text: `${q.text} 3/4 qism` }).join('\n'), /prose would be rewritten/);
    assert.match(verifyQuestion({ ...q, text: `${q.text} $\\frac{1}{$` }).join('\n'), /KaTeX|unbalanced/);
  });

  test('option and polynomial parsers read what students see', () => {
    assert.equal(parseOption('$-\\frac{3}{4}$').v, -0.75);
    assert.equal(parseOption('$12\\pi$').unit, 'pi');
    assert.ok(Math.abs(parseOption('$3\\sqrt{2}$').v - 3 * Math.SQRT2) < 1e-12);
    assert.deepEqual(parseOption('$140^\\circ$'), { v: 140, unit: 'deg' });
    const f = parsePoly('-x^3 + 2x^2 - x - 7');
    assert.equal(f(2), -8 + 8 - 2 - 7);
    assert.equal(f.degree, 3);
  });

  test('tests open with an easy question, end with a hard one, and cover algebra, geometry, analysis and probability', () => {
    for (const m of mocks) {
      assert.equal(m.questions[0].difficulty, 'easy');
      assert.equal(m.questions.at(-1).difficulty, 'hard');
      const topics = new Set(m.questions.map((q) => q.topic));
      for (const t of ['Algebra', 'Geometriya', 'Matematik analiz', 'Ehtimollar nazariyasi', 'Kombinatorika']) assert.ok(topics.has(t), `${m.title} lacks ${t}`);
    }
  });
});
