// Unit tests for the exam engine: new question types, scoring configuration,
// answer normalisation, submit merging, analytics and the review payload.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { gradeQuestion, gradeSubmission, parseNumber, parseIndexList, correctAnswerDisplay, normalizeScoringConfig } from '../../lib/scoring.js';
import {
  normalizeAnswer, normalizeSaveBatch, mergeAnswers, buildAnalytics, buildReviewQuestions, MAX_SAVE_ITEMS,
} from '../../lib/examEngine.js';

const mcq = (id, key = 1, extra = {}) => ({ id, test_id: 't', question_type: 'mcq', options: ['A', 'B', 'C', 'D'], correct_option_index: key, points: 1, ...extra });
const tf = (id, key = 0) => ({ id, question_type: 'true_false', options: ['To‘g‘ri', 'Noto‘g‘ri'], correct_option_index: key, points: 1 });
const num = (id, key = '2.5', tol = null) => ({ id, question_type: 'numeric', correct_answer_text: key, answer_tolerance: tol, points: 2 });
const ms = (id, key = '[0,2]') => ({ id, question_type: 'multi_select', options: ['a', 'b', 'c', 'd'], correct_answer_text: key, points: 2 });

describe('new question types', () => {
  test('true_false by index only', () => {
    assert.equal(gradeQuestion(tf('a', 1), 1).isCorrect, true);
    assert.equal(gradeQuestion(tf('a', 1), '1').isCorrect, true);
    assert.equal(gradeQuestion(tf('a', 1), 0).isCorrect, false);
    assert.equal(gradeQuestion(tf('a', 0), 'To‘g‘ri').isCorrect, false, 'option text is not an index');
  });

  test('numeric: comma decimals and tolerance', () => {
    assert.equal(gradeQuestion(num('n'), '2,5').isCorrect, true);
    assert.equal(gradeQuestion(num('n'), 2.5).isCorrect, true);
    assert.equal(gradeQuestion(num('n'), '2.50').isCorrect, true);
    assert.equal(gradeQuestion(num('n'), '2.51').isCorrect, false);
    assert.equal(gradeQuestion(num('n', '2.5', 0.05), '2.54').isCorrect, true);
    assert.equal(gradeQuestion(num('n', '2.5', 0.05), '2.56').isCorrect, false);
    // Exact, as in the database: only answer_tolerance allows a difference (P0.2, issue 5).
    assert.equal(gradeQuestion(num('n', '0.3', 0), '0.30000000000000004').isCorrect, false);
    assert.equal(gradeQuestion(num('n', '0.3', 0.1), '0.4').isCorrect, true, 'the limit itself, which floating point misses');
    assert.equal(gradeQuestion(num('n'), 'abc').isCorrect, false);
    assert.equal(gradeQuestion(num('n', 'not a number'), '2.5').isCorrect, false);
  });

  test('multi_select: partial credit by default, exact set for strict', () => {
    assert.deepEqual(gradeQuestion(ms('m'), [2, 0]), { isCorrect: true, fraction: 1 });
    assert.deepEqual(gradeQuestion(ms('m'), '0, 2'), { isCorrect: true, fraction: 1 });
    assert.deepEqual(gradeQuestion(ms('m'), [0]), { isCorrect: false, fraction: 0.5 });
    assert.deepEqual(gradeQuestion(ms('m'), [0, 1]), { isCorrect: false, fraction: 0 }, 'a wrong pick cancels a right one');
    assert.deepEqual(gradeQuestion(ms('m'), [0, 1, 2, 3]), { isCorrect: false, fraction: 0 }, 'picking everything earns nothing');
    assert.deepEqual(gradeQuestion(ms('m'), [0], { multiSelect: 'strict' }), { isCorrect: false, fraction: 0 });
    assert.deepEqual(gradeQuestion(ms('m'), []), { isCorrect: false, fraction: 0 });
  });

  test('parsers', () => {
    assert.equal(parseNumber('-1,25e2'), -125);
    assert.equal(parseNumber('1.2.3'), null);
    assert.equal(parseNumber(Infinity), null);
    assert.deepEqual(parseIndexList('[2, 0, 2]'), [0, 2]);
    assert.equal(parseIndexList('0;2'), null);
    assert.equal(parseIndexList([-1]), null);
  });

  test('correct answer display for the new types', () => {
    assert.equal(correctAnswerDisplay(ms('m')), 'a; c');
    assert.equal(correctAnswerDisplay(num('n')), '2.5');
    assert.equal(correctAnswerDisplay(tf('t', 1)), 'Noto‘g‘ri');
  });
});

