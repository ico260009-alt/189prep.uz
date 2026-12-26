// The study plan as pure functions: the same student data always gives the same plan (no
// randomness, no AI), so a page refresh never changes it. planApi.js stores the result.
//
// Two rules hold everywhere: a day never asks for more than the student's minutes, except a mock
// day that says how long it really is; and work that was missed is weighed again among the next
// days' work, it is never added on top of it.
import { EXAM_SYSTEMS, addDays, daysBetween, isoWeekday } from '../../shared/learning.js';

export const WINDOW_DAYS = 14;
export const DEFAULT_MINUTES = 30;
export const DEFAULT_DAYS = [1, 2, 3, 4, 5, 6];
export const MAX_FOCUS = 5;
const EXTEND_BELOW = 7;    // days left in the plan when the next ones are added
const FINAL_DAYS = 14;     // this close to the exam: revision, hardly any new material
export const DAILY_MINUTES = 12;  // estimateMinutes(10) on the daily card
const MANY_DUE = 15;       // reviews waiting that deserve a task of their own
const SHORTEST = 10;       // the least time a day; the daily set still fits
const PER_QUESTION = 1.5;  // minutes for a practice question with its explanation; a review takes 1
const TOPIC_SIZES = [20, 15, 10, 5];
const ANALYSIS_MINUTES = 20;
const HISTORY_DAYS = 14;

const maxDay = (...days) => days.filter(Boolean).sort().at(-1) || null;
export const topicKey = (t) => `${t.subject}|${t.topic ?? ''}`;
export const goalReady = (goal) => !!(goal?.examSystem && goal.subjects?.length);
export const goalMinutes = (goal) => goal.minutesPerDay || DEFAULT_MINUTES;
export const goalDays = (goal) => (goal.studyDays?.length ? goal.studyDays : DEFAULT_DAYS);

// Where the student is relative to the exam. last: the last day that can hold work (null: open
// end). An approximate exam is some day of a month, so that month has no "day before".
export function examState(goal, today) {
  if (!goal?.examDate || goal.examDateKind === 'unknown') return { state: 'unknown', date: null, exact: false, last: null, daysLeft: null };
  const month = goal.examDateKind === 'approximate' ? goal.examPeriod || goal.examDate.slice(0, 7) : null;
  if (month) {
    const date = `${month}-01`;
    const last = addDays(`${addDays(date, 31).slice(0, 7)}-01`, -1);
    return { state: today > last ? 'passed' : today >= date ? 'month' : 'ahead', date, exact: false, last, daysLeft: Math.max(daysBetween(today, date), 0) };
  }
  const daysLeft = daysBetween(today, goal.examDate);
  return { state: daysLeft < 0 ? 'passed' : daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : 'ahead', date: goal.examDate, exact: true, last: addDays(goal.examDate, -1), daysLeft };
}

// Topics that can be practised, each with a weight: how much time on it is worth. gains (from the
// points map): Map topicKey -> points the student can still win there; a topic the map says
// nothing about is estimated from what is unknown in it times the points of its questions.
export function topicCandidates({ catalog, scope, classified, goal, gains = null }) {
  const known = new Map(classified.map((t) => [topicKey(t), t]));
  const rows = (catalog.topics || []).filter((t) => t.examSystem === scope.examSystem && t.count > 0 && (!scope.subjects.length || scope.subjects.includes(t.subject)));
  const tagged = new Set(rows.filter((t) => t.topic).map((t) => t.subject));
  const max = EXAM_SYSTEMS[scope.examSystem]?.max;
  const ambitious = !!max && goal.targetScore >= max * 0.8;
  const list = rows.filter((t) => t.topic || !tagged.has(t.subject)).map((t) => {
    const c = known.get(topicKey(t));
    const missing = c ? 1 - c.smoothed : 0.5;
    const gain = gains?.get(topicKey(t));
    return { t, category: c?.category ?? null, estimate: missing * (Number(t.points) || 1), gain: gain > 0 ? gain * (0.5 + missing) : null };
  });
  const both = list.filter((x) => x.gain !== null);
  const sum = (key) => both.reduce((n, x) => n + x[key], 0);
  const scale = both.length ? sum('gain') / sum('estimate') : 1; // the estimates in points of the map
  return list.map(({ t, category, estimate, gain }) => {
    // A high target needs nearly every point, so good topics are practised too; otherwise little.
    const weight = (gain ?? estimate * scale) * (category === 'strong' ? (ambitious ? 0.5 : 0.25) : 1);
    return { subject: t.subject, topic: t.topic ?? null, count: Number(t.count), category, weight: Math.max(weight, 0.01) };
  });
}

