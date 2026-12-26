// Analytics arithmetic (lib/learning/analytics.js): one definition of accuracy, periods, scores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAnalytics, buildMistakes, buildOverview, buildPacing, buildRecommendations, buildTrend, compareAccuracy, examScores, firstAnswers, onScale, readFacts, recentLevel, tally, topicRows } from '../../lib/learning/analytics.js';
import { classifyTopics, weakSummary } from '../../lib/learning/topics.js';

const NOW = Date.parse('2026-06-15T10:00:00Z') / 1000; const DAY = 86_400;
let id = 0;
const fact = (o = {}) => ({ questionId: `q${id += 1}`, sessionId: 's1', source: 'exam', examSystem: 'dtm', subject: 'matematika', topic: 'algebra', label: 'Algebra', subtopic: null, block: 'main1', points: 3.1, correct: true, answered: true, at: NOW - DAY, ms: 60_000, ...o });
const many = (n, right, o = {}) => Array.from({ length: n }, (_, i) => fact({ correct: i < right, ...o }));
const mock = (daysAgo, score, o = {}) => ({ test_id: o.test ?? `t${daysAgo}`, score, max_score: o.max === undefined ? 189 : o.max, completed_at: new Date((NOW - daysAgo * DAY) * 1000).toISOString(), mock_tests: { title: 'T', subject: 'Matematika|Fizika', exam_system: o.system || 'dtm' } });
const weak = { status: 'strong', topics: [], needed: 0 };
const page = (o) => buildAnalytics({ facts: [], scores: [], examSystem: 'dtm', days: 90, goal: null, weak, points: null, mock: null, doneSets: new Set(), examPace: 120, now: NOW, ...o });

test('rows of the database function become facts', () => {
  const [f] = readFacts([['q', 's', 'practice', 'dtm', 'fizika', null, null, null, 'main2', '2.1', 0, 1, 1700000000, null, 1]]);
  assert.deepEqual([f.questionId, f.source, f.topic, f.points, f.correct, f.answered, f.ms], ['q', 'practice', null, 2.1, false, true, null]);
});

test('only the first answer to a question in the period counts; an unanswered one is not an answer', () => {
  const list = [fact({ questionId: 'a', answered: false, correct: false, at: 1 }), fact({ questionId: 'a', correct: false, at: 2 }), fact({ questionId: 'a', correct: true, at: 3 })];
  assert.deepEqual(firstAnswers(list).map((f) => f.at), [2]);
  assert.deepEqual(firstAnswers(list, 3).map((f) => f.correct), [true]);
  assert.equal(firstAnswers(list, 0, 2).length, 0);
});

test('no percentage from a few answers', () => {
  assert.equal(tally(many(4, 4)).accuracy, null);
  assert.equal(tally(many(5, 3)).accuracy, 0.6);
  assert.deepEqual(tally([]), { total: 0, correct: 0, incorrect: 0, accuracy: null });
});

test('periods are compared like with like, and only with enough answers in both', () => {
  assert.equal(compareAccuracy(many(9, 9), many(30, 3)), null);
  assert.equal(compareAccuracy(many(30, 20), many(30, 10, { source: 'practice' })), null, 'mocks are not compared with practice');
  const up = compareAccuracy(many(40, 32), many(40, 16));
  assert.deepEqual([up.source, up.clear], ['exam', true]); assert.ok(Math.abs(up.delta - 0.4) < 1e-9);
  assert.equal(compareAccuracy(many(10, 6), many(10, 5)).clear, false, 'one more right answer out of ten is chance');
  assert.equal(compareAccuracy(many(10, 10), many(10, 10)).clear, false);
});

test('scores: every exam on its own scale', () => {
  assert.equal(onScale('dtm', 120.4, 189), 120.4);
  assert.equal(onScale('dtm', 120.4, null), 120.4);
  assert.equal(onScale('milliy_sertifikat', 20, 30), 50);
  assert.equal(onScale('milliy_sertifikat', 20, null), null, 'raw points without a maximum say nothing');
  assert.equal(onScale('sat', 11, 44), 25);
  const list = examScores([mock(1, 150), mock(20, 100, { test: 'x' }), mock(5, 140, { test: 'x' }), mock(2, 30, { system: 'milliy_sertifikat', max: 40 })], 'dtm');
  assert.deepEqual(list.map((s) => [s.value, s.repeat]), [[100, false], [140, true], [150, false]]);
  assert.deepEqual(recentLevel(list), { value: 125, basis: 'mocks', count: 2 }, 'a paper taken again does not raise the level');
  assert.equal(recentLevel([]), null);
});

