// The one definition of a weak topic (lib/learning/topics.js), the next step, and the goal and
// calendar rules of shared/learning.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTopics, weakSummary, weakestTopics, smooth, reliabilityOf, categoryOf, DEFAULT_SETTINGS } from '../../lib/learning/topics.js';
import { nextAction } from '../../lib/learning/nextAction.js';
import { validateGoal, tashkentDay, daysBetween, addDays, isoWeekday, goalSubjects } from '../../shared/learning.js';

const row = (topic, correct, total, more = {}) => ({ examSystem: 'dtm', subject: 'matematika', topic, label: topic, correct, total, ...more });
const find = (list, topic) => list.find((t) => t.topic === topic);

describe('weak topics', () => {
  test('fewer than 5 answers say nothing, 5 to 9 are provisional, from 10 on standard', () => {
    const t = classifyTopics([row('a', 0, 4), row('b', 1, 5), row('c', 1, 9), row('d', 1, 10)]);
    assert.deepEqual(['a', 'b', 'c', 'd'].map((k) => find(t, k).reliability), ['insufficient', 'provisional', 'provisional', 'standard']);
    const a = find(t, 'a');
    assert.deepEqual([a.accuracy, a.category, a.total, a.correct], [null, null, 4, 0], 'no percentage, only the count');
    assert.equal(find(t, 'b').accuracy, 0.2);
    assert.deepEqual([4, 5, 9, 10].map((n) => reliabilityOf(n)), ['insufficient', 'provisional', 'provisional', 'standard']);
  });
  test('the thresholds come from the settings', () => {
    const settings = { ...DEFAULT_SETTINGS, weak_min_sample: 2, weak_standard_sample: 3 };
    assert.deepEqual(classifyTopics([row('a', 0, 2), row('b', 3, 3)], { settings }).map((t) => t.reliability), ['provisional', 'standard']);
  });
  test('one wrong answer is not a weaker topic than 3 of 20', () => {
    const t = classifyTopics([row('one', 0, 1), row('many', 3, 20), row('good', 18, 20)]);
    assert.deepEqual(t.map((x) => x.topic), ['many', 'good', 'one']);
    assert.deepEqual(weakSummary(t).topics.map((x) => x.topic), ['many']);
  });
  test('few answers are pulled towards the subject, so 1 of 5 is not called weaker than 7 of 40', () => {
    const t = classifyTopics([row('small', 1, 5), row('large', 7, 40), row('rest', 55, 60)]);
    assert.deepEqual(t.slice(0, 2).map((x) => x.topic), ['large', 'small']);
    assert.equal(find(t, 'small').accuracy, 0.2, 'what the student sees is the real figure');
    assert.equal(smooth(0, 0, 0.5), 0.5);
    assert.deepEqual([0.49, 0.5, 0.74, 0.75].map(categoryOf), ['weak', 'medium', 'medium', 'strong']);
  });
  test('exam systems and subjects are kept apart', () => {
    const rows = [row('algebra', 1, 20), row('algebra', 20, 20, { examSystem: 'sat' }), row('optika', 5, 20, { subject: 'fizika' })];
    const all = classifyTopics(rows);
    assert.deepEqual(all.map((t) => `${t.examSystem}:${t.topic}:${t.correct}`), ['dtm:algebra:1', 'dtm:optika:5', 'sat:algebra:20']);
    assert.deepEqual(classifyTopics(rows, { examSystem: 'sat' }).map((t) => t.category), ['strong']);
    assert.deepEqual(classifyTopics(rows, { examSystem: 'dtm', subjects: ['fizika'] }).map((t) => t.topic), ['optika']);
    // The other exam's answers do not move this one's baseline.
    assert.equal(all[0].smoothed, classifyTopics([rows[0]])[0].smoothed);
  });
  test('answers without a topic count for the subject but are never a topic', () => {
    const t = classifyTopics([row(null, 1, 30), row('a', 3, 6)]);
    assert.deepEqual(t.map((x) => x.topic), ['a']);
    assert.ok(t[0].smoothed < smooth(3, 6, 0.5));
    assert.deepEqual(classifyTopics([row('a', 1, 9, { subject: null })]), []);
  });
  test('the summary: ready, not enough answers, nothing weak', () => {
    const rows = [row('a', 2, 10), row('b', 5, 10), row('c', 6, 10), row('d', 4, 10), row('e', 10, 10)];
    const ready = weakSummary(classifyTopics(rows));
    assert.deepEqual([ready.status, ready.topics.map((t) => t.topic), ready.answered, ready.needed], ['ready', ['a', 'd', 'b'], 50, 0]);
    assert.equal(weakSummary(classifyTopics(rows), { limit: 5 }).topics.length, 4, 'a strong topic is never listed');
    const few = weakSummary(classifyTopics([row('a', 0, 3), row('b', 1, 1)]));
    assert.deepEqual([few.status, few.topics, few.needed, few.minSample], ['insufficient', [], 2, 5]);
    assert.deepEqual([weakSummary([]).status, weakSummary([]).needed], ['insufficient', 5]);
    assert.equal(weakSummary(classifyTopics([row('a', 20, 20)])).status, 'strong');
    assert.deepEqual(weakestTopics([], 3), []);
  });
});