describe('scoring configuration and result counts', () => {
  test('scoring_config is normalised; unknown values fall back to defaults', () => {
    assert.deepEqual(normalizeScoringConfig(null), { multiSelect: 'partial', negativeMarking: 0 });
    assert.deepEqual(normalizeScoringConfig({ multiSelect: 'strict', negativeMarking: 0.25 }), { multiSelect: 'strict', negativeMarking: 0.25 });
    assert.deepEqual(normalizeScoringConfig({ negativeMarking: 5 }), { multiSelect: 'partial', negativeMarking: 0 });
  });

  test('negative marking: wrong single-choice answers lose points, unanswered do not, total floors at 0', async () => {
    const qs = [mcq('a', 0), mcq('b', 0), mcq('c', 0), num('n')];
    const r = await gradeSubmission({ questions: qs, answers: { a: 0, b: 1, n: '9' }, scoring: { negativeMarking: 0.25 } });
    assert.equal(r.score, 0.8); // 1 - 0.25; numeric wrong is not penalised; c unanswered
    const byId = Object.fromEntries(r.gradedQuestions.map((g) => [g.id, g]));
    assert.equal(byId.b.points_earned, -0.25);
    assert.equal(byId.c.points_earned, 0);
    assert.equal(byId.n.points_earned, 0);
    const floor = await gradeSubmission({ questions: [mcq('a', 0), mcq('b', 0)], answers: { a: 1, b: 1 }, scoring: { negativeMarking: 1 } });
    assert.equal(floor.score, 0);
  });

  test('statuses and counts: correct, partial, incorrect, unanswered, essay pending', async () => {
    const qs = [mcq('a', 0), ms('m'), mcq('w', 0), mcq('u', 0), { id: 'e', question_type: 'essay', points: 0 }];
    const r = await gradeSubmission({ questions: qs, answers: { a: 0, m: [0], w: 3, e: 'text' } });
    assert.deepEqual(r.gradedQuestions.map((g) => g.status), ['correct', 'partial', 'incorrect', 'unanswered', 'pending']);
    assert.deepEqual([r.correctCount, r.partialCount, r.incorrectCount, r.unansweredCount, r.answeredCount], [1, 1, 1, 1, 4]);
    assert.equal(r.score, 2); // 1 + 0.5 * 2
    assert.equal(r.maxScore, 5);
  });

  test('without scoring config, existing types score exactly as before', async () => {
    const qs = [mcq('a', 0), mcq('b', 2), { id: 'w', question_type: 'written', correct_answer_text: 'x', points: 1 }];
    const r = await gradeSubmission({ questions: qs, answers: { a: 0, b: 1, w: 'X' } });
    assert.equal(r.score, 2);
    assert.equal(r.correctCount, 2);
  });
});

describe('normalizeAnswer', () => {
  test('single choice: index within the options', () => {
    assert.equal(normalizeAnswer(mcq('a'), '2'), 2);
    assert.equal(normalizeAnswer(mcq('a'), 0), 0);
    assert.throws(() => normalizeAnswer(mcq('a'), 4), /out of range/);
    assert.throws(() => normalizeAnswer(mcq('a'), 'B'), /option number/);
    assert.throws(() => normalizeAnswer(mcq('a'), 1.5), /option number/);
    assert.throws(() => normalizeAnswer(tf('t'), 2), /out of range|0 or 1/);
  });

  test('clearing an answer', () => {
    for (const v of [null, undefined, '', '   ']) assert.equal(normalizeAnswer(mcq('a'), v), null);
    assert.equal(normalizeAnswer(ms('m'), []), null);
    assert.equal(normalizeAnswer({ id: 'p', question_type: 'multipart_ab' }, { a: '', b: ' ' }), null);
  });

  test('typed answers keep their shape and respect size limits', () => {
    assert.deepEqual(normalizeAnswer(ms('m'), [2, 0, 2]), [0, 2]);
    assert.throws(() => normalizeAnswer(ms('m'), [7]), /out of range/);
    assert.equal(normalizeAnswer(num('n'), ' 2,5 '), '2,5');
    assert.throws(() => normalizeAnswer(num('n'), '2+2'), /number/);
    assert.equal(normalizeAnswer({ question_type: 'written' }, '  x '), 'x');
    assert.throws(() => normalizeAnswer({ question_type: 'written' }, 'x'.repeat(2001)), /too long/);
    assert.throws(() => normalizeAnswer({ question_type: 'written' }, { a: 1 }), /text/);
    assert.deepEqual(normalizeAnswer({ question_type: 'multipart_ab' }, '{"a":" 1 ","b":2}'), { a: '1', b: '2' });
    assert.throws(() => normalizeAnswer({ question_type: 'multipart_ab' }, { a: 'x'.repeat(501) }), /too long/);
    assert.equal(normalizeAnswer({ question_type: 'essay' }, 'Essay text'), 'Essay text');
    assert.throws(() => normalizeAnswer({ question_type: 'essay' }, 'x'.repeat(20001)), /too long/);
    assert.throws(() => normalizeAnswer({ question_type: 'bogus' }, 'x'), /unsupported/);
  });
});

