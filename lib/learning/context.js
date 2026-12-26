// What the learning routes share: database calls, settings, goal, question catalog, topic
// statistics. Everything about a student is read again on every request; only the settings and
// the catalog (the same for everyone) are cached.
import { UnavailableError } from '../examApi.js';
import { cached } from '../cache.js';
import { DEFAULT_SETTINGS, classifyTopics } from './topics.js';
import { goalSubjects, tashkentDay, daysBetween } from '../../shared/learning.js';

const SETTINGS_TTL_MS = 60_000;
const CATALOG_TTL_MS = 5 * 60_000;

export function createLearningContext({ supabaseAdmin }) {
  // A database rule refused the request ('practice_limit', 'Invalid session', ...).
  class RuleError extends Error {}

  async function read(what, query) {
    const { data, error } = await query;
    if (error) throw new UnavailableError(what, error);
    return data;
  }
  // P0001 is RAISE EXCEPTION in the function: its text is a rule, see ruleResponse in learningApi.js.
  async function rpc(name, args) {
    const { data, error } = await supabaseAdmin.rpc(name, args);
    if (error?.code === 'P0001') throw new RuleError(error.message);
    if (error) throw new UnavailableError(name, error);
    return data;
  }

  const settings = () => cached('learning:settings', SETTINGS_TTL_MS, async () => {
    const rows = await read('learning settings', supabaseAdmin.from('learning_settings').select('key, value'));
    return { ...DEFAULT_SETTINGS, ...Object.fromEntries((rows || []).map((r) => [r.key, Number(r.value)])) };
  });

  // { topics: [{examSystem, subject, topic, label, count, easy, medium, hard, points}], mocks: [...] }
  // mocks includes premium ones for everybody (they are listed as such); topics counts only what
  // this kind of account may practise.
  const catalog = (premium) => cached(`learning:catalog:${premium ? 'premium' : 'free'}`, CATALOG_TTL_MS, () => rpc('learning_catalog', { p_premium: premium }));

  const isPremium = (entitlement) => !!entitlement && !entitlement.suspended && (entitlement.active || entitlement.profile?.role === 'admin');

  async function goal(userId) {
    const [row, profile] = await Promise.all([
      read('goal', supabaseAdmin.from('learning_goals').select('*').eq('user_id', userId).maybeSingle()),
      read('profile', supabaseAdmin.from('profiles').select('target_score, exam_date').eq('id', userId).maybeSingle()),
    ]);
    const today = tashkentDay();
    const examDate = profile?.exam_date ? String(profile.exam_date).slice(0, 10) : null;
    // A date set on the profile page before goals existed is an exact one.
    const kind = row && row.exam_date_kind !== 'unknown' ? row.exam_date_kind : examDate ? 'exact' : 'unknown';
    const target = Number(String(profile?.target_score ?? '').replace(',', '.'));
    return {
      status: row?.status || 'pending', examSystem: row?.exam_system || null, subjects: row?.subjects || [],
      targetScore: profile?.target_score && Number.isFinite(target) ? target : null,
      examDate, examDateKind: kind, examPeriod: row?.exam_period || null,
      // Only the month is known: once it has begun, the time left is to its end.
      daysLeft: !examDate ? null : kind === 'approximate' && row.exam_period === today.slice(0, 7)
        ? daysBetween(today, new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10)) : daysBetween(today, examDate),
      currentLevel: row?.current_level === null || row?.current_level === undefined ? null : Number(row.current_level),
      minutesPerDay: row?.minutes_per_day || null, studyDays: row?.study_days || [],
    };
  }

  async function topicStats(userId, cfg) {
    const since = new Date(Date.now() - cfg.weak_window_days * 86_400_000).toISOString();
    return rpc('learning_topic_stats', { p_user_id: userId, p_since: since });
  }

  // Which exam and subjects advice is about: the goal; without one the exam system the student
  // has answered most questions of; for a new student the one with the largest question bank.
  function scopeOf(g, stats, cat) {
    if (g.examSystem) return { examSystem: g.examSystem, subjects: goalSubjects(g), main: g.subjects, fromGoal: true };
    const most = (rows, value) => {
      const sum = {};
      for (const r of rows || []) if (r.examSystem) sum[r.examSystem] = (sum[r.examSystem] || 0) + Number(r[value]);
      return Object.entries(sum).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    };
    return { examSystem: most(stats, 'total') || most(cat.topics, 'count'), subjects: [], main: [], fromGoal: false };
  }

  // Goal, scope and classified topics in one go: what nearly every feature starts from.
  async function learner(userId, premium) {
    const [cfg, g, cat] = await Promise.all([settings(), goal(userId), catalog(premium)]);
    const stats = await topicStats(userId, cfg);
    const scope = scopeOf(g, stats, cat);
    const topics = classifyTopics(stats, { settings: cfg, ...scope });
    // Enough answers, but none of the questions has a topic: answering more will not name one.
    const answered = stats.filter((r) => r.examSystem === scope.examSystem && (!scope.subjects.length || scope.subjects.includes(r.subject))).reduce((n, r) => n + Number(r.total), 0);
    return { settings: cfg, goal: g, catalog: cat, stats, scope, topics, untagged: topics.length === 0 && answered >= cfg.weak_standard_sample };
  }

  return { supabaseAdmin, read, rpc, RuleError, settings, catalog, isPremium, goal, topicStats, scopeOf, learner, summaryParts: [] };
}