// Days that ask for less: the last study day of a full week and the day before the exam.
export function lightDay(goal, exam, day) {
  const days = goalDays(goal);
  return (exam.exact && day === exam.last) || (days.length >= 5 && isoWeekday(day) === Math.max(...days));
}

// Many missed tasks in the last two weeks: the pace is too high, plan a bit less for now.
export function isBehind(tasks, today) {
  const recent = tasks.filter((t) => t.day < today && t.day >= addDays(today, -HISTORY_DAYS) && t.status !== 'skipped');
  return recent.length >= 8 && recent.filter((t) => t.status === 'completed').length < recent.length * 0.4;
}

// Days for full mocks: { day: mock }. Weekends first; a week between two (a fortnight when a
// paper is longer than the student's usual day and the exam is far); the last one leaves at least
// a day for its analysis. kept: mocks already planned, which stay where they are if they still fit.
function placeMocks({ from, today, until, exam, isStudy, minutes, mocks, kept, last }) {
  const placed = new Map();
  if (mocks.length === 0) return placed;
  const latest = exam.exact ? addDays(exam.date, -2) : exam.last;
  // Before an exam there must be a study day left to look at the mistakes.
  const analysed = (d) => { for (let x = addDays(d, 1); x <= exam.last; x = addDays(x, 1)) if (isStudy(x)) return true; return false; };
  const inReach = (d) => isStudy(d) && (!latest || d <= latest) && (!exam.exact || analysed(d));
  const usable = (d) => inReach(d) && d >= from && d <= until && (d > today || kept.has(d));
  const gap = (d) => (mocks[0].minutes <= minutes || (exam.date && daysBetween(d, exam.date) <= 45) ? 7 : 14);
  const left = [...mocks];
  const place = (d) => {
    const same = left.findIndex((m) => m.id === kept.get(d));
    placed.set(d, left.splice(Math.max(same, 0), 1)[0]); last = d;
  };
  const spaced = (d) => !last || daysBetween(last, d) >= gap(d);
  const ahead = (d) => [1, 2, 3, 4, 5, 6].map((n) => addDays(d, n));
  for (let d = from; d <= until && left.length; d = addDays(d, 1)) {
    if (!usable(d) || !spaced(d)) continue;
    const better = !kept.has(d) && ahead(d).some((x) => (kept.has(x) && usable(x)) || (isoWeekday(d) < 6 && isoWeekday(x) >= 6 && inReach(x)));
    if (!better) place(d);
  }
  // One full paper shortly before the exam, whatever the rhythm above gave.
  if (exam.exact && latest <= until && left.length && (!last || daysBetween(last, exam.date) > 10)) {
    const days = [];
    for (let d = maxDay(from, last && addDays(last, 3)); d <= latest; d = addDays(d, 1)) if (usable(d)) days.push(d);
    const pick = days.findLast((d) => d <= addDays(exam.date, -3)) || days.at(-1);
    if (pick) place(pick);
  }
  return placed;
}

