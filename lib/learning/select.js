// Which questions go into a set. Pure functions: the pool comes from learning_pool (migration
// 014), which has already left out everything the student may not practise.
import { DEFAULT_SETTINGS } from './topics.js';
import { daysBetween } from '../../shared/learning.js';

const REST_DAYS = 14; // a question answered this recently is only used when there is nothing else
const topicOf = (q) => `${q.subject}|${q.topic ?? ''}`;

export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Best candidates first: never seen, then longest ago, then recent. A question in the revision
// queue is left to its schedule (3: only when the bank has nothing else, never when due).
export function preference(q, today) {
  if (q.review === 'active') return q.dueOn && q.dueOn <= today ? 9 : 3;
  if (!q.lastDay) return 0;
  return daysBetween(q.lastDay, today) >= REST_DAYS ? 1 : 2;
}

// Takes n questions, one from each group in turn, so no topic or subject crowds out the others.
export function takeEvenly(candidates, n, groupOf) {
  const groups = new Map();
  for (const q of candidates) { const k = groupOf(q); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(q); }
  const out = [];
  while (out.length < n && [...groups.values()].some((g) => g.length)) {
    for (const g of groups.values()) { if (out.length === n) break; if (g.length) out.push(g.shift()); }
  }
  return out;
}

function choose(pool, n, taken, { today, rng, maxPreference = 2, easyFirst = false }) {
  const usable = shuffle(pool, rng).filter((q) => !taken.has(q.id)).map((q) => ({ q, p: preference(q, today) })).filter((x) => x.p <= maxPreference);
  const level = { easy: 0, medium: 1, hard: 2 };
  usable.sort((a, b) => a.p - b.p || (easyFirst ? (level[a.q.difficulty] ?? 1) - (level[b.q.difficulty] ?? 1) : 0));
  const picked = [];
  // Whole preference classes in turn: an unseen question of any topic before a repeated one.
  for (let p = 0; p <= maxPreference && picked.length < n; p++) {
    const group = usable.filter((x) => x.p === p).map((x) => x.q);
    // Subjects in turn, and within a subject its topics in turn.
    const bySubject = new Map();
    for (const q of group) { if (!bySubject.has(q.subject)) bySubject.set(q.subject, []); bySubject.get(q.subject).push(q); }
    const ordered = [...bySubject.values()].flatMap((g) => takeEvenly(g, g.length, topicOf));
    picked.push(...takeEvenly(ordered, n - picked.length, (q) => q.subject));
  }
  picked.forEach((q) => taken.add(q.id));
  return picked;
}

// The daily set. due: question ids of scheduled reviews, most urgent first (already cut to the
// student's remaining review allowance). weak: topics from weakestTopics(). Missing reviews are
// replaced by weak-topic questions, missing weak-topic questions by mixed ones.
export function pickDaily({ due = [], weak = [], pool = [], settings = DEFAULT_SETTINGS, today, rng = Math.random }) {
  const size = settings.daily_reviews + settings.daily_weak + settings.daily_mixed;
  const reviews = [...new Set(due)].slice(0, settings.daily_reviews);
  const taken = new Set(reviews);
  const weakKeys = new Set(weak.map((t) => `${t.subject}|${t.topic}`));
  const isNew = reviews.length === 0 && weak.length === 0;
  const weakPicked = weakKeys.size === 0 ? []
    : choose(pool.filter((q) => weakKeys.has(topicOf(q))), Math.min(size - settings.daily_mixed - reviews.length, size), taken, { today, rng });
  let mixed = choose(pool, size - reviews.length - weakPicked.length, taken, { today, rng, easyFirst: isNew });
  if (reviews.length + weakPicked.length + mixed.length < size) {
    mixed = mixed.concat(choose(pool, size - reviews.length - weakPicked.length - mixed.length, taken, { today, rng, maxPreference: 3 }));
  }
  const composition = { review: reviews.length, weak: weakPicked.length, mixed: mixed.length, target: size };
  const rest = shuffle([...weakPicked, ...mixed], rng).map((q) => q.id);
  return { ids: [...reviews, ...rest], composition };
}

// A set that lets topics be judged: the topics closest to a first estimate get the answers they
// lack, instead of one question from each of ten. topics: classifyTopics() of the student.
export function pickDiagnostic({ pool = [], topics = [], count, settings = DEFAULT_SETTINGS, today, rng = Math.random }) {
  const answered = new Map(topics.map((t) => [topicOf(t), Number(t.total)]));
  const groups = new Map();
  for (const q of shuffle(pool, rng)) if (q.topic && !q.lastDay && !q.review) groups.set(topicOf(q), [...(groups.get(topicOf(q)) || []), q]);
  const open = [...groups].map(([key, list]) => ({
    key, subject: list[0].subject, list, need: Math.max(settings.weak_min_sample - (answered.get(key) || 0), 0), worth: list.reduce((n, q) => n + (Number(q.points) || 0), 0),
  })).filter((g) => g.need > 0 && g.list.length >= g.need);
  const picked = []; const used = new Set();
  while (open.length && picked.length < count) {
    // Fewest answers missing first, then a subject not in the set yet, then the topic worth more points.
    open.sort((a, b) => a.need - b.need || used.has(a.subject) - used.has(b.subject) || b.worth - a.worth);
    const g = open.shift();
    if (picked.length && g.need > count - picked.length) continue;
    picked.push(...g.list.slice(0, Math.min(g.need, count - picked.length))); used.add(g.subject);
  }
  const taken = new Set(picked.map((q) => q.id));
  const rest = picked.length < count ? pickPractice({ pool: pool.filter((q) => !taken.has(q.id)), count: count - picked.length, today, rng }) : [];
  return shuffle([...taken, ...rest], rng);
}

// A practice set: topics in turn, unseen questions first.
export function pickPractice({ pool = [], count, today, rng = Math.random }) {
  const taken = new Set();
  let picked = choose(pool, count, taken, { today, rng });
  if (picked.length < count) picked = picked.concat(choose(pool, count - picked.length, taken, { today, rng, maxPreference: 3 }));
  return shuffle(picked, rng).map((q) => q.id);
}