describe('the next step', () => {
  const base = { daily: { status: 'completed', answered: 10, total: 10 }, reviews: { due: 0 }, usage: { practice: { remaining: 20 }, review: { remaining: 10 } }, weak: { status: 'insufficient', topics: [] }, mock: null };
  const kind = (x) => nextAction({ ...base, ...x }).kind;
  test('what was started comes first, then the plan, the daily set, reviews, a weak topic, a mock', () => {
    const weak = { status: 'ready', topics: [{ topic: 'a' }] }; const mock = { id: 1, title: 'M' }; const unfinishedPractice = { id: 's', kind: 'topic', answered: 1, total: 5 };
    const open = { daily: { status: 'in_progress', answered: 3, total: 10, sessionId: 'd' }, reviews: { due: 4 }, weak, mock, unfinishedPractice };
    assert.equal(kind({ ...open, unfinishedExam: { testId: 1 } }), 'continue_exam');
    assert.equal(kind(open), 'continue_daily');
    const rest = { ...open, daily: { status: 'not_started', answered: 0, total: 10 } };
    assert.equal(kind(rest), 'continue_practice');
    assert.equal(kind({ ...rest, unfinishedPractice: null, plan: { status: 'ready', today: [{ status: 'completed' }, { status: 'pending', kind: 'topic' }] } }), 'plan_task');
    assert.equal(kind({ ...rest, unfinishedPractice: null, plan: { status: 'locked', today: [{ status: 'pending', kind: 'topic' }] } }), 'daily', 'the preview decides nothing');
    assert.equal(kind({ ...rest, unfinishedPractice: null }), 'daily');
    assert.equal(kind({ reviews: { due: 4 }, weak, mock }), 'review');
    assert.equal(kind({ weak, mock }), 'weak_topic');
    assert.equal(kind({ mock }), 'mock');
    assert.equal(kind({}), 'done');
  });
  test('nothing is offered that the allowance does not permit', () => {
    const usage = { practice: { remaining: 0 }, review: { remaining: 0 } };
    assert.equal(kind({ usage, reviews: { due: 4 }, weak: { status: 'ready', topics: [{}] } }), 'done');
    assert.equal(nextAction({ ...base, reviews: { due: 30 }, usage: { practice: {}, review: { remaining: 3 } } }).count, 3);
    assert.equal(nextAction({ ...base, reviews: { due: 30 }, usage: { practice: { remaining: null }, review: { remaining: null } } }).count, 30, 'premium');
    assert.equal(kind({ daily: { status: 'not_started', available: false } }), 'done');
    // A set that needs the used-up allowance waits for tomorrow; the free ones come first.
    const open = (k) => ({ usage, daily: { status: 'not_started', total: 10 }, unfinishedPractice: { id: 's', kind: k, answered: 1, total: 5 } });
    assert.deepEqual(['topic', 'review', 'retry', 'daily'].map((k) => kind(open(k))), ['daily', 'daily', 'continue_practice', 'continue_practice']);
  });
  test('a weak topic without questions, or done today, gives way to the next one', () => {
    const topics = [{ topic: 'a', available: 0 }, { topic: 'b', available: 9, doneToday: true }, { topic: 'c', available: 9 }];
    assert.equal(nextAction({ ...base, weak: { status: 'ready', topics } }).topic.topic, 'c');
    assert.equal(kind({ weak: { status: 'ready', topics: topics.slice(0, 2) }, mock: { id: 1 } }), 'mock');
  });
});