describe('normalizeSaveBatch', () => {
  const qs = new Map([['a', mcq('a')], ['n', num('n')]]);
  test('maps items to the database shape and caps time spent', () => {
    const out = normalizeSaveBatch([{ questionId: 'a', answer: '1', flagged: true, timeSpentMs: 1e12, seq: 3 }], qs);
    assert.deepEqual(out, [{ question_id: 'a', answer: 1, flagged: true, time_spent_ms: 86400000, client_seq: 3 }]);
  });
  test('refuses empty, oversized, foreign or badly sequenced batches', () => {
    assert.throws(() => normalizeSaveBatch([], qs), /No answers/);
    assert.throws(() => normalizeSaveBatch(Array(MAX_SAVE_ITEMS + 1).fill({ questionId: 'a', seq: 1 }), qs), /Too many/);
    assert.throws(() => normalizeSaveBatch([{ questionId: 'zzz', seq: 1 }], qs), /not in this exam/);
    assert.throws(() => normalizeSaveBatch([{ questionId: 'a', seq: -1 }], qs), /sequence/);
    assert.throws(() => normalizeSaveBatch([{ questionId: 'a', seq: 'x' }], qs), /sequence/);
    assert.throws(() => normalizeSaveBatch([{ questionId: 'n', answer: 'NaN', seq: 1 }], qs), /number/);
  });
});

describe('mergeAnswers', () => {
  const qs = [mcq('a'), mcq('b'), mcq('c')];
  test('request answers win; invalid request values keep the saved value; null clears', () => {
    const saved = [{ question_id: 'a', answer: 0 }, { question_id: 'b', answer: 1 }, { question_id: 'x', answer: 1 }];
    const merged = mergeAnswers(qs, saved, { a: 2, b: 'bad', c: 3, zzz: 1 });
    assert.deepEqual(merged, { a: 2, b: 1, c: 3 });
    assert.deepEqual(mergeAnswers(qs, saved, { a: null }), { b: 1 });
    assert.deepEqual(mergeAnswers(qs, saved, null), { a: 0, b: 1 });
  });
});

describe('analytics and review', () => {
  const graded = [
    { id: 'a', topic: 'Algebra', difficulty: 'easy', status: 'correct', points: 1, points_earned: 1, question_type: 'mcq', correct_option_index: 0, options: ['x', 'y'], explanation: 'because' },
    { id: 'b', topic: 'Algebra', difficulty: 'hard', status: 'incorrect', points: 1, points_earned: 0, question_type: 'mcq', correct_option_index: 1, options: ['x', 'y'] },
    { id: 'c', topic: null, difficulty: 'hard', status: 'unanswered', points: 2, points_earned: 0, question_type: 'mcq', correct_option_index: 0, options: ['x', 'y'] },
  ];
  test('breakdown by topic and difficulty, weakest first', () => {
    const a = buildAnalytics(graded, { a: 4000, b: 8000 });
    assert.deepEqual(a.topics.map((t) => [t.name, t.total, t.correct, t.percent]), [['Boshqa', 1, 0, 0], ['Algebra', 2, 1, 50]]);
    assert.deepEqual(a.difficulty.map((t) => [t.name, t.unanswered]), [['hard', 1], ['easy', 0]]);
    assert.equal(a.averageSecondsPerAnsweredQuestion, 6);
  });
  test('review withholds keys and explanations unless revealed', () => {
    const hidden = buildReviewQuestions(graded, { revealKeys: false });
    assert.equal(hidden[0].correct, null);
    assert.equal(hidden[0].correct_option_index, null);
    assert.equal(hidden[0].explanation, null);
    const shown = buildReviewQuestions(graded, { revealKeys: true, flagged: new Set(['b']), timeByQuestion: { a: 4400 } });
    assert.equal(shown[0].correct, 'x');
    assert.equal(shown[0].explanation, 'because');
    assert.equal(shown[0].time_spent_seconds, 4);
    assert.equal(shown[1].flagged, true);
    assert.deepEqual(shown.map((q) => q.number), [1, 2, 3]);
  });
});
