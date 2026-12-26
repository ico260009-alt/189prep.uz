// Points map (lib/learning/points.js): weights from the scoring rules, topic frequency from the
// papers, careful gains.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPointsMap, reachable, timeFactorOf, topOpportunity, MAX_GAIN } from '../../lib/learning/points.js';
import { examScores } from '../../lib/learning/analytics.js';
import { classifyTopics } from '../../lib/learning/topics.js';

const NOW = Date.parse('2026-06-15T10:00:00Z') / 1000;
const paper = (testId, { topicless = false } = {}) => Array.from({ length: 90 }, (_, i) => {
  const [block, subject, topics] = i < 10 ? ['core', 'ona_tili', ['fonetika']] : i < 20 ? ['core', 'matematika', ['algebra', 'geometriya']] : i < 30 ? ['core', 'tarix', ['qadimgi']]
    : i < 60 ? ['main1', 'matematika', ['algebra', 'algebra', 'geometriya']] : ['main2', 'fizika', ['optika', 'dinamika']];
  const topic = topicless ? null : topics[i % topics.length];
  return { testId, subject, topic, label: topic, block, points: 1 };
});
const stat = (subject, topic, total, correct, examSystem = 'dtm') => ({ examSystem, subject, topic, label: topic, total, correct });
const goal = (o = {}) => ({ examSystem: 'dtm', targetScore: 160, daysLeft: 100, currentLevel: null, ...o });
const map = ({ stats = [], examSystem = 'dtm', ...o } = {}) => buildPointsMap({ examSystem, subjects: ['ona_tili', 'matematika', 'tarix', 'fizika'], main: ['matematika', 'fizika'], goal: goal(), bank: [...paper('a'), ...paper('b')], stats, topics: classifyTopics(stats, { examSystem }), now: NOW, ...o });
const near = (a, b, e = 0.051) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

test('the gain is capped, limited by what is missing, smaller with few answers', () => {
  assert.ok(reachable(0.1, 1000) <= MAX_GAIN && reachable(0.1, 1000) > 0.19);
  near(reachable(0.9, 1000), 0.05, 0.001);
  assert.ok(reachable(0.4, 5) < reachable(0.4, 20));
  assert.equal(reachable(1, 50), 0);
  assert.equal(reachable(0.3, 0), 0);
});

test('time left: no change with a month or more, or no date; less in proportion before that', () => {
  assert.deepEqual([null, undefined, -5, 200, 30, 15, 0].map(timeFactorOf), [1, 1, 1, 1, 1, 0.5, 0]);
});

test('DTM: questions expected and points follow the blocks of the exam', () => {
  const stats = [stat('matematika', 'algebra', 20, 10), stat('fizika', 'optika', 20, 10), stat('tarix', 'qadimgi', 20, 10)];
  const m = map({ stats }); const of = (t) => m.opportunities.find((o) => o.topic === t);
  // Algebra: half of the 10 compulsory questions (1.1) and two thirds of the 30 main ones (3.1).
  assert.equal(of('algebra').questions, 25); near(of('algebra').worth, 5 * 1.1 + 20 * 3.1);
  assert.equal(of('optika').questions, 15); near(of('optika').worth, 15 * 2.1);
  assert.equal(of('qadimgi').questions, 10); near(of('qadimgi').worth, 11);
  near(of('algebra').gain, 67.5 * 0.2 * (20 / 24));
  assert.deepEqual(m.opportunities.map((o) => o.topic), ['algebra', 'optika', 'qadimgi']);
  assert.equal(m.bySubject.reduce((n, s) => n + s.worth, 0), 189);
});

test('the order of the main subjects decides the weight', () => {
  const stats = [stat('fizika', 'optika', 20, 10)];
  const second = map({ stats }).opportunities[0]; const first = map({ stats, main: ['fizika', 'matematika'] }).opportunities[0];
  near(second.worth, 15 * 2.1); near(first.worth, 15 * 3.1);
});

test('a topic without enough answers is listed without an estimate', () => {
  const m = map({ stats: [stat('fizika', 'optika', 4, 0)] });
  assert.equal(m.status, 'insufficient'); assert.equal(m.opportunities.length, 0);
  const u = m.unknown.find((x) => x.topic === 'optika');
  assert.deepEqual([u.total, u.needed, 'gain' in u], [4, 1, false]);
  assert.ok(m.unknown.some((x) => x.topic === 'algebra' && x.total === 0));
  assert.deepEqual(topOpportunity(m), { status: 'insufficient', top: null });
});

test('papers without topics: the estimate is for the whole subject and says so', () => {
  const m = map({ bank: paper('a', { topicless: true }), stats: [stat('fizika', null, 20, 8)] });
  const [o] = m.opportunities;
  assert.deepEqual([o.subject, o.topic, o.blockLevel, o.questions], ['fizika', null, true, 30]);
  assert.ok(m.assumptions.find((a) => a.code === 'block_level').subjects.includes('fizika'));
});

test('answers and papers of another exam change nothing', () => {
  const stats = [stat('matematika', 'algebra', 20, 10)];
  const mixed = [...stats, stat('matematika', 'algebra', 40, 0, 'milliy_sertifikat')];
  assert.deepEqual(map({ stats: mixed }), map({ stats }));
});

