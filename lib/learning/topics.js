// Weak topics. The one definition used by the dashboard, results, practice, the daily set, the
// points map, the study plan and analytics.
//
// Input: rows of learning_topic_stats (migration 014): the FIRST answer to each distinct
// question in the window, so repeating a question does not improve or worsen a topic.
//
// With few answers a raw percentage swings wildly, so topics are ranked by a smoothed accuracy:
// the student's own accuracy in the subject counts as PRIOR extra answers. The figures a student
// sees (correct / total) are always the real ones.
export const PRIOR = 4;
export const WEAK_BELOW = 0.5;
export const STRONG_FROM = 0.75;

export const DEFAULT_SETTINGS = Object.freeze({
  practice_free_daily: 20, review_free_daily: 10, daily_reviews: 5, daily_weak: 3, daily_mixed: 2,
  weak_window_days: 90, weak_min_sample: 5, weak_standard_sample: 10, ai_free_total: 3, ai_premium_daily: 30,
});

export const reliabilityOf = (n, s = DEFAULT_SETTINGS) => (n < s.weak_min_sample ? 'insufficient' : n < s.weak_standard_sample ? 'provisional' : 'standard');
export const categoryOf = (smoothed) => (smoothed < WEAK_BELOW ? 'weak' : smoothed < STRONG_FROM ? 'medium' : 'strong');
export const smooth = (correct, total, baseline, prior = PRIOR) => (correct + prior * baseline) / (total + prior);

// Every classified topic, weakest first; topics without enough answers last. category is null
// for those. accuracy is null when there is not enough data to state one.
export function classifyTopics(stats, { settings = DEFAULT_SETTINGS, examSystem = null, subjects = null } = {}) {
  const rows = (stats || []).filter((r) => r.subject && (!examSystem || r.examSystem === examSystem) && (!subjects?.length || subjects.includes(r.subject)));
  const bySubject = {};
  for (const r of rows) {
    const s = bySubject[`${r.examSystem}|${r.subject}`] ||= { n: 0, c: 0 };
    s.n += Number(r.total); s.c += Number(r.correct);
  }
  return rows.filter((r) => r.topic).map((r) => {
    const s = bySubject[`${r.examSystem}|${r.subject}`];
    const total = Number(r.total); const correct = Number(r.correct);
    // The subject's own accuracy, itself pulled to one half while there are few answers.
    const baseline = smooth(s.c, s.n, 0.5);
    const smoothed = smooth(correct, total, baseline);
    const reliability = reliabilityOf(total, settings);
    const enough = reliability !== 'insufficient';
    return {
      examSystem: r.examSystem, subject: r.subject, topic: r.topic, label: r.label, total, correct,
      accuracy: enough ? correct / total : null, smoothed, reliability, category: enough ? categoryOf(smoothed) : null, lastAt: r.lastAt ?? null,
    };
  }).sort((a, b) => (a.category === null) - (b.category === null) || a.smoothed - b.smoothed || b.total - a.total
    || `${a.subject}|${a.topic}`.localeCompare(`${b.subject}|${b.topic}`));
}

// The weakest topics there is evidence for. A topic the student is strong in is never called weak.
export const weakestTopics = (classified, limit = 3) => classified.filter((t) => t.category === 'weak' || t.category === 'medium').slice(0, limit);

// { topics, status, answered, needed }: status 'ready' | 'insufficient' (answer more first) |
// 'strong' | 'untagged' (the questions answered have no topic, see learner()).
export function weakSummary(classified, { settings = DEFAULT_SETTINGS, limit = 3, untagged = false } = {}) {
  const topics = weakestTopics(classified, limit);
  const enough = classified.some((t) => t.category !== null);
  const best = classified.reduce((m, t) => Math.max(m, t.total), 0);
  return {
    status: topics.length ? 'ready' : enough ? 'strong' : untagged ? 'untagged' : 'insufficient', topics,
    answered: classified.reduce((n, t) => n + t.total, 0), needed: enough ? 0 : Math.max(settings.weak_min_sample - best, 1), minSample: settings.weak_min_sample,
  };
}