test('overview: average, change, gap to the target; the target of another exam is not used', () => {
  const scores = examScores([mock(3, 130), mock(10, 110)], 'dtm');
  const o = buildOverview({ facts: many(10, 7), scores, examSystem: 'dtm', goal: { examSystem: 'dtm', targetScore: 160 }, now: NOW });
  assert.deepEqual([o.average, o.best, o.latest, o.change, o.mocks], [120, 130, 130, 20, 2]);
  assert.deepEqual([o.target.gap, o.accuracy.exam.accuracy, o.accuracy.practice.accuracy], [40, 0.7, null]);
  assert.equal(buildOverview({ facts: [], scores, examSystem: 'dtm', goal: { examSystem: 'sat', targetScore: 1400 }, now: NOW }).target, null);
  const sat = buildOverview({ facts: [], scores: examScores([mock(1, 30, { system: 'sat', max: 44 })], 'sat'), examSystem: 'sat', goal: { examSystem: 'sat', targetScore: 1400 }, now: NOW });
  assert.deepEqual([sat.target.comparable, sat.target.gap], [false, null]);
});

test('exam systems are never mixed', () => {
  const facts = [...many(12, 12), ...many(12, 0, { examSystem: 'milliy_sertifikat' })];
  const a = page({ facts });
  assert.deepEqual([a.subjects.length, a.subjects[0].total, a.subjects[0].accuracy], [1, 12, 1]);
  assert.equal(a.topics[0].total, 12); assert.equal(a.pacing.basis, 12);
});

test('topic figures are those of classifyTopics', () => {
  const facts = [...many(8, 2), ...many(12, 10, { topic: 'geometriya', label: 'Geometriya' }), ...many(3, 3, { topic: 'funksiyalar', label: 'Funksiyalar' }), ...many(4, 1, { topic: null, label: null })];
  const a = page({ facts });
  const expected = classifyTopics(topicRows(firstAnswers(facts)), { examSystem: 'dtm' });
  assert.deepEqual(a.topics.map((t) => [t.topic, t.total, t.correct, t.smoothed, t.category]), expected.map((t) => [t.topic, t.total, t.correct, t.smoothed, t.category]));
  assert.deepEqual(a.topics.map((t) => t.next), ['practise', 'keep', 'more']);
  assert.deepEqual([a.topics[2].needed, a.topics[2].accuracy, a.untagged], [2, null, 4]);
  assert.equal(a.subjects[0].total, 27, 'untagged answers still count for the subject');
});

test('period borders: the previous period is the equal one before it', () => {
  const facts = [...many(12, 3, { at: NOW - 40 * DAY }), ...many(12, 11, { at: NOW - 5 * DAY }), ...many(12, 0, { at: NOW - 70 * DAY })];
  const a = page({ facts, days: 30 });
  assert.deepEqual([a.subjects[0].total, a.trend.comparison.exam.previousTotal, a.trend.comparison.exam.clear], [12, 12, true]);
  assert.equal(page({ facts, days: 0 }).trend.comparison, null);
});

test('pacing leaves out missing and unusually long times and says what it rests on', () => {
  const few = buildPacing({ current: many(9, 9), all: [] });
  assert.deepEqual([few.status, few.needed, few.exam], ['insufficient', 1, undefined]);
  const current = [...many(10, 5), ...many(2, 2, { ms: null }), ...many(1, 1, { ms: 11 * 60_000 })];
  const p = buildPacing({ current, all: [...current, ...many(3, 0, { answered: false })] });
  assert.deepEqual([p.basis, p.excluded, p.exam.average, p.practice, p.unanswered.count, p.unanswered.total], [10, 3, 60, null, 3, 16]);
  assert.equal(p.speed, undefined, 'too few answers for speed groups');
});

