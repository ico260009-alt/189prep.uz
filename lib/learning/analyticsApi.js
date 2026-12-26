// GET /api/learning/analytics?days=7|30|90|0&exam=dtm and GET /api/learning/points, and the
// points part of the dashboard summary. The arithmetic is in analytics.js and points.js.
//
// A free account gets the overview with its three weakest topics, and the one best step of the
// points map. Nothing else is in its response, so there is nothing to unlock in the browser.
import { cached } from '../cache.js';
import { weakSummary } from './topics.js';
import { PERIODS, buildAnalytics, buildOverview, examScores, readFacts } from './analytics.js';
import { buildPointsMap, topOpportunity } from './points.js';

const BANK_TTL_MS = 5 * 60_000;
const PAGE = 1000; // PostgREST returns at most this many rows
const DEFAULT_DAYS = 90;

export function registerAnalyticsApi(ctx) {
  const { read, rpc, supabaseAdmin } = ctx;

  // Every row of a query, page by page. build(): a new query with a stable order.
  async function readAll(what, build) {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const rows = (await read(what, build().range(from, from + PAGE - 1))) || [];
      out.push(...rows);
      if (rows.length < PAGE) return out;
    }
  }

  // Which questions an exam system has and what they are about: the same for every student.
  const bankOf = (examSystem) => cached(`learning:bank:${examSystem}`, BANK_TTL_MS, async () => {
    const rows = await readAll('question index', () => supabaseAdmin.from('learning_questions')
      .select('id, test_id, subject, topic, topic_label, block, points, served').eq('exam_system', examSystem).neq('question_type', 'essay').order('id'));
    return rows.map((r) => ({ id: r.id, testId: r.test_id, subject: r.subject, topic: r.topic, label: r.topic_label, block: r.block, points: Number(r.points) || 0, served: r.served }));
  });

  // Main subjects of each paper (DTM: in the order of the paper).
  function papersOf(bank) {
    const papers = new Map();
    for (const q of bank) {
      if (!q.subject || q.block === 'core') continue;
      const p = papers.get(q.testId) || {};
      if (q.block === 'main2') p.second = q.subject; else p.first = q.subject;
      papers.set(q.testId, p);
    }
    return new Map([...papers].map(([id, p]) => [id, [p.first, p.second].filter(Boolean)]));
  }

  // What the points map is about, and the exams that show the student's level in it.
  function targetOf(scope, bank, mocks) {
    const papers = papersOf(bank); const scores = examScores(mocks, scope.examSystem);
    let { main, subjects } = scope; let pairFromMock = false;
    if (scope.examSystem === 'dtm' && main.length === 0) {
      main = papers.get(scores.findLast((s) => papers.get(s.testId)?.length === 2)?.testId) || [];
      pairFromMock = main.length > 0;
    }
    if (scope.examSystem === 'dtm') subjects = [...new Set(['ona_tili', 'matematika', 'tarix', ...main])];
    const same = (testId) => {
      const own = papers.get(testId); // DTM: the same pair in the same order, which decides the points
      if (!own?.length) return false;
      return scope.examSystem === 'dtm' ? main.length > 0 && own.length === main.length && own.every((s, i) => s === main[i]) : subjects.length === 1 && own.every((s) => subjects.includes(s));
    };
    return { main, subjects, pairFromMock, scores: scores.filter((s) => same(s.testId)) };
  }

  async function pointsMap(l, mocks) {
    const { examSystem } = l.scope;
    if (!examSystem) return null;
    const bank = await bankOf(examSystem);
    const now = Date.now();
    // Papers students can see today; one that opens later is not described in advance.
    const open = new Set(l.catalog.mocks.filter((m) => m.examSystem === examSystem && (!m.from || Date.parse(m.from) <= now)).map((m) => m.id));
    const scope = l.scope.fromGoal || examSystem === 'dtm' ? l.scope
      : { ...l.scope, subjects: [...new Set(l.stats.filter((r) => r.examSystem === examSystem && r.subject).map((r) => r.subject))] };
    const target = targetOf(scope, bank, mocks);
    const practice = {};
    for (const t of l.catalog.topics) {
      if (t.examSystem !== examSystem) continue;
      if (t.topic) practice[`${t.subject}|${t.topic}`] = Number(t.count);
      practice[`${t.subject}|`] = (practice[`${t.subject}|`] || 0) + Number(t.count);
    }
    return buildPointsMap({ examSystem, ...target, goal: l.goal, bank: bank.filter((q) => open.has(q.testId)), topics: l.topics, stats: l.stats, practice, settings: l.settings });
  }

  // The personal plan weighs topics by the same map.
  ctx.pointsMap = pointsMap;

  async function finishedSets(userId) {
    const rows = await readAll('practice sets', () => supabaseAdmin.from('test_sessions').select('id').eq('user_id', userId).eq('status', 'completed').not('learning_kind', 'is', null).order('id'));
    return new Set(rows.map((r) => r.id));
  }

  // Seconds a question of the real paper allows: the middle one of the published papers.
  function examPace(catalog, examSystem) {
    const s = catalog.mocks.filter((m) => m.examSystem === examSystem && m.minutes > 0 && m.questions > 0).map((m) => (m.minutes * 60) / m.questions).sort((a, b) => a - b);
    return s.length ? Math.round(s[s.length >> 1]) : null;
  }

  ctx.get('analytics', async (req, premium) => {
    const userId = req.user.id;
    const days = req.query.days === undefined ? DEFAULT_DAYS : Number(req.query.days);
    if (!PERIODS.includes(days) || Array.isArray(req.query.days)) return ctx.bad('Invalid period');
    if (req.query.exam !== undefined && typeof req.query.exam !== 'string') return ctx.bad('Invalid exam');
    const now = Date.now() / 1000;
    // The free overview covers all time. With Pro: the period and the equal one before it.
    const since = premium && days ? new Date((now - 2 * days * 86_400) * 1000).toISOString() : '1970-01-01T00:00:00Z';
    const [l, mocks, rows, doneSets, reviews] = await Promise.all([
      ctx.learner(userId, premium), ctx.completedMocks(userId), rpc('learning_facts', { p_user_id: userId, p_since: since }), finishedSets(userId),
      premium ? readAll('revision schedule', () => supabaseAdmin.from('review_items').select('question_id, status, stage, due_on, wrong_count').eq('user_id', userId).order('question_id')) : [],
    ]);
    const facts = readFacts(rows);
    const systems = [...new Set([l.scope.examSystem, ...mocks.map((m) => m.mock_tests?.exam_system), ...l.stats.map((r) => r.examSystem), ...facts.map((f) => f.examSystem)].filter(Boolean))];
    const examSystem = req.query.exam ?? l.scope.examSystem ?? null;
    if (examSystem !== null && !systems.includes(examSystem)) return ctx.bad('Invalid exam');
    const head = { premium, examSystem, systems, scope: l.scope, goal: { examSystem: l.goal.examSystem, targetScore: l.goal.targetScore, daysLeft: l.goal.daysLeft }, windowDays: l.settings.weak_window_days };
    const scores = examScores(mocks, examSystem);
    const bank = examSystem ? await bankOf(examSystem) : [];
    const goalScores = examSystem === l.scope.examSystem ? targetOf(l.scope, bank, mocks).scores : [];
    const inScope = examSystem === l.scope.examSystem;
    const weak = inScope ? ctx.weakOf(l) : weakSummary([], { settings: l.settings });

    if (!premium) return { ...head, days: 0, overview: buildOverview({ facts, scores, goalScores, examSystem, goal: l.goal, doneSets, now }), weak };

    const byId = new Map(bank.map((q) => [q.id, q]));
    const items = reviews.filter((r) => byId.has(r.question_id)).map((r) => {
      const q = byId.get(r.question_id);
      return { subject: q.subject, topic: q.topic, label: q.label, served: q.served, status: r.status, stage: r.stage, dueOn: r.due_on, wrongCount: r.wrong_count };
    });
    const map = inScope ? await pointsMap(l, mocks) : null;
    return {
      ...head, days,
      ...buildAnalytics({
        facts, scores, goalScores, examSystem, days, goal: l.goal, settings: l.settings, items, doneSets, now, weak,
        stats: days === l.settings.weak_window_days ? l.stats : null, examPace: examPace(l.catalog, examSystem),
        points: map && topOpportunity(map), mock: inScope ? ctx.recommendMock(l.catalog, l.scope, mocks, premium) : null,
      }),
    };
  });

  ctx.get('points', async (req, premium) => {
    const [l, mocks, reviews] = await Promise.all([ctx.learner(req.user.id, premium), ctx.completedMocks(req.user.id), premium ? ctx.reviewsOf(req.user.id) : null]);
    const map = await pointsMap(l, mocks);
    const head = { premium, scope: l.scope, minSample: l.settings.weak_min_sample, windowDays: l.settings.weak_window_days };
    if (!map) return { ...head, status: 'no_papers', top: null };
    if (!premium) return { ...head, examSystem: map.examSystem, ...topOpportunity(map) };
    // Mistakes on the topic that can be revised today.
    const due = new Map(reviews.topics.map((t) => [`${t.subject}|${t.topic}`, t.due]));
    return { ...head, ...map, opportunities: map.opportunities.map((o) => ({ ...o, due: o.topic ? due.get(`${o.subject}|${o.topic}`) || 0 : reviews.topics.reduce((n, t) => n + (t.subject === o.subject ? t.due : 0), 0) })) };
  });

  ctx.summaryParts.push(async ({ learner, completed }) => {
    const map = await pointsMap(learner, completed);
    return { points: map ? topOpportunity(map) : { status: 'insufficient', top: null } };
  });
}
