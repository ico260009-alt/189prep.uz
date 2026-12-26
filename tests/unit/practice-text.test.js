// Wording, answer format and small state of the practice screens.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answerPayload, configText, dailyExpired, durationText, estimateMinutes, explanationOf, initialChoice, nextUnanswered,
  optionMarks, plural, practiceBody, questionsText, reviewText, stageText, whenText,
} from '../../src/components/learning/practice/text.js';
import { createTimer, readDrafts, withAnswer, writeDrafts } from '../../src/components/learning/practice/session.js';

const TODAY = '2026-12-25';

test('Russian plurals and question counts', () => {
  assert.deepEqual([1, 2, 5, 11, 12, 21, 22, 25, 111].map((n) => plural(n, 'вопрос', 'вопроса', 'вопросов')),
    ['вопрос', 'вопроса', 'вопросов', 'вопросов', 'вопросов', 'вопрос', 'вопроса', 'вопросов', 'вопросов']);
  assert.equal(questionsText(3, 'uz'), '3 ta savol');
});

test('durations and estimates', () => {
  assert.equal(durationText(45, 'uz'), '45 soniya');
  assert.equal(durationText(125, 'ru'), '2 мин 5 с');
  assert.equal(durationText(3725, 'uz'), '1 soat 2 daq');
  assert.equal(durationText(null, 'ru'), '0 с');
  assert.equal(estimateMinutes(10), 12);
  assert.equal(estimateMinutes(0), 1);
});

test('revision schedule in words', () => {
  assert.equal(whenText('2026-12-20', 'uz', TODAY), 'bugun');
  assert.equal(whenText('2026-12-26', 'ru', TODAY), 'завтра');
  assert.equal(whenText('2027-01-15', 'ru', TODAY), 'через 21 день');
  assert.equal(stageText({ state: 'upcoming', stage: 1, dueOn: '2026-12-28' }, 'uz', TODAY), '4 ta takrorlashdan 2-si: 3 kundan keyin');
  assert.equal(stageText({ state: 'mastered', stage: 3, dueOn: null }, 'ru', TODAY), 'Усвоено');
});

test('what an answer did to the schedule', () => {
  assert.equal(reviewText(null, 'uz', TODAY), '');
  assert.match(reviewText({ result: 'added', dueOn: '2026-12-26' }, 'uz', TODAY), /ertaga/);
  assert.match(reviewText({ result: 'advanced', dueOn: '2027-01-01' }, 'uz', TODAY), /7 kundan keyin/);
  assert.match(reviewText({ result: 'mastered', dueOn: null }, 'ru', TODAY), /усвоен/);
  // Correct on time, but today's free revisions are used up: the schedule did not move, and it says so.
  assert.match(reviewText({ result: 'unchanged', dueOn: TODAY }, 'uz', TODAY), /tugagan/);
  assert.match(reviewText({ result: 'unchanged', dueOn: '2026-12-30' }, 'ru', TODAY), /через 5 дней/);
  assert.equal(reviewText({ result: 'unchanged', dueOn: null }, 'ru', TODAY), '');
});

test('answers are sent in the format the server grades', () => {
  const q = (questionType) => ({ questionType });
  assert.equal(answerPayload(q('mcq'), 0), '0');
  assert.equal(answerPayload(q('true_false'), 1), '1');
  assert.equal(answerPayload(q('multi_select'), [1, 3]), '[1,3]');
  assert.equal(answerPayload(q('numeric'), ' -3,5 '), '-3,5');
  assert.equal(answerPayload(q('written'), ' javob '), 'javob');
  assert.deepEqual(JSON.parse(answerPayload(q('multipart_ab'), '{"a":" 4 ","b":"6"}')), { a: '4', b: '6' });
});

test('nothing is sent while the answer is empty or half written', () => {
  const q = (questionType) => ({ questionType });
  for (const [type, value] of [['mcq', null], ['mcq', undefined], ['multi_select', []], ['numeric', ''], ['numeric', 'abc'], ['written', '   '], ['multipart_ab', '{"a":"4","b":""}'], ['multipart_ab', 'broken']]) {
    assert.equal(answerPayload(q(type), value), null, `${type} ${JSON.stringify(value)}`);
  }
});

test('option marks, also for the first option and for several answers', () => {
  assert.deepEqual(optionMarks({ questionType: 'mcq', result: { correctOptionIndex: 0, userAnswer: '2' } }), { correct: [0], chosen: [2] });
  assert.deepEqual(optionMarks({ questionType: 'multi_select', result: { correctAnswer: '[1,3]', userAnswer: '[0, 1]' } }), { correct: [1, 3], chosen: [0, 1] });
  assert.deepEqual(optionMarks({ questionType: 'mcq', result: { locked: true, userAnswer: '1' } }), { correct: [], chosen: [1] });
});

test('explanation falls back to the other language and says so', () => {
  const both = { explanationUz: 'uz', explanationRu: 'ru' };
  assert.deepEqual(explanationOf(both, 'ru'), { text: 'ru', other: false });
  assert.deepEqual(explanationOf({ explanationUz: 'uz', explanationRu: ' ' }, 'ru'), { text: 'uz', other: true });
  assert.equal(explanationOf({}, 'uz'), null);
});

