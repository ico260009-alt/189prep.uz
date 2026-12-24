// Every supported question type, graded and checked in JavaScript. The same fixture runs
// through PostgreSQL in tests/db/final_grading_integrity.test.js, so the two cannot differ
// on these cases (P0.2, issues 1, 2, 4 and 5).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gradeQuestion, correctAnswerDisplay } from '../../lib/scoring.js';
import { questionProblem, numberWithin } from '../../shared/questionKey.js';
import { examProblem, isUsable } from '../../shared/examQuestions.js';
import { questionError, examProblemText } from '../../src/pages/Admin/validate.js';
import { parseQuestionRows } from '../../src/pages/Admin/import/excel.js';
import { normalizeAiQuestion } from '../../src/pages/Admin/import/aiPdf.js';

const { grading, content } = JSON.parse(fs.readFileSync(new URL('../fixtures/grading-parity.json', import.meta.url), 'utf8'));

describe('grading every question type', () => {
  test('the fixture has all types', () => {
    assert.deepEqual([...new Set(grading.map((c) => c.q.question_type))].sort(),
      ['essay', 'matching', 'mcq', 'multi_select', 'multipart_ab', 'numeric', 'true_false', 'written']);
  });
  for (const c of grading) {
    test(c.name, () => {
      for (const a of c.right) assert.deepEqual(gradeQuestion(c.q, a), { isCorrect: true, fraction: 1 }, `right: ${JSON.stringify(a)}`);
      for (const a of c.half || []) assert.deepEqual(gradeQuestion(c.q, a), { isCorrect: false, fraction: 0.5 }, `half: ${JSON.stringify(a)}`);
      for (const a of c.wrong) assert.notEqual(gradeQuestion(c.q, a).isCorrect, true, `wrong: ${JSON.stringify(a)}`);
    });
  }
  test('a stored two-part answer is graded the same as a sent one', () => {
    const q = { question_type: 'multipart_ab', correct_answer_text: '{"a":0,"b":2}' };
    assert.equal(gradeQuestion(q, '{"a":"0","b":"2"}').fraction, 1);
    assert.equal(gradeQuestion(q, null).fraction, 0);
    assert.equal(gradeQuestion(q, undefined).fraction, 0);
  });
  test('zero is shown as the right answer', () => {
    assert.match(String(correctAnswerDisplay({ question_type: 'numeric', correct_answer_text: '0' })), /0/);
    assert.match(JSON.stringify(correctAnswerDisplay({ question_type: 'multipart_ab', correct_answer_text: '{"a":0,"b":2}' })), /0/);
  });
  test('tolerance is inclusive and exact; an unusable one allows nothing', () => {
    assert.equal(numberWithin('0.4', '0.3', 0.1), true);
    for (const bad of [NaN, Infinity, -1, 'x', null]) assert.deepEqual([numberWithin('1', '1', bad), numberWithin('1.1', '1', bad)], [true, false], String(bad));
  });
});

describe('what may be approved and counted', () => {
  for (const c of content) {
    test(c.name, () => {
      assert.equal(questionProblem(c.q, { pdf: !!c.pdf }), c.problem);
      const message = questionError(c.q, { pdf: !!c.pdf });
      assert.equal(typeof message, c.problem ? 'string' : 'object', 'the admin gets a message for every problem');
    });
  }

  const paper = (n, change = {}) => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, text: `Savol ${i + 1}`, order_num: i + 1, status: 'published', question_type: 'mcq', options: ['a', 'b', 'c', 'd'], correct_option_index: 1, ...(i === 40 ? change : {}) }));
  const dtm = { exam_system: 'dtm', question_count: 90, subject: 'Matematika|Fizika' };
  for (const [name, change] of [['the correct option is blank', { options: ['a', '', 'c', 'd'] }], ['two options are identical', { options: ['a', 'b', 'a', 'd'] }], ['the text is missing', { text: '' }]]) {
    test(`a 90-question DTM exam does not start when in one question ${name}`, () => {
      assert.equal(examProblem(paper(90), dtm), null);
      assert.equal(examProblem(paper(90, change), dtm), 'count');
      assert.match(examProblemText(paper(90, change), dtm), /89 ta yaroqli.*1 ta tasdiqlangan savolni to‘g‘rilash kerak/);
    });
  }
  test('the same questions next to a PDF paper are fine', () => {
    const pdf = { ...dtm, pdf_url: 'exam-pdfs/tests/x/1.pdf' };
    assert.equal(examProblem(paper(90, { text: '', options: ['', '', '', ''] }), pdf), null);
    assert.equal(isUsable(paper(41, { text: '', options: ['', '', '', ''] })[40], dtm), false);
  });
});

describe('imports use the same rule', () => {
  const sheet = (...rows) => rows.map((cells, i) => ({ number: i + 1, cells, suspect: [] }));
  const head = ['Savol matni', 'A', 'B', 'C', 'D', 'To‘g‘ri javob'];
  test('Excel: a blank or repeated option is reported with its row and blocks saving', () => {
    const { questions, problems } = parseQuestionRows(sheet(head, ['q1', '1', '2', '3', '4', 'B'], ['q2', '1', '2', '3', '', 'B'], ['q3', '1', '2', '2,0', '2.0', 'A']));
    assert.equal(questions[0].importErrors, undefined);
    assert.match(questions[1].importErrors.join(), /Bo‘sh variant/);
    assert.match(questions[2].importErrors.join(), /bir xil/);
    assert.deepEqual(problems.map((p) => p.row), [3, 4]);
    assert.equal(questions[1].correct_option_index, 1, 'the key was read and stays');
  });
  test('Excel: a file with three option columns gives three options, not a blank fourth', () => {
    const { questions, problems } = parseQuestionRows(sheet(['Savol matni', 'A', 'B', 'C', 'To‘g‘ri javob'], ['q', '0', '1', '2', 'A']));
    assert.deepEqual([questions[0].options, questions[0].correct_option_index, problems.length], [['0', '1', '2'], 0, 0]);
  });
  test('AI: nothing is padded; what is blank or repeated is marked', () => {
    const q = normalizeAiQuestion({ text: 'q', options: ['0', '1', '2'], correct_option_index: 0 });
    assert.deepEqual([q.options, q.importErrors], [['0', '1', '2'], undefined]);
    assert.match(q.importNote, /3 ta variant/);
    assert.match(normalizeAiQuestion({ text: 'q', options: ['1', '1', '2', '3'], correct_option_index: 2 }).importErrors.join(), /bir xil/);
  });
});
