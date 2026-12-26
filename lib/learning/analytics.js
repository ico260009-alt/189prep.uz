// The arithmetic of the analytics page. Pure functions over the rows of learning_facts and the
// student's finished exams; no database, no AI.
//
// Accuracy means one thing everywhere: the share of right answers among the FIRST answers to
// distinct questions in a period (as in topics.js), so repeating a question cannot raise it.
// Answers given in mock exams and in practice are counted separately, exams are never mixed,
// and a percentage is null when there are too few answers to state one.
import { DEFAULT_SETTINGS, classifyTopics } from './topics.js';
import { scaleToMilliy } from '../scoring.js';
import { tashkentDay } from '../../shared/learning.js';

export const PERIODS = Object.freeze([7, 30, 90, 0]); // days; 0 = all time
export const MAX_QUESTION_MS = 10 * 60_000; // longer: the student had left the question open
const MIN_COMPARE = 10; // first answers per period before two periods are compared
const MIN_TIMED = 10;
const MIN_TIMED_PART = 5;
const DAY = 86_400;

export const readFacts = (rows) => (rows || []).map(([questionId, sessionId, source, examSystem, subject, topic, label, subtopic, block, points, correct, answered, at, ms]) => ({
  questionId, sessionId, source, examSystem, subject, topic, label, subtopic, block, points: Number(points) || 0,
  correct: !!Number(correct), answered: !!Number(answered), at: Number(at), ms: ms === null || ms === undefined ? null : Number(ms),
}));

// The first answer to each question in [from, to). Facts come in the order they were given.
export function firstAnswers(facts, from = 0, to = Infinity) {
  const seen = new Set(); const out = [];
  for (const f of facts) {
    if (!f.answered || f.at < from || f.at >= to || seen.has(f.questionId)) continue;
    seen.add(f.questionId); out.push(f);
  }
  return out;
}

export function tally(list, min = DEFAULT_SETTINGS.weak_min_sample) {
  const total = list.length; const correct = list.reduce((n, f) => n + (f.correct ? 1 : 0), 0);
  return { total, correct, incorrect: total - correct, accuracy: total >= min && total > 0 ? correct / total : null };
}
const bySource = (list, min) => ({ exam: tally(list.filter((f) => f.source === 'exam'), min), practice: tally(list.filter((f) => f.source === 'practice'), min) });
const groupBy = (list, key) => { const m = new Map(); for (const x of list) { const k = key(x); if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); } return m; };
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = (x) => (x === null || x === undefined ? null : Math.round(x * 10) / 10);

// This period against the one before it. Mocks are compared with mocks and practice with
// practice: the two differ in difficulty and conditions. clear is false when a difference this
// size is usual by chance alone (two-proportion test, 90%).
export function compareAccuracy(current, previous, min = MIN_COMPARE) {
  for (const source of ['exam', 'practice']) {
    const a = tally(current.filter((f) => f.source === source), min); const b = tally(previous.filter((f) => f.source === source), min);
    if (a.accuracy === null || b.accuracy === null) continue;
    const delta = a.accuracy - b.accuracy;
    const p = (a.correct + b.correct) / (a.total + b.total);
    const se = Math.sqrt(p * (1 - p) * (1 / a.total + 1 / b.total));
    return { source, current: a.accuracy, previous: b.accuracy, currentTotal: a.total, previousTotal: b.total, delta, clear: se > 0 && Math.abs(delta) / se >= 1.645 };
  }
  return null;
}

// ---------- scores ----------

// Scale a finished exam is stated on. target: whether the goal's score is on the same scale.
// SAT, IELTS and AP publish no way to turn a paper's points into their score: percent only.
export function scaleOf(examSystem) {
  if (examSystem === 'dtm') return { unit: 'points', max: 189, estimate: false, target: true };
  if (examSystem === 'milliy_sertifikat') return { unit: 'milliy75', max: 75, estimate: true, target: true };
  return { unit: 'percent', max: 100, estimate: false, target: examSystem === 'alevel' };
}
// Points of a paper on that scale; null when the paper's maximum is needed and not known.
export function onScale(examSystem, points, max) {
  const p = Number(points) || 0; const m = Number(max) || 0;
  if (examSystem === 'dtm') return m > 0 && Math.abs(m - 189) > 0.5 ? r1((p / m) * 189) : r1(p);
  if (!(m > 0)) return null;
  return examSystem === 'milliy_sertifikat' ? scaleToMilliy(p, m) : r1((p / m) * 100);
}

