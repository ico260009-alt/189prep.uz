// The study plan (lib/learning/planner.js) on fixed dates. 2027-03-01 is a Monday.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, examState, planInputs, replanReason, topicCandidates, topicKey } from '../../lib/learning/planner.js';
import { addDays, daysBetween, isoWeekday } from '../../shared/learning.js';

const MON = '2027-03-01';
const goalOf = (g = {}) => ({ examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: 150, examDate: '2027-06-20', examDateKind: 'exact', examPeriod: null, minutesPerDay: 45, studyDays: [1, 2, 3, 4, 5, 6], ...g });
const T = (subject, topic, category = null, weight = 1, count = 60) => ({ subject, topic, category, weight, count });
const TOPICS = [T('matematika', 'geometriya', 'weak', 2.2), T('matematika', 'trigonometriya', 'weak', 2), T('matematika', 'algebra', 'strong', 0.2), T('fizika', 'optika', 'weak', 1.6), T('fizika', 'dinamika', 'medium', 1), T('tarix', 'temuriylar', null, 0.5)];
const MOCKS = [1, 2, 3, 4].map((n) => ({ id: `m${n}`, title: `Mock ${n}`, minutes: 180, questions: 90 }));
const plan = (o = {}) => buildPlan({ today: MON, goal: goalOf(), topics: TOPICS, mocks: MOCKS, reviews: { due: 12, byDay: {} }, ...o });
const byDay = (tasks) => { const m = {}; for (const t of tasks) (m[t.day] ||= []).push(t); return m; };
const sum = (list) => list.reduce((n, t) => n + t.minutes, 0);
const kinds = (list = []) => list.map((t) => t.kind);

// What must be true of every plan.
function check({ tasks }, goal, today = MON) {
  for (const [day, list] of Object.entries(byDay(tasks))) {
    assert.ok(goal.studyDays.includes(isoWeekday(day)), `${day} is a rest day`);
    assert.ok(day >= today, `${day} has passed`);
    const mock = list.find((t) => t.kind === 'mock');
    if (mock && mock.minutes > goal.minutesPerDay) {
      assert.equal(mock.payload.long, true, 'a longer day says so'); assert.equal(list.length, 1, 'nothing else on a long mock day');
    } else assert.ok(sum(list) <= goal.minutesPerDay, `${day}: ${sum(list)} of ${goal.minutesPerDay} min`);
    assert.ok(list.filter((t) => t.kind === 'daily').length <= 1);
    for (const t of list) assert.ok(t.minutes >= 1 && (t.questionCount === null || t.questionCount >= 1), JSON.stringify(t));
  }
}

