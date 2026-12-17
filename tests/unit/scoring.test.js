// Regression tests for the exam scoring rules (lib/scoring.js) - audit E1/E3, phase 2.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  dtmPointsForIndex, questionPoints, gradeQuestion, gradeSubmission, serializeAnswer,
  scaleToMilliy, onatiliEssayTo75,
} from '../../lib/scoring.js';

const mcq = (id, correct = 1, extra = {}) => ({ id, test_id: 't1', question_type: 'mcq', options: ['A', 'B', 'C', 'D'], correct_option_index: correct, points: 1, ...extra });

describe('DTM block-test points (1.1 / 3.1 / 2.1 by position, max 189)', () => {
  test('points by question position', () => {
    assert.equal(dtmPointsForIndex(0), 1.1);
    assert.equal(dtmPointsForIndex(29), 1.1);
    assert.equal(dtmPointsForIndex(30), 3.1);
    assert.equal(dtmPointsForIndex(59), 3.1);
    assert.equal(dtmPointsForIndex(60), 2.1);
    assert.equal(dtmPointsForIndex(89), 2.1);
  });

  test('a perfect 90-question DTM test scores 189', async () => {
    const qs = Array.from({ length: 90 }, (_, i) => mcq(`q${i}`, i % 4));
    const answers = Object.fromEntries(qs.map((q) => [q.id, q.correct_option_index]));
    const r = await gradeSubmission({ questions: qs, answers, examSystem: 'dtm' });
    assert.equal(r.score, 189);
    assert.equal(r.maxScore, 189);
    assert.equal(r.correctCount, 90);
  });

  test('non-DTM exams and practice sessions use each question’s own points', () => {
    assert.equal(questionPoints({ points: 3 }, 0, 'milliy_sertifikat'), 3);
    assert.equal(questionPoints({ points: 2 }, 70, null), 2);
    assert.equal(questionPoints({ points: null }, 5, 'alevel'), 1);
  });
});

describe('question types', () => {
  test('mcq by index, including option A (index 0)', () => {
    assert.equal(gradeQuestion(mcq('a', 0), 0).isCorrect, true);
    assert.equal(gradeQuestion(mcq('a', 0), '0').isCorrect, true);
    assert.equal(gradeQuestion(mcq('a', 0), 1).isCorrect, false);
  });

  test('mcq by option text', () => {
    assert.equal(gradeQuestion(mcq('a', 2), 'C').isCorrect, true);
  });

  test('an empty answer is never correct (even when the key text is empty)', () => {
    assert.equal(gradeQuestion(mcq('a', 0, { correct_answer_text: null }), '').isCorrect, false);
    assert.equal(gradeQuestion({ id: 'w', question_type: 'written', correct_answer_text: '' }, '').isCorrect, false);
  });

  test('written: any comma-separated accepted answer, case-insensitive', () => {
    const q = { id: 'w', question_type: 'written', correct_answer_text: '1/2, 0.5' };
    assert.equal(gradeQuestion(q, '0.5').isCorrect, true);
    assert.equal(gradeQuestion(q, ' 1/2 ').isCorrect, true);
    assert.equal(gradeQuestion(q, '2/4').isCorrect, false);
  });

  test('multipart_ab: full, half and zero credit', () => {
    const q = { id: 'm', question_type: 'multipart_ab', correct_answer_text: '{"a":"5","b":"x+1"}' };
    assert.deepEqual(gradeQuestion(q, { a: '5', b: 'X+1' }), { isCorrect: true, fraction: 1 });
    assert.deepEqual(gradeQuestion(q, '{"a":"5","b":"7"}'), { isCorrect: false, fraction: 0.5 });
    assert.deepEqual(gradeQuestion(q, { a: '1', b: '2' }), { isCorrect: false, fraction: 0 });
  });

  test('essays are never auto-scored and do not count towards the maximum', async () => {
    const qs = [mcq('a', 0), { id: 'e', test_id: 't1', question_type: 'essay', points: 10 }];
    const r = await gradeSubmission({ questions: qs, answers: { a: 0, e: 'my essay text' }, examSystem: 'milliy_sertifikat' });
    assert.equal(r.score, 1);
    assert.equal(r.maxScore, 1);
    assert.equal(r.attempts[1].points_earned, 0);
    assert.equal(r.attempts[1].user_answer, 'my essay text');
  });
});