// Finished exams of one exam system, oldest first. repeat: the student had taken this paper before,
// so the score says less about a new one.
export const examScores = (mocks, examSystem) => (mocks || []).filter((m) => m.mock_tests?.exam_system === examSystem && m.completed_at)
  .sort((a, b) => Date.parse(a.completed_at) - Date.parse(b.completed_at))
  .map((m, i, list) => ({
    testId: m.test_id, title: m.mock_tests?.title || '', completedAt: m.completed_at, score: Number(m.score) || 0,
    subject: m.mock_tests?.subject || null, maxScore: m.max_score === null || m.max_score === undefined ? null : Number(m.max_score), value: onScale(examSystem, m.score, m.max_score),
    repeat: list.findIndex((x) => x.test_id === m.test_id) < i,
  }));

export const LEVEL_MOCKS = 3;
// Where the student stands: the mean of up to three latest papers taken for the first time.
export function recentLevel(scores) {
  const last = scores.filter((s) => s.value !== null && !s.repeat).slice(-LEVEL_MOCKS);
  return last.length ? { value: r1(mean(last.map((s) => s.value))), basis: 'mocks', count: last.length } : null;
}

// ---------- 1. overview (the free part) ----------

// goalScores: the exams that say something about the goal (same subjects).
export function buildOverview({ facts, scores, goalScores = scores, examSystem, goal, doneSets = new Set(), from = 0, now = Date.now() / 1000, recent = 5 }) {
  const mine = facts.filter((f) => f.examSystem === examSystem && f.at >= from);
  const window = scores.filter((s) => Date.parse(s.completedAt) / 1000 >= from);
  const valued = window.filter((s) => s.value !== null);
  const values = valued.map((s) => s.value);
  const scale = scaleOf(examSystem);
  const level = recentLevel(goalScores.filter((s) => Date.parse(s.completedAt) / 1000 >= now - 90 * DAY));
  const target = goal?.examSystem === examSystem && goal.targetScore ? goal.targetScore : null;
  return {
    scale, scores: window.slice(-recent).reverse(), mocks: window.length,
    average: r1(mean(values)), best: values.length ? Math.max(...values) : null, latest: values.at(-1) ?? null,
    change: values.length > 1 ? r1(values.at(-1) - values.at(-2)) : null,
    accuracy: bySource(firstAnswers(mine)),
    practiceSets: new Set(mine.filter((f) => f.answered && doneSets.has(f.sessionId)).map((f) => f.sessionId)).size,
    target: target === null ? null : { score: target, comparable: scale.target, level: scale.target ? level : null, gap: scale.target && level ? Math.max(r1(target - level.value), 0) : null },
  };
}

// ---------- 2, 3. subjects and topics ----------

export function buildSubjects(current, previous, all) {
  return [...groupBy(current.filter((f) => f.subject), (f) => f.subject)].map(([subject, list]) => ({
    subject, ...tally(list), ...bySource(list),
    unanswered: all.filter((f) => f.subject === subject && !f.answered && f.source === 'exam').length,
    change: previous ? compareAccuracy(list, previous.filter((f) => f.subject === subject)) : null,
  })).sort((a, b) => b.total - a.total || a.subject.localeCompare(b.subject));
}

// Rows for classifyTopics, as learning_topic_stats returns them.
export function topicRows(first) {
  return [...groupBy(first.filter((f) => f.subject), (f) => JSON.stringify([f.examSystem, f.subject, f.topic]))].map(([, list]) => {
    const labels = [...groupBy(list, (f) => f.label)].sort((a, b) => b[1].length - a[1].length || String(a[0]).localeCompare(String(b[0])));
    const { examSystem, subject, topic } = list[0];
    return { examSystem, subject, topic, label: labels[0][0], total: list.length, correct: list.filter((f) => f.correct).length, lastAt: new Date(Math.max(...list.map((f) => f.at)) * 1000).toISOString() };
  });
}