describe('a normal plan', () => {
  test('fits the minutes, keeps rest days free, covers two weeks', () => {
    for (const minutesPerDay of [10, 15, 30, 45, 60, 90, 300]) for (const studyDays of [[1, 2, 3, 4, 5, 6, 7], [1, 3, 5], [6], [2, 4, 6, 7]]) {
      const goal = goalOf({ minutesPerDay, studyDays }); const p = plan({ goal });
      check(p, goal);
      const days = Object.keys(byDay(p.tasks));
      assert.equal(p.until, '2027-03-14');
      assert.equal(days.length, studyDays.length * 2, `${minutesPerDay} min: every study day has work`);
    }
  });

  test('is the same for the same data, in any order of topics', () => {
    assert.deepEqual(plan(), plan());
    assert.deepEqual(plan(), plan({ topics: [...TOPICS].reverse() }));
  });

  test('weak topics come most often and none on two study days in a row', () => {
    const { tasks } = plan({ mocks: [], goal: goalOf({ minutesPerDay: 60 }) });
    const topics = tasks.filter((t) => t.kind === 'topic');
    const count = (topic) => topics.filter((t) => t.topic === topic).length;
    assert.ok(count('geometriya') > count('algebra'));
    assert.ok(count('geometriya') >= 3 && new Set(topics.map((t) => t.topic)).size >= 4, 'weak ones often, others too');
    const days = Object.entries(byDay(topics)).sort();
    for (let i = 1; i < days.length; i++) for (const t of days[i][1]) assert.ok(!(daysBetween(days[i - 1][0], days[i][0]) === 1 && days[i - 1][1].some((x) => x.topic === t.topic)), `${t.topic} on ${days[i][0]}`);
    assert.ok(tasks.some((t) => t.kind === 'mixed'));
  });

  test('a topic without questions is never planned; without any, only what is possible', () => {
    const catalog = { topics: [{ examSystem: 'dtm', subject: 'fizika', topic: 'optika', count: 0, points: 2.1 }, { examSystem: 'dtm', subject: 'fizika', topic: 'dinamika', count: 4, points: 2.1 }, { examSystem: 'sat', subject: 'fizika', topic: 'x', count: 9, points: 1 }] };
    const topics = topicCandidates({ catalog, scope: { examSystem: 'dtm', subjects: ['fizika'] }, classified: [], goal: goalOf() });
    assert.deepEqual(topics.map(topicKey), ['fizika|dinamika']);
    const small = plan({ topics, mocks: [] }).tasks.filter((t) => ['topic', 'mixed'].includes(t.kind));
    assert.ok(small.length > 0 && small.every((t) => t.questionCount <= 4));
    const none = plan({ topics: [], mocks: [], reviews: { due: 0, byDay: {} }, daily: { available: false, done: false } });
    assert.deepEqual(none.tasks, []);
  });

  test('subjects without topics get practice of the subject', () => {
    const topics = topicCandidates({ catalog: { topics: [{ examSystem: 'milliy_sertifikat', subject: 'fizika', topic: null, count: 30, points: 1 }] }, scope: { examSystem: 'milliy_sertifikat', subjects: ['fizika'] }, classified: [], goal: goalOf() });
    const own = plan({ topics, mocks: [] }).tasks.filter((t) => t.subject);
    assert.ok(own.length > 0 && own.every((t) => t.kind === 'mixed' && t.topic === null && t.subject === 'fizika'));
  });

  test('the points map decides between topics when it is there', () => {
    const catalog = { topics: ['a', 'b', 'c'].map((topic) => ({ examSystem: 'dtm', subject: 'fizika', topic, count: 9, points: 1 })) };
    const weight = (gains) => Object.fromEntries(topicCandidates({ catalog, scope: { examSystem: 'dtm', subjects: [] }, classified: [], goal: goalOf(), gains }).map((t) => [t.topic, t.weight]));
    const w = weight(new Map([['fizika|a', 1], ['fizika|b', 6]]));
    assert.ok(w.b > w.c && w.c > w.a, JSON.stringify(w));
    assert.equal(weight(null).a, weight(null).b);
  });

  test('a topic the student added comes in at once and often, a strong one is not forced', () => {
    const focus = [{ subject: 'tarix', topic: 'temuriylar' }];
    const at = (p) => p.tasks.filter((t) => t.topic === 'temuriylar').length;
    assert.ok(at(plan({ focus, mocks: [] })) > at(plan({ mocks: [] })));
    assert.equal(plan({ focus, mocks: [] }).tasks.find((t) => t.kind === 'topic').topic, 'temuriylar');
    assert.equal(plan({ focus: [{ subject: 'matematika', topic: 'algebra' }], mocks: [] }).tasks.find((t) => t.kind === 'topic').topic, 'geometriya');
  });

  test('reviews are capped a day and follow the schedule', () => {
    const big = plan({ reviews: { due: 200, byDay: {} }, mocks: [] });
    for (const t of big.tasks.filter((x) => x.kind === 'review')) assert.ok(t.questionCount <= 15);
    const later = plan({ reviews: { due: 0, byDay: { '2027-03-04': 12 } }, mocks: [] }).tasks.filter((t) => t.kind === 'review');
    assert.deepEqual(later.map((t) => [t.day, t.questionCount]), [['2027-03-04', 7]]); // the daily set takes 5
  });
});

describe('fifteen minutes a day', () => {
  const goal = goalOf({ minutesPerDay: 15 });
  test('daily sets, short reviews, and a real topic session every third day', () => {
    const p = plan({ goal, reviews: { due: 60, byDay: {} } }); check(p, goal);
    const days = Object.values(byDay(p.tasks));
    assert.ok(days.every((l) => l.length <= 2));
    const topic = p.tasks.filter((t) => t.kind === 'topic');
    assert.ok(topic.length >= 2 && topic.every((t) => t.questionCount === 10 && t.minutes === 15));
    assert.ok(p.tasks.filter((t) => t.kind === 'daily').length >= 5);
  });
  test('a 180-minute paper is a labelled long day, once a fortnight', () => {
    const mocks = plan({ goal }).tasks.filter((t) => t.kind === 'mock');
    assert.equal(mocks.length, 1);
    assert.equal(mocks[0].minutes, 180); assert.equal(mocks[0].payload.long, true); assert.equal(mocks[0].day, '2027-03-06');
  });
});