test('next question without an answer', () => {
  const list = [{ id: 'a', answered: true }, { id: 'b', answered: false }, { id: 'c', answered: true }, { id: 'd', answered: false }];
  assert.equal(nextUnanswered(list, 0), 1);
  assert.equal(nextUnanswered(list, 3), 1); // round to the ones left for later
  assert.equal(nextUnanswered(list, 1, new Set(['d'])), 1); // only itself is left
  assert.equal(nextUnanswered(list.map((q) => ({ ...q, answered: true })), 0), -1);
});

test('a daily set can be finished the next day, not later', () => {
  assert.equal(dailyExpired({ kind: 'daily', day: '2026-12-24' }, TODAY), false);
  assert.equal(dailyExpired({ kind: 'daily', day: '2026-12-23' }, TODAY), true);
  assert.equal(dailyExpired({ kind: 'topic', day: null }, TODAY), false);
});

const bank = [
  { examSystem: 'dtm', subject: 'matematika', topic: 'algebra' }, { examSystem: 'dtm', subject: 'fizika', topic: 'optika' }, { examSystem: 'dtm', subject: 'tarix', topic: null },
  { examSystem: 'milliy_sertifikat', subject: 'fizika', topic: null },
];
const scope = { examSystem: 'dtm', subjects: ['matematika', 'fizika'] };

test('practice form: defaults from the goal, a preset from another screen', () => {
  assert.deepEqual(initialChoice({ bank, scope, preset: {} }), { examSystem: 'dtm', subject: '', topics: [], difficulties: [], count: 10, source: undefined });
  const chosen = initialChoice({ bank, scope, preset: { subject: 'fizika', topic: 'optika' } });
  assert.deepEqual([chosen.examSystem, chosen.subject, chosen.topics], ['dtm', 'fizika', ['optika']]);
  // A topic without questions, or of another subject, is not chosen.
  assert.deepEqual(initialChoice({ bank, scope, preset: { subject: 'matematika', topic: 'optika' } }).topics, []);
  // The only subject of an exam needs no choice.
  assert.equal(initialChoice({ bank, scope, preset: { examSystem: 'milliy_sertifikat' } }).subject, 'fizika');
  // A goal whose exam has no questions yet.
  assert.equal(initialChoice({ bank, scope: { examSystem: 'sat', subjects: [] }, preset: {} }).examSystem, 'dtm');
  assert.equal(initialChoice({ bank: [], scope, preset: {} }).examSystem, null);
});

test('practice form: the request', () => {
  const base = { examSystem: 'dtm', subject: '', topics: [], difficulties: [], count: 10 };
  assert.deepEqual(practiceBody(base), { examSystem: 'dtm', count: 10 });
  assert.deepEqual(practiceBody({ ...base, subject: 'fizika', topics: ['optika'], difficulties: ['hard'] }), { examSystem: 'dtm', count: 10, subject: 'fizika', difficulties: ['hard'], topics: ['optika'] });
  assert.deepEqual(practiceBody({ ...base, topics: ['weak'], difficulties: ['hard'], count: 30 }), { examSystem: 'dtm', count: 30, focus: 'weak' });
});

test('title of a set', () => {
  assert.equal(configText({ subject: 'matematika', topics: [{ subject: 'matematika', topic: 'geometriya' }] }, 'ru'), 'Математика: Геометрия');
  assert.equal(configText({ examSystem: 'dtm', subject: null, topics: [] }, 'uz'), 'DTM');
  assert.equal(configText({}, 'uz'), '');
});

test('time counts only while running', () => {
  let now = 1000; const t = createTimer(() => now);
  t.start(); now += 4000; t.start(); now += 1000; t.stop(); now += 60_000; t.stop();
  assert.equal(t.ms(), 5000);
  t.start(); now += 500; assert.equal(t.ms(), 5500);
  t.reset(2000); now += 100; assert.equal(t.ms(), 2100); // goes on running from the stored time
});

test('drafts survive a reload, and a blocked storage is not an error', () => {
  const data = new Map();
  const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  writeDrafts('s1', { q1: { value: [1, 2], ms: 900 } }, storage);
  assert.deepEqual(readDrafts('s1', storage), { q1: { value: [1, 2], ms: 900 } });
  assert.deepEqual(readDrafts('s2', storage), {});
  writeDrafts('s1', {}, storage); assert.equal(data.size, 0);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
  assert.deepEqual(readDrafts('s1', blocked), {});
  assert.doesNotThrow(() => writeDrafts('s1', { a: { value: 1 } }, blocked));
});

test('a graded answer changes only its question', () => {
  const session = { status: 'in_progress', usage: { a: 1 }, questions: [{ id: 'a', answered: false, result: null }, { id: 'b', answered: false, result: null }] };
  const next = withAnswer(session, 'a', '2', { isCorrect: false, correctOptionIndex: 0, correctAnswer: null, explanationUz: 'x', status: 'in_progress', usage: { a: 2 } });
  assert.equal(next.questions[0].answered, true);
  assert.equal(next.questions[0].result.correctOptionIndex, 0);
  assert.deepEqual(next.questions[1], session.questions[1]);
  assert.deepEqual(next.usage, { a: 2 });
});