// The tasks from `from` to the end of the window.
//   topics     topicCandidates()
//   focus      [{subject, topic}] chosen by the student
//   reviews    { due: due now, byDay: { day: becoming due } }
//   mocks      full papers in the order to take them: { id, title, minutes, questions, retake }
//   lastMock   the latest finished one: { day, sessionId, testId, title, minutes }
//   existing   stored tasks of the last weeks and the plan so far. What is finished, or before
//              `from`, stays and is counted; the rest is replaced.
//   daily      { available, done } of today's daily set, { questions, reviews } it is made of
export function buildPlan({ today, from = today, goal, topics = [], focus = [], reviews = { due: 0, byDay: {} }, mocks = [], lastMock = null, existing = [], daily = {} }) {
  daily = { available: true, done: false, questions: 10, reviews: 5, ...daily };
  const exam = examState(goal, today);
  const until = [addDays(today, WINDOW_DAYS - 1), exam.last].filter(Boolean).sort()[0];
  const lighter = isBehind(existing, today);
  existing = existing.map((t) => (t.status === 'pending' && t.day < today ? { ...t, status: 'missed' } : t));
  if (exam.state === 'passed' || exam.state === 'today' || until < from) return { tasks: [], until, lighter };

  const minutes = goalMinutes(goal);
  const pace = lighter ? Math.min(Math.max(Math.round(minutes * 0.7), DAILY_MINUTES), minutes) : minutes;
  const weekdays = [...goalDays(goal)].sort((a, b) => a - b);
  const isStudy = (d) => weekdays.includes(isoWeekday(d));
  // Number of this study day since a fixed Monday: rhythms ("every third day") do not depend on
  // when the plan was made.
  const ordinal = (d) => { const n = daysBetween('2024-01-01', d); return Math.floor(n / 7) * weekdays.length + weekdays.filter((w) => w <= isoWeekday(d)).length - 1; };
  const prevStudyDay = (d) => { let p = addDays(d, -1); while (!isStudy(p)) p = addDays(p, -1); return p; };

  const fixed = existing.filter((t) => t.day < from || t.status !== 'pending');
  const fixedOn = (d) => fixed.filter((t) => t.day === d);
  const kept = new Map(existing.filter((t) => t.kind === 'mock' && t.status === 'pending' && t.day >= from).map((t) => [t.day, t.payload?.testId]));
  const mockDays = placeMocks({ from, today, until, exam, isStudy, minutes, mocks, kept,
    last: maxDay(lastMock?.day, ...fixed.filter((t) => t.kind === 'mock' && t.status !== 'missed').map((t) => t.day)) });

  // How often and when each topic was planned lately; a missed one counts as not yet done.
  const uses = new Map(); const missed = new Set();
  const count = (t, day) => { const u = uses.get(topicKey(t)) || { n: 0, last: '' }; uses.set(topicKey(t), { n: u.n + 1, last: maxDay(u.last, day) }); };
  for (const t of fixed) {
    if ((t.kind !== 'topic' && !(t.kind === 'mixed' && t.subject)) || t.day < addDays(today, -HISTORY_DAYS)) continue;
    if (t.status === 'missed') missed.add(topicKey(t)); else count(t, t.day);
  }
  const chosen = new Set(focus.map(topicKey));
  const top = Math.max(0, ...topics.map((t) => t.weight));
  const score = (t) => (chosen.has(topicKey(t)) && t.category !== 'strong' ? Math.max(t.weight, top) * 1.5 : t.weight)
    * (missed.has(topicKey(t)) ? 1.5 : 1) / (1 + (uses.get(topicKey(t))?.n || 0));

  function pickTopic(day, final, taken) {
    const yesterday = prevStudyDay(day);
    // Close to the exam only topics the student has already met, unless there are none.
    const met = topics.filter((t) => chosen.has(topicKey(t)) || t.category === 'weak' || t.category === 'medium');
    const pool = (final && met.length ? met : topics).filter((t) => !taken.some((x) => topicKey(x) === topicKey(t)));
    const best = (list) => [...list].sort((a, b) => score(b) - score(a) || (topicKey(a) < topicKey(b) ? -1 : 1))[0];
    const rested = pool.filter((t) => !((uses.get(topicKey(t))?.last || '') >= yesterday));
    return best(rested.filter((t) => !taken.some((x) => x.subject === t.subject))) || best(rested) || null;
  }

  const bank = topics.reduce((n, t) => n + t.count, 0);
  let due = reviews.due;
  let analysis = lastMock && lastMock.day >= addDays(today, -3) && !fixed.some((t) => t.kind === 'analysis' && t.status !== 'missed' && t.day >= lastMock.day)
    ? { testId: lastMock.testId, title: lastMock.title, sessionId: lastMock.sessionId } : null;
  const tasks = [];

  for (let d = today; d <= until; d = addDays(d, 1)) {
    if (d > today) due += reviews.byDay?.[d] || 0;
    const before = fixedOn(d);
    if (d < from) {
      // Already planned: only follow what it changes for the days after it.
      for (const t of before) {
        if (t.status !== 'pending') continue;
        if (t.kind === 'daily') due -= daily.reviews;
        if (t.kind === 'review') due -= t.questionCount || 0;
        if (t.kind === 'mock') analysis = { testId: t.payload?.testId, title: t.payload?.title };
        if (t.kind === 'analysis') analysis = null;
      }
      due = Math.max(due, 0);
      continue;
    }
    if (!isStudy(d)) continue;

    const day = [];
    const add = (kind, min, more = {}) => day.push({ day: d, position: day.length + before.length, kind, subject: null, topic: null, minutes: min, questionCount: null, payload: {}, ...more });
    const has = (kind) => before.some((t) => t.kind === kind);
    const o = ordinal(d);
    const eve = exam.exact && d === exam.last;
    const final = exam.date !== null && daysBetween(d, exam.date) <= FINAL_DAYS;
    const mock = mockDays.get(d);
    const light = !eve && lightDay(goal, exam, d);
    let room = eve ? Math.min(pace, 20) : light ? Math.min(Math.max(Math.round(pace * 0.6), DAILY_MINUTES), pace) : pace;
    room -= before.reduce((n, t) => n + t.minutes, 0);
    if (d === today && lastMock?.day === today && !has('mock')) room -= lastMock.minutes || 0;

    if (mock) {
      add('mock', mock.minutes, { questionCount: mock.questions || null, payload: { testId: mock.id, title: mock.title, long: mock.minutes > minutes, ...(mock.retake ? { retake: true } : {}) } });
      room = pace - mock.minutes;
      analysis = { testId: mock.id, title: mock.title };
    }
    if (analysis && !has('analysis') && room >= (mock ? ANALYSIS_MINUTES : SHORTEST)) {
      const min = eve ? SHORTEST : Math.min(ANALYSIS_MINUTES, room);
      add('analysis', min, { payload: analysis });
      room -= min; analysis = null;
    }
    // With a quarter of an hour a day the daily set would leave no time for a topic: every third
    // day is a topic day instead.
    const small = room < DAILY_MINUTES + TOPIC_SIZES.at(-1) * PER_QUESTION;
    const topicDay = small && !eve && !light && !mock && day.length === 0 && o % 3 === 2 && topics.length > 0;
    if (!topicDay && daily.available && !has('daily') && !(d === today && daily.done) && room >= SHORTEST) {
      const min = Math.min(DAILY_MINUTES, room);
      add('daily', min, { questionCount: daily.questions });
      room -= min; due = Math.max(due - daily.reviews, 0);
    }
    const reviewCount = Math.min(due, 20, room, Math.floor(pace * (final ? 0.5 : 0.35)));
    if (!has('review') && !mock && !topicDay && reviewCount >= 3) {
      add('review', reviewCount, { questionCount: reviewCount });
      room -= reviewCount; due -= reviewCount;
    }
    if (!eve && !mock && topics.length) {
      const taken = before.filter((t) => t.kind === 'topic' || t.kind === 'mixed');
      let mixed = taken.some((t) => t.kind === 'mixed');
      for (let slot = taken.length; slot < (light ? 1 : 3); slot++) {
        const wantMixed = !mixed && (light || (final ? (o + slot) % 3 === 2 : (o + slot) % 4 === 3));
        const t = wantMixed ? null : pickTopic(d, final, taken);
        if (!t && mixed) break;
        const size = TOPIC_SIZES.find((n) => n * PER_QUESTION <= room && n <= (t?.count ?? bank)) || (room >= TOPIC_SIZES.at(-1) * PER_QUESTION ? Math.min(t?.count ?? bank, TOPIC_SIZES.at(-1)) : 0);
        if (!size) break;
        const min = Math.min(Math.ceil(size * PER_QUESTION), room);
        add(t?.topic ? 'topic' : 'mixed', min, { subject: t?.subject ?? null, topic: t?.topic ?? null, questionCount: size });
        room -= min;
        if (t) { count(t, d); taken.push(t); missed.delete(topicKey(t)); } else mixed = true;
      }
    }
    tasks.push(...day);
  }
  return { tasks, until, lighter };
}