describe('mocks', () => {
  test('on a weekend, analysed on the next study day', () => {
    const { tasks } = plan(); const days = byDay(tasks);
    assert.deepEqual(kinds(days['2027-03-06']), ['mock']);
    assert.equal(days['2027-03-08'][0].kind, 'analysis');
    assert.equal(days['2027-03-08'][0].payload.testId, 'm1');
  });
  test('a day long enough holds the paper and its analysis; then it is weekly', () => {
    const goal = goalOf({ minutesPerDay: 240 }); const p = plan({ goal }); check(p, goal);
    const mocks = p.tasks.filter((t) => t.kind === 'mock');
    assert.deepEqual(mocks.map((t) => [t.day, t.payload.long, t.payload.testId]), [['2027-03-06', false, 'm1'], ['2027-03-13', false, 'm2']]);
    assert.ok(byDay(p.tasks)['2027-03-06'].some((t) => t.kind === 'analysis'));
  });
  test('not soon after the last one, and none without papers', () => {
    const lastMock = { day: '2027-02-28', sessionId: 's', testId: 'm9', title: 'x', minutes: 180 };
    const p = plan({ lastMock });
    assert.equal(p.tasks.filter((t) => t.kind === 'mock').length, 0);
    assert.equal(p.tasks[0].kind, 'analysis'); assert.equal(p.tasks[0].payload.sessionId, 's');
    assert.equal(plan({ mocks: [] }).tasks.some((t) => t.kind === 'mock' || t.kind === 'analysis'), false);
  });
  test('a planned mock keeps its day when the plan is adjusted', () => {
    const first = plan().tasks.map((t, i) => ({ ...t, id: i, status: 'pending' }));
    const again = plan({ today: '2027-03-06', existing: first });
    assert.deepEqual(again.tasks.filter((t) => t.kind === 'mock').map((t) => [t.day, t.payload.testId])[0], ['2027-03-06', 'm1']);
  });
});

describe('close to the exam', () => {
  const goal = goalOf({ examDate: '2027-03-11' }); // in 10 days
  test('revision of known topics, one last mock, a light day before', () => {
    const p = plan({ goal, reviews: { due: 80, byDay: {} } }); check(p, goal);
    assert.equal(p.until, '2027-03-10');
    assert.ok(p.tasks.every((t) => t.topic !== 'temuriylar' && t.topic !== 'algebra'), 'no new or strong topics');
    const mocks = p.tasks.filter((t) => t.kind === 'mock');
    assert.equal(mocks.length, 1); assert.ok(mocks[0].day <= '2027-03-09');
    const eve = byDay(p.tasks)['2027-03-10'];
    assert.ok(sum(eve) <= 20 && !kinds(eve).includes('mock') && !kinds(eve).includes('topic'));
    assert.ok(p.tasks.filter((t) => t.kind === 'review').reduce((n, t) => n + t.questionCount, 0) >= 60, 'most open mistakes');
  });
  test('a mock taken last week is the last one', () => {
    const lastMock = { day: '2027-02-28', sessionId: 's', testId: 'm9', title: 'x', minutes: 180 };
    assert.equal(plan({ goal: goalOf({ examDate: '2027-03-08' }), lastMock }).tasks.filter((t) => t.kind === 'mock').length, 0);
  });
  test('exam tomorrow: twenty minutes at most', () => {
    const p = plan({ goal: goalOf({ examDate: '2027-03-02', minutesPerDay: 300 }), reviews: { due: 90, byDay: {} } });
    assert.deepEqual(Object.keys(byDay(p.tasks)), [MON]);
    assert.ok(sum(p.tasks) <= 20 && p.tasks.length <= 2 && kinds(p.tasks).includes('daily'));
  });
  test('exam day and after: no work', () => {
    assert.deepEqual(plan({ goal: goalOf({ examDate: MON }) }).tasks, []);
    assert.deepEqual(plan({ goal: goalOf({ examDate: '2027-02-20' }) }).tasks, []);
  });
});

