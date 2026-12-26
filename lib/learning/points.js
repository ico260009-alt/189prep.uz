// Points map: which topics can add most points to the exam score. An estimate, worked out as
//
//   questions expected on the topic x points of a question x accuracy the student can still add
//
// Questions expected: how often the topic appears in the published papers of the exam, scaled to
// the size of the block. Points: the exam's own scoring (scoring.js). Accuracy that can be added:
// at most 20 percentage points and at most half of what is missing, less when it rests on few
// answers or the exam is close. A topic without enough answers is listed, never estimated.
import { dtmPointsForIndex } from '../scoring.js';
import { DEFAULT_SETTINGS, PRIOR, categoryOf, smooth } from './topics.js';
import { onScale, recentLevel, scaleOf } from './analytics.js';

export const MAX_GAIN = 0.2;
export const FULL_GAIN_DAYS = 30; // with fewer days left the reachable gain shrinks in proportion
const MIN_TAGGED = 0.5; // share of a block's questions that must have a topic
const MIN_SHOWN = 0.05; // points; less would be shown as +0

export function reachable(accuracy, total, timeFactor = 1) {
  return Math.max(Math.min(MAX_GAIN, (1 - accuracy) / 2), 0) * (total / (total + PRIOR)) * timeFactor;
}

// null: no usable date, nothing is scaled down.
export function timeFactorOf(daysLeft) {
  if (daysLeft === null || daysLeft === undefined || daysLeft < 0) return 1;
  return Math.min(daysLeft / FULL_GAIN_DAYS, 1);
}

// The DTM paper by position, as in the exam: 30 compulsory questions, then the two main subjects.
const dtmBlocks = (main) => [
  { block: 'core', subject: 'ona_tili', from: 0, size: 10 }, { block: 'core', subject: 'matematika', from: 10, size: 10 }, { block: 'core', subject: 'tarix', from: 20, size: 10 },
  { block: 'main1', subject: main[0], from: 30, size: 30 }, { block: 'main2', subject: main[1], from: 60, size: 30 },
].filter((b) => b.subject).map((b) => ({ ...b, points: dtmPointsForIndex(b.from) }));

// The exam as blocks { block, subject, size, points, rows }: rows are bank questions that show
// which topics the block is made of.
function blocksOf(examSystem, subjects, main, bank) {
  if (examSystem === 'dtm') {
    // The topics of a main subject do not depend on whether it was chosen first or second.
    return dtmBlocks(main).map((b) => ({ ...b, rows: bank.filter((q) => q.subject === b.subject && (b.block === 'core' ? q.block === 'core' : q.block === 'main1' || q.block === 'main2')) }));
  }
  return subjects.map((subject) => {
    const rows = bank.filter((q) => q.subject === subject); const papers = new Set(rows.map((q) => q.testId)).size;
    return { block: null, subject, rows, size: papers ? rows.length / papers : 0, points: rows.length ? rows.reduce((n, q) => n + q.points, 0) / rows.length : 0 };
  }).filter((b) => b.rows.length);
}

const EFFORT = { weak: 'greater', medium: 'quick', strong: 'keep' };

