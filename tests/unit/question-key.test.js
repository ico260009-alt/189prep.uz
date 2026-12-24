// Answer keys: grading by option number, type changes in the admin editor, readiness of an
// exam, and settings of the web build. The same key cases run in SQL in
// tests/db/exam_content_integrity.test.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { correctOptionIndex, isChoice, questionKeyProblem } from '../../shared/questionKey.js';
import { examProblem } from '../../shared/examQuestions.js';
import { gradeQuestion } from '../../lib/scoring.js';
import { changedFields, withType } from '../../src/pages/Admin/drafts.js';
import { examProblemText, questionError } from '../../src/pages/Admin/validate.js';
import { withRetry } from '../../src/lib/retry.js';
import { webConfigProblem } from '../../lib/buildConfig.js';

const CASES = JSON.parse(fs.readFileSync(new URL('../fixtures/question-keys.json', import.meta.url), 'utf8'));

describe('answer keys', () => {
  for (const c of CASES) {
    test(c.name, () => {
      assert.equal(questionKeyProblem(c.q), c.problem);
      assert.equal(questionError({ text: 'Savol', ...c.q }, { pdf: true }) === null, c.problem === null);
      if (isChoice(c.q.question_type)) assert.equal(correctOptionIndex(c.q), c.index);
      if (c.right !== undefined) assert.equal(gradeQuestion(c.q, c.right).isCorrect, true);
      for (const w of c.wrong || []) assert.equal(gradeQuestion(c.q, w).isCorrect, false, `answer ${JSON.stringify(w)}`);
    });
  }

  test('for every numeric option order, only the marked option is correct', () => {
    const texts = ['0', '1', '2', '3'];
    const orders = texts.flatMap((a) => texts.flatMap((b) => texts.flatMap((c) => texts.map((d) => [a, b, c, d])))).filter((o) => new Set(o).size === 4);
    assert.equal(orders.length, 24);
    for (const options of orders) {
      for (let key = 0; key < 4; key += 1) {
        const right = [0, 1, 2, 3].filter((a) => gradeQuestion({ question_type: 'mcq', options, correct_option_index: key }, a).isCorrect);
        assert.deepEqual(right, [key], `${options} key ${key}`);
      }
    }
  });
});

describe('changing the question type', () => {
  const TYPES = ['mcq', 'matching', 'true_false', 'multi_select', 'numeric', 'written', 'multipart_ab', 'essay'];
  test('no answer key survives any type change', () => {
    for (const from of TYPES) {
      for (const to of TYPES.filter((t) => t !== from)) {
        const q = withType({ question_type: from, options: ['1', '2', '3', '4'], correct_option_index: 1, correct_answer_text: '[1]', answer_tolerance: 1 }, to);
        assert.deepEqual([q.question_type, q.correct_option_index, q.correct_answer_text, q.answer_tolerance], [to, null, '', null], `${from} -> ${to}`);
        if (to !== 'essay') assert.notEqual(questionError(q), null, `${from} -> ${to} needs a new key`);
      }
    }
  });
  test('choosing the same type again keeps the key', () => {
    assert.equal(withType({ question_type: 'mcq', options: ['a', 'b', 'c', 'd'], correct_option_index: 1 }, 'mcq').correct_option_index, 1);
  });
  test('a saved type change always writes the whole key and names its type', () => {
    const base = { question_type: 'written', key_type: 'written', correct_answer_text: '3', correct_option_index: null, answer_tolerance: null, options: ['1', '2', '3', '4'] };
    const out = changedFields(base, { ...withType(base, 'mcq'), correct_option_index: 0 });
    assert.deepEqual([out.question_type, out.key_type, out.correct_option_index, out.correct_answer_text], ['mcq', 'mcq', 0, null]);
    assert.equal('key_type' in changedFields(base, { ...base, correct_answer_text: '4' }), false);
  });
});