describe('dates', () => {
  test('unknown: a rolling plan without an end', () => {
    const goal = goalOf({ examDate: null, examDateKind: 'unknown' }); const p = plan({ goal }); check(p, goal);
    assert.equal(p.until, '2027-03-14'); assert.equal(examState(goal, MON).state, 'unknown');
  });
  test('an approximate month has no exam day and no day before', () => {
    const goal = goalOf({ examDate: '2027-03-01', examDateKind: 'approximate', examPeriod: '2027-03' });
    assert.equal(examState(goal, MON).state, 'month'); assert.equal(examState(goal, '2027-04-01').state, 'passed');
    assert.equal(examState(goal, '2027-02-20').state, 'ahead');
    assert.ok(plan({ goal }).tasks.length > 0);
    assert.equal(plan({ goal, today: '2027-03-30' }).until, '2027-03-31');
  });
});

describe('adjusting', () => {
  const classified = TOPICS.map((t) => ({ ...t, smoothed: 0.5 }));
  const save = (p, today = MON, goal = goalOf(), lastMock = null) => ({ tasks: p.tasks.map((t, i) => ({ ...t, id: `${today}-${i}`, status: 'pending' })), prev: planInputs({ goal, today, until: p.until, lighter: p.lighter, lastMock, classified }) });
  const why = (s, o = {}) => replanReason({ prev: s.prev, goal: goalOf(), today: MON, tasks: s.tasks, lastMock: null, classified, due: 5, ...o });

  test('nothing changed: nothing happens', () => { assert.equal(why(save(plan())), null); });

  test('each change has its reason', () => {
    const s = save(plan());
    assert.equal(replanReason({ prev: null, goal: goalOf(), today: MON, tasks: [], lastMock: null, classified }).reason, 'new');
    assert.equal(why(s, { goal: goalOf({ examDate: '2027-05-01' }) }).reason, 'date_changed');
    assert.equal(why(s, { goal: goalOf({ targetScore: 170 }) }).reason, 'goal_changed');
    assert.equal(why(s, { goal: goalOf({ subjects: ['matematika', 'kimyo'] }) }).reason, 'goal_changed');
    assert.equal(why(s, { goal: goalOf({ minutesPerDay: 30 }) }).reason, 'time_changed');
    assert.equal(why(s, { goal: goalOf({ studyDays: [1, 2] }) }).reason, 'time_changed');
    assert.equal(why(s, { lastMock: { sessionId: 'x', day: MON } }).reason, 'mock_completed');
    assert.equal(why(s, { due: 0 }).reason, 'reviews_changed');
    assert.equal(why(s, { playable: (t) => t.kind !== 'mock' }).reason, 'content_changed');
    assert.equal(why(s, { today: '2027-03-02' }).reason, 'missed_day');
    assert.equal(why(s, { today: '2027-03-06' }).reason, 'returned');
    assert.equal(why(s, { today: '2027-07-01' }).reason, 'exam_passed');
  });

  test('topics that changed wait until tomorrow and never twice a day', () => {
    const s = save(plan()); const better = classified.map((t) => (t.topic === 'optika' ? { ...t, category: 'strong' } : t));
    assert.equal(why(s, { classified: better }), null);
    const done = s.tasks.map((t) => (t.day === MON ? { ...t, status: 'completed' } : t));
    assert.deepEqual(why({ ...s, tasks: done }, { today: '2027-03-02', classified: better }), { reason: 'topics_changed', from: '2027-03-03' });
  });

  test('running out: only the days after the plan are added', () => {
    const s = save(plan()); const today = '2027-03-09';
    const tasks = s.tasks.map((t) => (t.day < today ? { ...t, status: 'completed' } : t));
    const w = why({ ...s, tasks }, { today }); assert.deepEqual(w, { reason: 'extended', from: '2027-03-15' });
    const p = plan({ today, from: w.from, existing: tasks });
    assert.ok(p.tasks.every((t) => t.day >= '2027-03-15')); assert.equal(p.until, '2027-03-22');
  });

  test('a missed day is spread out, not added to the next', () => {
    const s = save(plan({ mocks: [] })); const today = '2027-03-02';
    const p = plan({ today, existing: s.tasks, mocks: [] }); check(p, goalOf(), today);
    const missed = s.tasks.filter((t) => t.day === MON && t.kind === 'topic').map((t) => t.topic);
    assert.ok(missed.length > 0);
    const soon = p.tasks.filter((t) => t.day <= addDays(today, 2)).map((t) => t.topic);
    for (const t of missed) assert.ok(soon.includes(t), `${t} comes back within days`);
    assert.equal(p.tasks.filter((t) => t.day === today && t.kind === 'daily').length, 1);
  });

  test('what was done or skipped today counts and does not come back', () => {
    const s = save(plan({ mocks: [] }));
    const tasks = s.tasks.map((t) => (t.day !== MON ? t : { ...t, status: t.kind === 'daily' ? 'completed' : 'skipped' }));
    const p = plan({ existing: tasks, mocks: [] });
    const today = p.tasks.filter((t) => t.day === MON); const before = tasks.filter((t) => t.day === MON);
    assert.ok(sum(today) + sum(before) <= 45);
    for (const t of today) assert.ok(!before.some((x) => x.kind === t.kind && x.topic === t.topic));
  });
});