describe('attempt rows (persistence)', () => {
  test('one attempt per question, with the question’s own test_id', async () => {
    const qs = [mcq('a', 0, { test_id: 'paper1' }), mcq('b', 1, { test_id: 'paper1' }), mcq('c', 2, { test_id: 'paper1' })];
    const r = await gradeSubmission({ questions: qs, answers: { a: 0, b: 3 }, examSystem: 'alevel' });
    assert.deepEqual(r.attempts.map((a) => [a.question_id, a.test_id, a.user_answer, a.is_correct, a.points_earned]), [
      ['a', 'paper1', '0', true, 1],
      ['b', 'paper1', '3', false, 0],
      ['c', 'paper1', null, false, 0],
    ]);
  });

  test('option A (index 0) is stored as "0", not NULL; multipart answers as JSON', () => {
    assert.equal(serializeAnswer(0), '0');
    assert.equal(serializeAnswer({ a: '1', b: '2' }), '{"a":"1","b":"2"}');
    assert.equal(serializeAnswer(undefined), null);
  });
});

describe('A-Level written answers (audit E1)', () => {
  const written = { id: 'w1', test_id: 'p1', question_type: 'written', correct_answer_text: '3/4', points: 2 };

  test('exact matches score without calling the AI grader', async () => {
    let calls = 0;
    const r = await gradeSubmission({ questions: [written], answers: { w1: '3/4' }, examSystem: 'alevel', writtenGrader: async () => { calls++; return true; } });
    assert.equal(r.score, 2);
    assert.equal(calls, 0);
  });

  test('equivalent answers accepted by the grader score full points', async () => {
    const seen = [];
    const r = await gradeSubmission({
      questions: [written], answers: { w1: '0.75' }, examSystem: 'alevel',
      writtenGrader: async (q, ans) => { seen.push([q.correct_answer_text, ans]); return true; },
    });
    assert.deepEqual(seen, [['3/4', '0.75']], 'grader receives the server-side key, not a client value');
    assert.equal(r.score, 2);
    assert.equal(r.correctCount, 1);
  });

  test('grader failure or rejection keeps the exact-match result', async () => {
    const r1 = await gradeSubmission({ questions: [written], answers: { w1: '0.7' }, examSystem: 'alevel', writtenGrader: async () => false });
    const r2 = await gradeSubmission({ questions: [written], answers: { w1: '0.7' }, examSystem: 'alevel', writtenGrader: async () => { throw new Error('down'); } });
    assert.equal(r1.score, 0);
    assert.equal(r2.score, 0);
  });

  test('blank written answers never reach the grader', async () => {
    let calls = 0;
    await gradeSubmission({ questions: [written], answers: { w1: '  ' }, examSystem: 'alevel', writtenGrader: async () => { calls++; return true; } });
    assert.equal(calls, 0);
  });

  test('a mixed A-Level paper no longer scores 0', async () => {
    const qs = [mcq('m1', 2, { points: 3 }), written];
    const r = await gradeSubmission({ questions: qs, answers: { m1: 2, w1: '3/4' }, examSystem: 'alevel' });
    assert.equal(r.score, 5);
    assert.equal(r.maxScore, 5);
  });
});

describe('Milliy sertifikat and essay scales', () => {
  test('raw score scaled to 75', () => {
    assert.equal(scaleToMilliy(40, 80), 37.5);
    assert.equal(scaleToMilliy(80, 80), 75);
    assert.equal(scaleToMilliy(5, 0), 0);
  });

  test('Ona tili essay: 75 - (24 - raw) * 2, clamped', () => {
    assert.equal(onatiliEssayTo75(24), 75);
    assert.equal(onatiliEssayTo75(18.5), 64);
    assert.equal(onatiliEssayTo75(30), 75);
    assert.equal(onatiliEssayTo75(0), 27);
    assert.equal(onatiliEssayTo75('x'), null);
  });
});