test('speed is measured within the subject; blocks are averaged per paper', () => {
  const current = [...Array.from({ length: 30 }, (_, i) => fact({ ms: (i + 1) * 1000, correct: i >= 10 })), ...Array.from({ length: 30 }, (_, i) => fact({ subject: 'tarix', block: 'core', ms: (i + 1) * 5000, correct: i >= 10 }))];
  const p = buildPacing({ current, all: current });
  assert.deepEqual(p.speed.map((g) => [g.group, g.total]), [['fast', 20], ['usual', 20], ['slow', 20]]);
  assert.deepEqual([p.speed[0].accuracy, p.speed[2].accuracy], [0, 1]);
  assert.deepEqual(p.blocks.rows.map((b) => b.block), ['core', 'main1']);
});

test('mistakes: due, repeated, corrected and mastered', () => {
  const item = (o) => ({ subject: 'fizika', topic: 'optika', label: 'Optika', status: 'active', stage: 0, dueOn: '2026-06-15', wrongCount: 1, served: true, ...o });
  const m = buildMistakes([item(), item({ wrongCount: 3 }), item({ stage: 2, dueOn: '2026-06-20' }), item({ status: 'mastered', stage: 3, dueOn: null }), item({ served: false })], '2026-06-15');
  assert.deepEqual([m.total, m.due, m.repeated, m.corrected, m.mastered, m.stages], [5, 2, 1, 2, 1, [3, 0, 1, 0]]);
  assert.deepEqual([m.topics[0].questions, m.topics[0].mistakes], [5, 7]);
});

test('trend: equal parts cover the period; months follow the Tashkent calendar', () => {
  const facts = [...many(6, 3, { at: NOW - 80 * DAY }), ...many(6, 6, { at: NOW - 60 })];
  const parts = buildTrend({ facts, days: 90, now: NOW });
  assert.equal(parts.length, 6); assert.equal(parts.reduce((n, p) => n + p.exam.total, 0), 12);
  assert.deepEqual([parts[0].exam.accuracy, parts[1].exam.accuracy, parts[5].exam.accuracy], [0.5, null, 1]);
  // 31 May, 20:00 UTC is already 1 June in Tashkent.
  const months = buildTrend({ facts: many(5, 5, { at: Date.parse('2026-05-31T20:00:00Z') / 1000 }), days: 0, now: NOW });
  assert.deepEqual(months.map((p) => [p.from, p.exam.total]), [['2026-06-01', 5]]);
  assert.deepEqual(buildTrend({ facts: [], days: 0, now: NOW }), []);
});

test('recommendations follow the data', () => {
  const base = { weak, due: 0, points: null, mock: { id: 'm' }, scores: [], pacing: { unanswered: { count: 0, total: 0, rate: null } }, now: NOW, hasGoal: false };
  assert.deepEqual(buildRecommendations(base).map((r) => r.kind), ['mock', 'goal']);
  const busy = buildRecommendations({ ...base, due: 4, hasGoal: true, scores: examScores([mock(3, 100)], 'dtm'), weak: { status: 'ready', topics: [{ subject: 'fizika', topic: 'optika', total: 8, correct: 2 }] }, pacing: { unanswered: { count: 20, total: 90, rate: 20 / 90 } } });
  assert.deepEqual(busy.map((r) => r.kind), ['review', 'topic', 'unanswered', 'plan'], 'a mock three days ago is recent enough');
});

test('questions without topics: revise mistakes, not answer more', () => {
  const summary = weakSummary([], { untagged: true });
  assert.equal(summary.status, 'untagged');
  const base = { weak: summary, points: null, mock: null, scores: [], pacing: { unanswered: { count: 0, total: 0, rate: null } }, now: NOW, hasGoal: true };
  assert.deepEqual(buildRecommendations({ ...base, due: 10 }).map((r) => r.kind), ['review', 'plan']);
  assert.deepEqual(buildRecommendations({ ...base, due: 0 }).map((r) => r.kind), ['plan'], 'no revision is offered when nothing is due');
});

test('a student without any answers gets an empty page, not an error', () => {
  const a = page({});
  assert.deepEqual([a.overview.average, a.subjects, a.topics, a.pacing.status, a.mistakes.total, a.strongest], [null, [], [], 'insufficient', 0, null]);
});