export function buildTopics({ stats, current, previous, examSystem, settings, due = {} }) {
  return classifyTopics(stats, { settings, examSystem }).map((t) => {
    const key = `${t.subject}|${t.topic}`; const mine = (f) => f.subject === t.subject && f.topic === t.topic;
    const list = current.filter(mine);
    return {
      ...t, due: due[key] || 0,
      change: previous ? compareAccuracy(list, previous.filter(mine)) : null,
      // needed: how many more answers until the topic can be judged.
      next: t.category === null ? 'more' : t.category !== 'strong' ? 'practise' : due[key] ? 'review' : 'keep', needed: t.category === null ? settings.weak_min_sample - t.total : 0,
      subtopics: [...groupBy(list.filter((f) => f.subtopic), (f) => f.subtopic)].map(([label, l]) => ({ label, ...tally(l, settings.weak_min_sample) })).sort((a, b) => b.total - a.total),
    };
  });
}

// ---------- 4. pacing ----------

const seconds = (list) => ({ count: list.length, average: list.length ? Math.round(mean(list.map((f) => f.ms)) / 1000) : null, median: list.length ? Math.round(median(list.map((f) => f.ms)) / 1000) : null });

// all: every row of the period (exams with their unanswered questions). examPace: seconds per
// question the real paper allows, from the catalog.
export function buildPacing({ current, all, examPace = null }) {
  const valid = (f) => f.ms !== null && f.ms > 0 && f.ms <= MAX_QUESTION_MS;
  const timed = current.filter(valid);
  const exams = all.filter((f) => f.source === 'exam');
  const unanswered = exams.filter((f) => !f.answered);
  const out = {
    status: timed.length >= MIN_TIMED ? 'ready' : 'insufficient', basis: timed.length, excluded: current.length - timed.length, needed: Math.max(MIN_TIMED - timed.length, 0), examPace,
    unanswered: { count: unanswered.length, total: exams.length, rate: exams.length ? unanswered.length / exams.length : null },
  };
  if (out.status !== 'ready') return out;
  const part = (source) => { const l = timed.filter((f) => f.source === source); return l.length >= MIN_TIMED_PART ? seconds(l) : null; };
  out.exam = part('exam'); out.practice = part('practice');
  const slow = (key, row) => [...groupBy(timed.filter((f) => f.subject && (key !== 'topic' || f.topic)), (f) => (key === 'topic' ? `${f.subject}|${f.topic}` : f.subject))]
    .filter(([, l]) => l.length >= MIN_TIMED_PART).map(([, l]) => ({ ...row(l[0]), ...seconds(l), accuracy: tally(l).accuracy })).sort((a, b) => b.average - a.average);
  out.subjects = slow('subject', (f) => ({ subject: f.subject }));
  out.slowTopics = slow('topic', (f) => ({ subject: f.subject, topic: f.topic, label: f.label })).slice(0, 5);
  // Subjects differ in length of question, so speed is measured against the student's own usual
  // time in the subject, then split into three equal groups.
  const usual = new Map([...groupBy(timed, (f) => f.subject)].map(([s, l]) => [s, l.length >= MIN_TIMED_PART ? median(l.map((f) => f.ms)) : null]));
  const rated = timed.filter((f) => usual.get(f.subject)).map((f) => ({ f, ratio: f.ms / usual.get(f.subject) })).sort((a, b) => a.ratio - b.ratio);
  if (rated.length >= 3 * MIN_COMPARE) {
    const cut = [0, Math.round(rated.length / 3), Math.round((2 * rated.length) / 3), rated.length];
    out.speed = ['fast', 'usual', 'slow'].map((group, i) => { const l = rated.slice(cut[i], cut[i + 1]).map((x) => x.f); return { group, ...tally(l), average: seconds(l).average }; });
  }
  // Time by part of the paper, answered or not. A paper with many unusable times is left out.
  const perBlock = new Map(); let papers = 0;
  for (const [, rows] of groupBy(exams.filter((f) => f.block), (f) => f.sessionId)) {
    const ok = rows.filter(valid);
    if (ok.length < rows.length * 0.9) continue;
    papers += 1;
    for (const [block, l] of groupBy(ok, (f) => f.block)) {
      const b = perBlock.get(block) || { ms: 0, questions: 0 };
      b.ms += l.reduce((n, f) => n + f.ms, 0); b.questions += l.length; perBlock.set(block, b);
    }
  }
  out.blocks = papers ? { papers, rows: ['core', 'main1', 'main2'].filter((b) => perBlock.has(b)).map((block) => { const b = perBlock.get(block); return { block, minutes: Math.round(b.ms / papers / 60_000), perQuestion: Math.round(b.ms / b.questions / 1000) }; }) } : null;
  return out;
}