describe('goals and days', () => {
  const today = '2027-03-10';
  const check = (input, current) => validateGoal(input, { today, current });
  test('a whole goal', () => {
    const r = check({ examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: '165,5', examDateKind: 'exact', examDate: '2027-07-15', minutesPerDay: 45, studyDays: [3, 1, 3], currentLevel: 90, status: 'completed' });
    assert.deepEqual(r, { errors: {}, value: { examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: '165.5', currentLevel: 90, examDateKind: 'exact', examDate: '2027-07-15', examPeriod: null, minutesPerDay: 45, studyDays: [1, 3], status: 'completed' } });
  });
  test('what is refused', () => {
    const e = (input, current) => check(input, current).errors;
    assert.deepEqual(e({ examSystem: 'toefl' }), { examSystem: 'required' });
    assert.deepEqual(e({ examSystem: 'dtm', subjects: ['matematika'] }), { subjects: 'pair' });
    assert.deepEqual([190, 0, 'x', 100.05].map((targetScore) => e({ examSystem: 'dtm', targetScore }).targetScore), ['score_range', 'score_range', 'score_invalid', 'score_step']);
    assert.deepEqual([e({ examSystem: 'ielts', targetScore: 6.3 }).targetScore, e({ examSystem: 'sat', targetScore: 1450 }).targetScore], ['score_step', undefined]);
    assert.deepEqual(['2027-03-09', '2027-02-30', '2035-01-01', undefined].map((examDate) => e({ examDateKind: 'exact', examDate }).examDate), ['past', 'required', 'too_far', 'required']);
    assert.deepEqual([{ minutesPerDay: 5 }, { studyDays: [8] }, { studyDays: [] }, { status: 'pending' }, { status: 'completed' }].map((x) => Object.keys(e(x)).join()), ['minutesPerDay', 'studyDays', 'studyDays', 'status', 'examSystem,subjects']);
    for (const junk of [null, undefined, 'x', 5, []]) assert.deepEqual(check(junk), { errors: {}, value: {} });
  });
  test('an approximate date counts from the first of the month, or from today; unknown clears it', () => {
    assert.equal(check({ examDateKind: 'approximate', examPeriod: '2027-06' }).value.examDate, '2027-06-01');
    assert.equal(check({ examDateKind: 'approximate', examPeriod: '2027-03' }).value.examDate, today);
    assert.deepEqual(check({ examDateKind: 'unknown' }).value, { examDateKind: 'unknown', examDate: null, examPeriod: null });
  });
  test('another exam drops a target that it cannot have', () => {
    assert.equal(check({ examSystem: 'ielts' }, { examSystem: 'dtm', targetScore: 160 }).value.targetScore, null);
    assert.equal(check({ examSystem: 'milliy_sertifikat' }, { examSystem: 'dtm', targetScore: 60 }).value.targetScore, null, '60 of 189 is not 60 of 75');
  });
  test('days are Tashkent days', () => {
    assert.deepEqual([tashkentDay(new Date('2027-03-10T18:59:59Z')), tashkentDay(new Date('2027-03-10T19:00:00Z'))], ['2027-03-10', '2027-03-11']);
    assert.deepEqual([daysBetween('2027-02-28', '2027-03-01'), addDays('2027-12-31', 1), isoWeekday('2027-03-07'), isoWeekday('2027-03-08')], [1, '2028-01-01', 7, 1]);
    assert.deepEqual(goalSubjects({ examSystem: 'dtm', subjects: ['matematika', 'fizika'] }), ['matematika', 'fizika', 'ona_tili', 'tarix']);
  });
});

test('an inherited name is not an exam system, and a new exam clears the level of the old one', () => {
  for (const examSystem of ['constructor', 'toString', '__proto__']) assert.equal(validateGoal({ examSystem }).errors.examSystem, 'required', examSystem);
  const current = { examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: 150, currentLevel: 90 };
  assert.deepEqual(validateGoal({ examSystem: 'ielts' }, { current }).value, { examSystem: 'ielts', targetScore: null, currentLevel: null });
});

test('answers to questions without topics: more answers will not help, and the summary says so', () => {
  assert.equal(weakSummary([], { untagged: true }).status, 'untagged');
  assert.equal(weakSummary([]).status, 'insufficient');
});