// bank: questions of the published papers [{testId, subject, topic, label, block, points}].
// topics: classifyTopics() of the student. stats: rows of learning_topic_stats. scores: examScores().
// Only exams of the goal's own subjects. practice: { 'subject|topic': questions that can be practised }.
// pairFromMock: there is no goal and the main subjects are those of the latest mock.
export function buildPointsMap({ examSystem, subjects = [], main = [], goal = null, bank = [], topics = [], stats = [], scores = [], practice = {}, pairFromMock = false, settings = DEFAULT_SETTINGS, now = Date.now() / 1000 }) {
  const blocks = blocksOf(examSystem, subjects, main, bank);
  const scale = scaleOf(examSystem);
  const daysLeft = goal?.daysLeft ?? null; const timeFactor = timeFactorOf(daysLeft);
  const papers = new Set(bank.filter((q) => blocks.some((b) => b.subject === q.subject)).map((q) => q.testId)).size;
  const base = { examSystem, scale, papers, daysLeft, timeFactor };
  if (blocks.length === 0) return { ...base, status: 'no_papers', current: null, target: null, gap: null, opportunities: [], unknown: [], bySubject: [], order: [], assumptions: [] };

  // Every subject of a certificate is an exam of its own; the DTM subjects make one score.
  const maxOf = (subject) => blocks.filter((b) => examSystem === 'dtm' || b.subject === subject).reduce((n, b) => n + b.size * b.points, 0);
  const show = (points, subject) => (examSystem === 'dtm' ? Math.round(points * 10) / 10 : onScale(examSystem, points, maxOf(subject)));

  const answers = {};
  for (const r of stats) if (r.examSystem === examSystem && r.subject) { const s = answers[r.subject] ||= { n: 0, c: 0 }; s.n += Number(r.total); s.c += Number(r.correct); }
  const baseline = (subject) => smooth(answers[subject]?.c || 0, answers[subject]?.n || 0, 0.5);
  const known = new Map(topics.filter((t) => t.examSystem === examSystem).map((t) => [`${t.subject}|${t.topic}`, t]));

  const rows = new Map(); const blockLevel = new Set(); let untagged = 0; let counted = 0;
  const add = (key, init, questions, points) => { const r = rows.get(key) || { ...init, questions: 0, raw: 0 }; r.questions += questions; r.raw += questions * points; rows.set(key, r); };
  for (const b of blocks) {
    const tagged = b.rows.filter((q) => q.topic);
    // No published paper has this block, or most of its questions have no topic.
    if (tagged.length === 0 || tagged.length < MIN_TAGGED * b.rows.length || b.rows.length < b.size) {
      blockLevel.add(b.subject);
      add(`${b.subject}|`, { subject: b.subject, topic: null, label: null, blockLevel: true }, b.size, b.points);
      continue;
    }
    untagged += b.rows.length - tagged.length; counted += b.rows.length;
    const byTopic = new Map();
    for (const q of tagged) { const t = byTopic.get(q.topic) || { n: 0, points: 0, label: q.label }; t.n += 1; t.points += q.points; byTopic.set(q.topic, t); }
    for (const [topic, t] of byTopic) add(`${b.subject}|${topic}`, { subject: b.subject, topic, label: t.label, blockLevel: false }, (t.n / b.rows.length) * b.size, examSystem === 'dtm' ? b.points : t.points / t.n);
  }

  const opportunities = []; const unknown = [];
  for (const [key, r] of rows) {
    const t = r.topic ? known.get(key) : null;
    const total = r.topic ? t?.total || 0 : answers[r.subject]?.n || 0; const correct = r.topic ? t?.correct || 0 : answers[r.subject]?.c || 0;
    const row = { examSystem, subject: r.subject, topic: r.topic, label: t?.label || r.label, blockLevel: r.blockLevel, total, correct,
      questions: Math.round(r.questions * 10) / 10, worth: show(r.raw, r.subject), available: practice[key] ?? 0 };
    if (total < settings.weak_min_sample) { unknown.push({ ...row, needed: settings.weak_min_sample - total }); continue; }
    const accuracy = t ? t.smoothed : baseline(r.subject);
    const step = reachable(accuracy, total, timeFactor); const category = categoryOf(accuracy);
    opportunities.push({ ...row, accuracy, step, category, effort: EFFORT[category], provisional: total < settings.weak_standard_sample, raw: r.raw * step, gain: show(r.raw * step, r.subject) });
  }
  const byGain = (a, b) => b.raw - a.raw || a.accuracy - b.accuracy || `${a.subject}|${a.topic}`.localeCompare(`${b.subject}|${b.topic}`);

  const list = [...new Set(blocks.map((b) => b.subject))];
  const enough = list.every((s) => (answers[s]?.n || 0) >= settings.weak_min_sample);
  const recent = scores.filter((s) => Date.parse(s.completedAt) / 1000 >= now - 90 * 86_400);
  // Certificates of several subjects have no common score.
  const single = examSystem === 'dtm' || list.length === 1;
  let current = null;
  if (single) {
    current = recentLevel(recent);
    if (!current && enough) current = { value: show(blocks.reduce((n, b) => n + b.size * b.points * baseline(b.subject), 0), list[0]), basis: 'answers', count: list.reduce((n, s) => n + answers[s].n, 0) };
    if (!current && scale.target && goal?.examSystem === examSystem && goal.currentLevel !== null && goal.currentLevel !== undefined) current = { value: goal.currentLevel, basis: 'self', count: 0 };
  }
  // The level comes from mocks, the gains from answers of the last months: together they must not
  // promise more than the exam's maximum.
  const room = current && Math.max(scale.max - current.value, 0); const promised = opportunities.reduce((n, o) => n + o.gain, 0);
  if (current && promised > room) for (const o of opportunities) { o.raw *= room / promised; o.gain = show(o.raw, o.subject); }

  opportunities.sort(byGain);
  unknown.sort((a, b) => b.worth - a.worth || `${a.subject}|${a.topic}`.localeCompare(`${b.subject}|${b.topic}`));
  const shown = opportunities.filter((o) => o.gain >= MIN_SHOWN);

  // Little time left: only what is nearly known, if there is any. Otherwise simply by points.
  const soon = daysLeft !== null && daysLeft >= 0 && daysLeft < FULL_GAIN_DAYS;
  const near = shown.filter((o) => o.effort !== 'greater');
  const order = (soon && near.length ? near : shown).slice(0, 5).map((o) => ({ subject: o.subject, topic: o.topic }));

  const target = goal?.examSystem === examSystem && goal.targetScore ? goal.targetScore : null;
  const assumptions = [{ code: 'papers', count: papers }, { code: 'gain' }, { code: 'sample' }];
  if (goal?.examSystem) assumptions.push(daysLeft === null ? { code: 'no_date' } : daysLeft < 0 ? { code: 'past_date' } : timeFactor < 1 ? { code: 'little_time', days: daysLeft } : { code: 'enough_time' });
  if (pairFromMock) assumptions.push({ code: 'pair_from_mock', subjects: main });
  if (blockLevel.size) assumptions.push({ code: 'block_level', subjects: [...blockLevel] });
  if (untagged > 0) assumptions.push({ code: 'untagged', percent: Math.max(Math.round((untagged / counted) * 100), 1) });
  if (scale.unit === 'milliy75') assumptions.push({ code: 'milliy75' });
  if (scale.unit === 'percent') assumptions.push({ code: 'percent' });
  return {
    ...base, status: shown.length ? 'ready' : timeFactor === 0 && opportunities.length ? 'exam_day' : 'insufficient', current, target,
    gap: target !== null && scale.target && current ? Math.max(Math.round((target - current.value) * 10) / 10, 0) : null,
    opportunities: shown.map(({ raw: _raw, ...o }) => o), unknown, order, soon,
    bySubject: list.map((subject) => {
      const mine = opportunities.filter((o) => o.subject === subject); const own = blocks.filter((b) => b.subject === subject);
      const n = answers[subject]?.n || 0;
      return { subject, questions: Math.round(own.reduce((s, b) => s + b.size, 0) * 10) / 10, worth: show(own.reduce((s, b) => s + b.size * b.points, 0), subject),
        total: n, accuracy: n >= settings.weak_min_sample ? answers[subject].c / n : null, gain: mine.length ? show(mine.reduce((s, o) => s + o.raw, 0), subject) : null, unknown: unknown.filter((u) => u.subject === subject).length };
    }).sort((a, b) => (b.gain ?? -1) - (a.gain ?? -1)),
    assumptions,
  };
}

// The single recommendation: all that a free account gets, and what the dashboard shows.
// reason: 'weak' | 'medium' | 'strong', the student's level in the topic.
export function topOpportunity(map) {
  const best = map.order[0] && map.opportunities.find((o) => o.subject === map.order[0].subject && o.topic === map.order[0].topic);
  if (!best) return { status: map.status === 'exam_day' ? 'exam_day' : 'insufficient', top: null };
  const { examSystem, subject, topic, label, gain, category, total, correct, available } = best;
  return { status: 'ready', scale: map.scale, top: { examSystem, subject, topic, label, gain, reason: category, total, correct, available } };
}