// ---------- 5. mistakes ----------

// served false: the question was withdrawn since and cannot be practised.
const isDue = (i, today) => i.status === 'active' && i.dueOn <= today && i.served !== false;

// items: the revision schedule (review_items) of this exam's questions, with subject and topic.
// Not limited to a period: a mistake stays until it is mastered.
export function buildMistakes(items, today) {
  const active = items.filter((i) => i.status === 'active');
  const topics = [...groupBy(items.filter((i) => i.topic), (i) => `${i.subject}|${i.topic}`)].map(([, l]) => ({
    subject: l[0].subject, topic: l[0].topic, label: l[0].label, questions: l.length, mistakes: l.reduce((n, i) => n + i.wrongCount, 0),
    due: l.filter((i) => isDue(i, today)).length, mastered: l.filter((i) => i.status === 'mastered').length,
  })).sort((a, b) => b.mistakes - a.mistakes || b.questions - a.questions || a.topic.localeCompare(b.topic));
  return {
    total: items.length, due: items.filter((i) => isDue(i, today)).length, repeated: items.filter((i) => i.wrongCount > 1).length,
    // Answered right on a scheduled day since the last mistake.
    corrected: items.filter((i) => i.status === 'mastered' || i.stage > 0).length, mastered: items.length - active.length,
    stages: [0, 1, 2, 3].map((s) => active.filter((i) => i.stage === s).length), topics: topics.slice(0, 6),
  };
}

// ---------- 6. over time ----------