const list = (a) => JSON.stringify([...(a || [])].sort());

// What the plan was made from. Stored with it; replanReason compares it with the present.
export function planInputs({ goal, today, until, lighter, lastMock, classified }) {
  const of = (category) => classified.filter((t) => t.category === category).map(topicKey).sort();
  return {
    exam: goal.examSystem, subjects: goal.subjects, target: goal.targetScore, minutes: goal.minutesPerDay, days: goal.studyDays,
    date: goal.examDateKind === 'approximate' ? goal.examPeriod : goal.examDate, dateKind: goal.examDateKind,
    lastMock: lastMock?.sessionId || null, weak: of('weak'), strong: of('strong'),
    until, lighter, on: today, over: examState(goal, today).state === 'passed',
  };
}

// Why the plan has to change, and from which day: { reason, from }, or null when it still holds.
//   prev      inputs of the stored plan (null: there is none)
//   tasks     stored tasks, after finished mocks were ticked off
//   playable  (task) => false when its questions or its paper are no longer there
//   due       reviews waiting now
export function replanReason({ prev, goal, today, tasks, lastMock, classified, playable = () => true, due = 0 }) {
  if (!prev?.on) return { reason: 'new', from: today };
  const exam = examState(goal, today);
  const now = planInputs({ goal, today, lastMock, classified });
  if (now.over) return prev.over && prev.date === now.date ? null : { reason: 'exam_passed', from: today };
  if (prev.date !== now.date || prev.dateKind !== now.dateKind) return { reason: 'date_changed', from: today };
  if (prev.exam !== now.exam || prev.target !== now.target || JSON.stringify(prev.subjects) !== JSON.stringify(now.subjects)) return { reason: 'goal_changed', from: today };
  if (prev.minutes !== now.minutes || list(prev.days) !== list(now.days)) return { reason: 'time_changed', from: today };
  if (exam.state === 'today') return tasks.some((t) => t.status === 'pending' && t.day < today) ? { reason: 'exam_day', from: today } : null;
  if (now.lastMock && prev.lastMock !== now.lastMock) return { reason: 'mock_completed', from: today };

  const pending = tasks.filter((t) => t.status === 'pending');
  const late = new Set(pending.filter((t) => t.day < today).map((t) => t.day));
  if (late.size) {
    const active = tasks.some((t) => t.status === 'completed' && t.day >= [...late].sort()[0]);
    return { reason: late.size >= 3 && !active ? 'returned' : 'missed_day', from: today };
  }
  if (pending.some((t) => !playable(t))) return { reason: 'content_changed', from: today };
  // Reviews were finished elsewhere (nothing left for today's task), or many more are waiting.
  const todays = tasks.filter((t) => t.day === today);
  if (due === 0 && pending.some((t) => t.day === today && t.kind === 'review')) return { reason: 'reviews_changed', from: today };
  if (prev.on < today && due >= MANY_DUE && goalMinutes(goal) >= 20 && todays.length && !todays.some((t) => ['review', 'mock'].includes(t.kind))) return { reason: 'reviews_changed', from: today };
  const tomorrow = addDays(today, 1);
  // At most once a day and never under the student's hands: today's tasks stay.
  if (prev.on < today && (exam.last === null || tomorrow <= exam.last) && (list(prev.weak) !== list(now.weak) || list(prev.strong) !== list(now.strong))) return { reason: 'topics_changed', from: tomorrow };
  const need = [addDays(today, EXTEND_BELOW - 1), exam.last].filter(Boolean).sort()[0];
  if (prev.until < need) return { reason: 'extended', from: maxDay(today, addDays(prev.until, 1)) };
  return null;
}