describe('exam readiness', () => {
  const qs = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Savol ${i + 1}`, order_num: i + 1, status: 'published', question_type: 'mcq', options: ['a', 'b'], correct_option_index: 0, ...extra }));
  const dtm = { exam_system: 'dtm', question_count: 90, subject: 'Matematika|Fizika' };
  test('a 90-question DTM exam needs exactly 90 usable questions, numbered 1-90, and two main subjects', () => {
    assert.equal(examProblem(qs(90), dtm), null);
    assert.equal(examProblem(qs(89), dtm), 'count');
    assert.equal(examProblem(qs(91), dtm), 'count');
    assert.equal(examProblem([...qs(89), { ...qs(90)[89], status: 'pending_review' }], dtm), 'count');
    assert.equal(examProblem([...qs(89), { ...qs(90)[89], correct_option_index: 7 }], dtm), 'count');
    assert.equal(examProblem([...qs(89), { ...qs(90)[89], order_num: 91 }], dtm), 'order');
    assert.equal(examProblem(qs(90), { ...dtm, subject: 'Matematika' }), 'sections');
    assert.equal(examProblem(qs(90), { ...dtm, subject: 'Matematika|matematika ' }), 'sections');
    assert.equal(examProblem(qs(90), { ...dtm, question_count: null }), 'no_declared_count');
  });
  test('a short DTM practice test declared as such may start', () => {
    assert.equal(examProblem(qs(10), { ...dtm, question_count: 10, subject: 'Matematika' }), null);
    assert.equal(examProblem(qs(9), { ...dtm, question_count: 10 }), 'count');
  });
  test('archived questions do not count; extra approved ones do not block other systems', () => {
    const milliy = { exam_system: 'milliy_sertifikat', question_count: 45 };
    assert.equal(examProblem([...qs(90), { status: 'archived', order_num: null }], dtm), null);
    assert.equal(examProblem(qs(50), milliy), null);
    assert.equal(examProblem(qs(44), milliy), 'count');
    assert.equal(examProblem([], milliy), 'empty');
  });
  test('the admin sees the reason', () => {
    assert.match(examProblemText(qs(1), dtm), /90 ta savol o‘rniga 1 ta/);
    assert.equal(examProblemText(qs(90), dtm), null);
  });
});

describe('retrying after a server failure', () => {
  const fail = (status) => Object.assign(new Error('x'), { status });
  test('503 and lost connections are repeated, refusals are not', async () => {
    let n = 0;
    const waits = [];
    const opts = { waits: [1, 2, 3], sleep: async (ms) => { waits.push(ms); } };
    assert.equal(await withRetry(async () => { n += 1; if (n < 3) throw fail(n === 1 ? 503 : 0); return 'ok'; }, opts), 'ok');
    assert.deepEqual(waits, [1, 2]);
    n = 0;
    await assert.rejects(withRetry(async () => { n += 1; throw fail(409); }, opts), { status: 409 });
    assert.equal(n, 1);
    n = 0;
    await assert.rejects(withRetry(async () => { n += 1; throw fail(503); }, opts), { status: 503 });
    assert.equal(n, 4);
  });
});

describe('no default Supabase project', () => {
  test('a build without its project settings is refused', () => {
    const ok = { VITE_SUPABASE_URL: 'https://x.example', VITE_SUPABASE_PUBLISHABLE_KEY: 'k' };
    assert.equal(webConfigProblem(ok), null);
    assert.match(webConfigProblem({}), /VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY/);
    assert.match(webConfigProblem({ ...ok, VITE_SUPABASE_PUBLISHABLE_KEY: ' ' }), /PUBLISHABLE_KEY/);
    assert.match(webConfigProblem({ ...ok, VITE_SUPABASE_URL: 'x' }), /not a URL/);
  });
  test('no source file names a Supabase project', () => {
    for (const f of ['src/lib/supabase.js', 'server.js', 'vite.config.js']) {
      assert.doesNotMatch(fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'), /[a-z0-9]+\.supabase\.co|sb_publishable_/, f);
    }
  });
});