// Equal parts of the period, or calendar months for all time. Each part stands on its own: the
// first answers within it.
export function buildTrend({ facts, days, now }) {
  const parts = [];
  if (days) {
    const step = { 7: 1, 30: 5, 90: 15 }[days]; const from = now - days * DAY;
    for (let i = 0; i < days / step; i++) parts.push({ from: from + i * step * DAY, to: i === days / step - 1 ? now + 1 : from + (i + 1) * step * DAY });
  } else if (facts.length) {
    // Months of the Tashkent calendar (UTC+5), the latest twelve.
    const month = (y, m) => Date.UTC(y, m, 1) / 1000 - 5 * 3600;
    const local = (at) => new Date((at + 5 * 3600) * 1000);
    const a = local(facts[0].at); const b = local(now);
    const n = Math.min((b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1, 12);
    for (let i = n - 1; i >= 0; i--) parts.push({ from: month(b.getUTCFullYear(), b.getUTCMonth() - i), to: month(b.getUTCFullYear(), b.getUTCMonth() - i + 1) });
  }
  return parts.map((p) => ({ from: tashkentDay(new Date(p.from * 1000)), to: tashkentDay(new Date((Math.min(p.to, now) - 1) * 1000)), ...bySource(firstAnswers(facts, p.from, p.to)) }));
}
const compareScores = (scores, from, before) => {
  const values = (a, b) => scores.filter((s) => { const t = Date.parse(s.completedAt) / 1000; return s.value !== null && t >= a && t < b; }).map((s) => s.value);
  const cur = values(from, Infinity); const prev = values(before, from);
  return cur.length > 1 && prev.length > 1 ? { current: r1(mean(cur)), previous: r1(mean(prev)), delta: r1(mean(cur) - mean(prev)), currentCount: cur.length, previousCount: prev.length } : null;
};

// ---------- 7. recommendations ----------

const MOCK_EVERY_DAYS = 14;
// Up to five, most useful first; each opens one feature. topics: the advice list of the learner
// (goal subjects only), so it names the same topic as the dashboard.
export function buildRecommendations({ weak, due, points, mock, scores, pacing, now, hasGoal }) {
  const out = [];
  if (due > 0) out.push({ kind: 'review', count: due });
  for (const t of weak.topics.slice(0, 2)) out.push({ kind: 'topic', examSystem: t.examSystem, subject: t.subject, topic: t.topic, label: t.label, total: t.total, correct: t.correct });
  // Not for 'untagged': more answers to questions without a topic would not bring a first estimate.
  // Revising mistakes needs no topics and is already first when something is due.
  if (weak.status === 'insufficient') out.push({ kind: 'more_answers', needed: weak.needed });
  const last = scores.at(-1);
  const ago = last ? Math.floor((now - Date.parse(last.completedAt) / 1000) / DAY) : null;
  if (mock && (ago === null || ago >= MOCK_EVERY_DAYS)) out.push({ kind: 'mock', daysAgo: ago });
  if (pacing.unanswered.total > 0 && pacing.unanswered.rate >= 0.1) out.push({ kind: 'unanswered', count: pacing.unanswered.count, total: pacing.unanswered.total });
  if (points?.top) out.push({ kind: 'points', subject: points.top.subject, topic: points.top.topic, label: points.top.label });
  out.push(hasGoal ? { kind: 'plan' } : { kind: 'goal' });
  return out.slice(0, 6);
}

// ---------- the whole page ----------

// stats: rows of learning_topic_stats when the period is the one weak topics are judged by, so
// that both screens show the same figures by construction.
export function buildAnalytics({ facts, scores, goalScores = scores, examSystem, days, goal, settings = DEFAULT_SETTINGS, stats = null, items = [], doneSets, examPace, weak, points, mock, now = Date.now() / 1000 }) {
  const from = days ? now - days * DAY : 0; const before = days ? from - days * DAY : null;
  const mine = facts.filter((f) => f.examSystem === examSystem);
  const all = mine.filter((f) => f.at >= from);
  const current = firstAnswers(mine, from); const previous = days ? firstAnswers(mine, before, from) : null;
  const today = tashkentDay(new Date(now * 1000));
  const mistakes = buildMistakes(items, today);
  const due = {};
  for (const i of items) if (i.topic && isDue(i, today)) due[`${i.subject}|${i.topic}`] = (due[`${i.subject}|${i.topic}`] || 0) + 1;
  const pacing = buildPacing({ current, all, examPace });
  const topics = buildTopics({ stats: stats || topicRows(current), current, previous, examSystem, settings, due });
  const subjects = buildSubjects(current, previous, all);
  const judged = subjects.filter((s) => s.accuracy !== null && s.total >= settings.weak_standard_sample).sort((a, b) => b.accuracy - a.accuracy);
  const apart = judged.length > 1 && judged[0].accuracy > judged.at(-1).accuracy;
  return {
    overview: buildOverview({ facts: mine, scores, goalScores, examSystem, goal, doneSets, from, now }),
    subjects, strongest: apart ? judged[0].subject : null, weakest: apart ? judged.at(-1).subject : null,
    topics, untagged: current.filter((f) => !f.topic).length, pacing, mistakes,
    trend: {
      scores: scores.filter((s) => Date.parse(s.completedAt) / 1000 >= from && s.value !== null),
      parts: buildTrend({ facts: mine, days, now }), minAnswers: settings.weak_min_sample, minCompare: MIN_COMPARE,
      comparison: days ? { exam: compareAccuracy(current.filter((f) => f.source === 'exam'), previous.filter((f) => f.source === 'exam')), practice: compareAccuracy(current.filter((f) => f.source === 'practice'), previous.filter((f) => f.source === 'practice')),
        scores: compareScores(scores, from, before), answers: { current: current.length, previous: previous.length } } : null,
    },
    recommendations: buildRecommendations({ weak, due: mistakes.due, points, mock, scores, pacing, now, hasGoal: !!goal?.examSystem }),
  };
}