test('certificate: raw points are shown on the 75-point scale; a subject is an exam of its own', () => {
  const bank = Array.from({ length: 40 }, (_, i) => ({ testId: i < 20 ? 'a' : 'b', subject: 'matematika', topic: i % 2 ? 'algebra' : 'geometriya', label: 'x', block: null, points: 2 }));
  const stats = [stat('matematika', 'algebra', 20, 10, 'milliy_sertifikat')];
  const m = map({ examSystem: 'milliy_sertifikat', subjects: ['matematika'], main: ['matematika'], bank, stats, goal: goal({ examSystem: 'milliy_sertifikat', targetScore: 60 }) });
  const [o] = m.opportunities;
  assert.deepEqual([o.questions, o.worth, m.scale.unit], [10, 37.5, 'milliy75']); near(o.gain, 37.5 * 0.2 * (20 / 24));
  const two = map({ examSystem: 'milliy_sertifikat', subjects: ['matematika', 'fizika'], bank: [...bank, ...bank.map((q) => ({ ...q, testId: `${q.testId}f`, subject: 'fizika' }))], stats, goal: goal({ examSystem: 'milliy_sertifikat', targetScore: 60 }) });
  assert.deepEqual([two.current, two.gap, two.bySubject[0].worth], [null, null, 75]);
});

test('SAT: no gap is stated because its points cannot be converted', () => {
  const bank = Array.from({ length: 20 }, (_, i) => ({ testId: 'a', subject: 'matematika', topic: 'algebra', label: 'x', block: null, points: 1, i }));
  const m = map({ examSystem: 'sat', subjects: ['matematika'], bank, stats: [stat('matematika', 'algebra', 20, 10, 'sat')], goal: goal({ examSystem: 'sat', targetScore: 1400 }) });
  assert.deepEqual([m.scale.unit, m.gap, m.target], ['percent', null, 1400]);
});

test('current level: mocks, then answers, then what the student wrote', () => {
  const stats = [stat('matematika', 'algebra', 20, 10), stat('fizika', 'optika', 20, 10), stat('tarix', 'qadimgi', 20, 10), stat('ona_tili', 'fonetika', 20, 10)];
  const scores = examScores([{ test_id: 'a', score: 120, max_score: 189, completed_at: new Date((NOW - 86_400) * 1000).toISOString(), mock_tests: { exam_system: 'dtm' } }], 'dtm');
  assert.deepEqual([map({ stats, scores }).current.basis, map({ stats, scores }).gap], ['mocks', 40]);
  const byAnswers = map({ stats }).current; assert.equal(byAnswers.basis, 'answers'); near(byAnswers.value, 94.5);
  assert.deepEqual(map({ goal: goal({ currentLevel: 90 }) }).current, { value: 90, basis: 'self', count: 0 });
  assert.equal(map().current, null);
});

test('close to the exam: gains shrink and what is nearly known comes first', () => {
  const stats = [stat('matematika', 'algebra', 30, 3), stat('fizika', 'optika', 30, 20)];
  const far = map({ stats }); const near15 = map({ stats, goal: goal({ daysLeft: 15 }) });
  assert.equal(far.order[0].topic, 'algebra'); assert.equal(near15.order[0].topic, 'optika');
  near(near15.opportunities[0].gain, far.opportunities[0].gain / 2, 0.11);
  assert.deepEqual(near15.order.map((o) => o.topic), ['optika'], 'a topic that is hardly known is not called nearly known');
  const last = map({ stats, goal: goal({ daysLeft: 0 }) });
  assert.deepEqual([last.opportunities.length, last.status, topOpportunity(last).status], [0, 'exam_day', 'exam_day']);
  assert.equal(map({ goal: goal({ daysLeft: 0 }) }).status, 'insufficient');
  assert.ok(map({ stats, goal: goal({ daysLeft: null }) }).assumptions.some((a) => a.code === 'no_date'));
});

test('the gains never add up to more than the points that are left', () => {
  const stats = [['matematika', 'algebra'], ['matematika', 'geometriya'], ['fizika', 'optika'], ['fizika', 'dinamika']].map(([s, t]) => stat(s, t, 30, 15));
  const score = { score: 186, max: 189, value: 186, completedAt: new Date((NOW - 86_400) * 1000).toISOString() };
  const m = map({ stats, scores: [score] }); const sum = (rows) => rows.reduce((n, o) => n + (o.gain || 0), 0);
  assert.equal(m.current.value, 186); near(sum(m.opportunities), 3, 0.21); near(sum(m.bySubject), 3, 0.21);
  assert.deepEqual(m.opportunities.map((o) => o.topic), map({ stats }).opportunities.map((o) => o.topic), 'the same order');
});

test('no published papers for the subjects', () => {
  assert.equal(map({ examSystem: 'sat', subjects: ['fizika'], bank: [] }).status, 'no_papers');
});

test('the top step carries one topic only', () => {
  const m = map({ stats: [stat('matematika', 'algebra', 20, 5), stat('fizika', 'optika', 20, 10)] });
  const t = topOpportunity(m);
  assert.deepEqual(Object.keys(t).sort(), ['scale', 'status', 'top']);
  assert.deepEqual([t.top.topic, t.top.reason], ['algebra', 'weak']);
});