// Ninety days of a student who does some of the work, with every request the app would make.
describe('ninety days', () => {
  const rng = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (const [name, minutesPerDay, studyDays, diligence, examDate] of [
    ['steady, 45 min', 45, [1, 2, 3, 4, 5, 6], 0.85, '2027-05-30'], ['often away, 30 min', 30, [1, 2, 3, 4, 5, 6, 7], 0.3, '2027-05-30'],
    ['15 min, three days', 15, [1, 3, 5], 0.6, null], ['never does anything', 60, [1, 2, 3, 4, 5], 0, '2027-05-20'], ['long days', 240, [2, 4, 6, 7], 0.7, '2027-05-29']]) {
    test(name, () => {
      const random = rng(minutesPerDay * 7 + 1);
      const goal = goalOf({ minutesPerDay, studyDays, examDate, examDateKind: examDate ? 'exact' : 'unknown' });
      let tasks = []; let prev = null; let lastMock = null; let due = 20; let rebuilds = 0; let mocks = 0; let seq = 0; let pendingMax = 0;
      for (let i = 0; i < 90; i++) {
        const today = addDays(MON, i);
        if (random() < 0.3) due += 6;
        const classified = TOPICS.map((t) => ({ ...t, category: t.topic === 'optika' && i > 40 ? 'strong' : t.category, smoothed: 0.5 }));
        for (let round = 0; ; round++) {
          assert.ok(round < 2, `${today}: adjusted again at once (${JSON.stringify(replanReason({ prev, goal, today, tasks, lastMock, classified, due }))})`);
          const w = replanReason({ prev, goal, today, tasks, lastMock, classified, due });
          if (!w) break;
          const p = buildPlan({ today, from: w.from, goal, topics: TOPICS.map((t, k) => ({ ...t, category: classified[k].category })), mocks: MOCKS.map((m) => ({ ...m, id: `${m.id}-${mocks}` })), lastMock, existing: tasks.filter((t) => t.day >= addDays(today, -14)), reviews: { due, byDay: {} } });
          tasks = [...tasks.map((t) => (t.status === 'pending' && t.day < today ? { ...t, status: 'missed' } : t)).filter((t) => !(t.status === 'pending' && t.day >= w.from)), ...p.tasks.map((t) => ({ ...t, id: seq++, status: 'pending' }))];
          prev = planInputs({ goal, today, until: p.until, lighter: p.lighter, lastMock, classified });
          rebuilds += 1;
        }
        const pending = tasks.filter((t) => t.status === 'pending');
        assert.ok(pending.every((t) => t.day >= today), 'no backlog');
        pendingMax = Math.max(pendingMax, pending.length);
        // The whole of every day, finished and skipped work included, stays within the limit.
        for (const [day, all] of Object.entries(byDay(tasks.filter((t) => t.day >= today && t.status !== 'missed')))) {
          const long = all.find((t) => t.kind === 'mock' && t.payload.long);
          assert.ok(sum(all) <= (long ? long.minutes : minutesPerDay), `${today}: ${day} has ${sum(all)} min`);
          if (examDate) assert.ok(day < examDate);
        }
        for (const t of pending.filter((x) => x.day === today)) {
          if (random() > diligence) { if (random() < 0.1) t.status = 'skipped'; continue; }
          t.status = 'completed';
          if (t.kind === 'daily') due = Math.max(due - 5, 0);
          if (t.kind === 'review') due = Math.max(due - t.questionCount, 0);
          if (t.kind === 'mock') { mocks += 1; due += 15; lastMock = { day: today, sessionId: `s${mocks}`, testId: t.payload.testId, title: 'x', minutes: 180 }; }
        }
      }
      assert.ok(pendingMax <= 14 * 4, `at most a fortnight of work ahead (${pendingMax})`);
      assert.ok(rebuilds <= 91);
      if (diligence >= 0.6) assert.ok(mocks >= 2, `${mocks} mocks`);
    });
  }
});
