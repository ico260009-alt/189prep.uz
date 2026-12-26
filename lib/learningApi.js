// Learning API (migration 014): goals, daily set, topic practice, scheduled reviews, weakest
// topics and the dashboard summary. The study plan, analytics / points map and AI explanations
// register their own routes with the same context (lib/learning/*Api.js).
//
//   GET  /api/learning/options            exams, subjects and topics that have questions
//   GET  /api/learning/summary            everything the dashboard needs
//   GET  /api/learning/goals   POST       study goal (onboarding and profile)
//   GET  /api/learning/weak-topics        three weakest topics (all of them with premium)
//   GET  /api/learning/reviews            mistakes and their revision schedule
//   GET  /api/learning/bookmarks
//   GET  /api/learning/history            finished and unfinished practice
//   POST /api/learning/daily/start        today's set (created once a day)
//   POST /api/learning/practice/start     topic practice
//   POST /api/learning/review/start       scheduled reviews that are due
//   POST /api/learning/retry/start        chosen mistakes / bookmarks, or a session's mistakes
//   GET  /api/learning/session/:id        questions; keys only of answered ones
//   POST /api/learning/session/:id/answer
//   POST /api/learning/session/:id/finish
//
// Limits, grading and the revision schedule are enforced in the database, in the transaction
// that stores the answer.
import { sendError } from './examApi.js';
import { isUuid, rejectIfNotUuid } from './validate.js';
import { createLearningContext } from './learning/context.js';
import { weakSummary } from './learning/topics.js';
import { pickDaily, pickDiagnostic, pickPractice } from './learning/select.js';
import { nextAction } from './learning/nextAction.js';
import { MAX_PRACTICE_COUNT, PRACTICE_COUNTS, addDays, isExamSystem, tashkentDay, validateGoal } from '../shared/learning.js';

export const REVIEW_SET_SIZE = 20;
const UNFINISHED_DAYS = 7;

const RULES = [
  ['practice_limit', 403, 'practice_limit', 'Daily practice limit reached'],
  ['review_limit', 403, 'review_limit', 'Daily review limit reached'],
  ['locked until its exam is over', 403, 'answer_locked', 'This question is locked until its exam is over'],
  ['Account suspended', 403, 'account_unavailable', 'Account suspended or profile not found'],
  ['Session closed', 409, 'session_closed', 'This session is closed'],
  ['Invalid session', 404, 'not_found', 'Session not found'],
  ['Question not found', 404, 'not_found', 'Question not found in this session'],
  ['No accessible questions', 404, 'no_questions', 'No questions available'],
  ['Answer is required', 400, 'invalid_answer', 'An answer (max 2000 characters) is required'],
  ['Too many questions', 400, 'invalid_request', 'Too many questions'],
];

export function registerLearningApi(app, { supabaseAdmin, authMiddleware, learningLimiter, saveLimiter, requireActiveAccount }) {
  const ctx = createLearningContext({ supabaseAdmin });
  const { rpc, read } = ctx;
  const active = requireActiveAccount(supabaseAdmin);

  // handler(req, premium) returns the response body, or { status, body }.
  const route = (label, handler) => async (req, res) => {
    try {
      const out = await handler(req, ctx.isPremium(req.entitlement), res);
      if (res.headersSent) return;
      if (out && Number.isInteger(out.status) && 'body' in out) res.status(out.status).json(out.body);
      else res.json(out);
    } catch (err) {
      if (err instanceof ctx.RuleError) {
        const rule = RULES.find(([text]) => err.message.includes(text));
        if (rule) {
          const body = { error: rule[3], code: rule[2] };
          if (rule[2].endsWith('_limit')) body.usage = await rpc('learning_usage_json', { p_user_id: req.user.id }).catch(() => undefined);
          return res.status(rule[1]).json(body);
        }
      }
      sendError(res, label, err);
    }
  };
  // PostgreSQL text holds neither a NUL nor half a surrogate pair.
  const unstorable = (v) => (typeof v === 'string' ? v.includes('\0') || !v.isWellFormed() : v !== null && typeof v === 'object' && Object.values(v).some(unstorable));
  const readable = (req, res, next) => (unstorable(req.body) || unstorable(req.query) ? res.status(400).json({ error: 'Invalid text', code: 'invalid_request' }) : next());
  const get = (path, handler) => app.get(`/api/learning/${path}`, authMiddleware, learningLimiter, active, readable, route(path, handler));
  const post = (path, handler, limiter = learningLimiter) => app.post(`/api/learning/${path}`, authMiddleware, limiter, active, readable, route(path, handler));
  const bad = (error, code = 'invalid_request', status = 400) => ({ status, body: { error, code } });

  // ---------- data ----------

  const usageOf = (userId) => rpc('learning_usage_json', { p_user_id: userId });
  const reviewsOf = (userId, filter = { limit: 0 }) => rpc('learning_reviews', { p_user_id: userId, p_filter: filter });

  async function dailyState(userId, cfg) {
    const total = cfg.daily_reviews + cfg.daily_weak + cfg.daily_mixed;
    const row = await read('daily set', supabaseAdmin.from('daily_sets').select('session_id, composition').eq('user_id', userId).eq('day', tashkentDay()).maybeSingle());
    if (!row) return { status: 'not_started', answered: 0, total, sessionId: null };
    const s = await read('daily session', supabaseAdmin.from('test_sessions').select('status, question_total, correct_count, session_questions(is_answered)').eq('id', row.session_id).maybeSingle());
    return {
      status: s?.status === 'in_progress' ? 'in_progress' : 'completed', sessionId: row.session_id, total: s?.question_total ?? total,
      answered: (s?.session_questions || []).filter((q) => q.is_answered).length, correct: s?.correct_count ?? null, composition: row.composition,
    };
  }

  // status 'in_progress': sets with an answer in them, not finished. One that was only opened is
  // nothing to go back to. Today's daily set has its own place; yesterday's can still be finished.
  async function sessionRows(userId, status, limit, minAnswered = 1) {
    const open = status === 'in_progress'; const yesterday = addDays(tashkentDay(), -1);
    let q = supabaseAdmin.from('test_sessions')
      .select('id, learning_kind, learning_config, status, started_at, completed_at, question_total, correct_count, answered_count, time_spent_seconds, session_questions(is_answered), daily_sets(day)')
      .eq('user_id', userId).not('learning_kind', 'is', null).eq('status', status).order('started_at', { ascending: false }).limit(open ? 100 : limit);
    if (open) q = q.gte('started_at', new Date(Date.now() - UNFINISHED_DAYS * 86_400_000).toISOString());
    const rows = ((await read('practice sessions', q)) || []).filter((s) => !open || s.learning_kind !== 'daily' || [s.daily_sets].flat()[0]?.day === yesterday).map((s) => ({
      id: s.id, kind: s.learning_kind, config: s.learning_config || {}, status: s.status, startedAt: s.started_at, completedAt: s.completed_at,
      total: s.question_total, answered: (s.session_questions || []).filter((x) => x.is_answered).length, correct: s.correct_count, seconds: s.time_spent_seconds,
    }));
    return open ? rows.filter((s) => s.answered >= minAnswered && s.answered < s.total).slice(0, limit) : rows;
  }

  // Topics the student has finished a set on today.
  async function practisedToday(userId) {
    const rows = await read('sets of today', supabaseAdmin.from('test_sessions').select('learning_config')
      .eq('user_id', userId).eq('learning_kind', 'topic').eq('status', 'completed').gte('completed_at', `${tashkentDay()}T00:00:00+05:00`).limit(100));
    return new Set((rows || []).flatMap((r) => r.learning_config?.topics || []).map((t) => `${t.subject}|${t.topic}`));
  }

  // weakSummary() with what can be done about each topic: available (questions this account can
  // practise) and doneToday.
  function weakOf(l, { limit = 3, done = null } = {}) {
    const weak = weakSummary(l.topics, { settings: l.settings, limit, untagged: l.untagged });
    const count = (t) => Number(l.catalog.topics.find((c) => c.examSystem === t.examSystem && c.subject === t.subject && c.topic === t.topic)?.count) || 0;
    return { ...weak, topics: weak.topics.map((t) => ({ ...t, available: count(t), ...(done?.has(`${t.subject}|${t.topic}`) ? { doneToday: true } : {}) })) };
  }

  async function unfinishedExam(userId) {
    const rows = await read('unfinished exam', supabaseAdmin.from('test_sessions')
      .select('id, test_id, started_at, expires_at, mock_tests(title)').eq('user_id', userId).eq('status', 'in_progress').eq('session_type', 'exam')
      .gt('expires_at', new Date().toISOString()).order('started_at', { ascending: false }).limit(1));
    const s = rows?.[0];
    return s ? { id: s.id, testId: s.test_id, title: s.mock_tests?.title || '', expiresAt: s.expires_at } : null;
  }

  async function completedMocks(userId) {
    const rows = await read('completed exams', supabaseAdmin.from('test_sessions')
      .select('test_id, score, max_score, completed_at, mock_tests(title, subject, exam_system)').eq('user_id', userId).eq('status', 'completed').eq('session_type', 'exam')
      .order('completed_at', { ascending: false }).limit(200));
    return rows || [];
  }

  // The next mock to take: of the student's exam and subjects, one not taken yet, which this
  // account can open, newest first. A DTM paper is for one pair of main subjects; one with the
  // pair the other way round scores them differently and is only the second choice.
  function recommendMock(cat, scope, done, premium) {
    const taken = new Set(done.map((d) => d.test_id));
    const now = Date.now();
    const list = (cat.mocks || []).filter((m) => m.examSystem === scope.examSystem && !taken.has(m.id) && (!m.from || Date.parse(m.from) <= now)
      && (scope.main.length === 0 || (m.subjects || []).every((s) => scope.subjects.includes(s)))
      && (scope.examSystem !== 'dtm' || scope.main.every((s) => (m.subjects || []).includes(s))));
    if (scope.examSystem === 'dtm') { const swapped = (m) => scope.main.some((s, i) => m.subjects[i] !== s); list.sort((a, b) => swapped(a) - swapped(b)); }
    return list.find((m) => !m.premium) && !premium ? list.find((m) => !m.premium) : list[0] || null;
  }
  Object.assign(ctx, { usageOf, reviewsOf, dailyState, completedMocks, recommendMock, get, post, bad, sessionRows, weakOf, practisedToday });

  // ---------- reading ----------

  get('options', async (req, premium) => {
    const [cat, cfg, usage] = await Promise.all([ctx.catalog(premium), ctx.settings(), usageOf(req.user.id)]);
    const exams = {};
    const exam = (system) => exams[system] ||= { system, subjects: new Set(), pairs: new Map(), mocks: 0 };
    for (const t of cat.topics) if (isExamSystem(t.examSystem)) exam(t.examSystem).subjects.add(t.subject);
    for (const m of cat.mocks) {
      if (!isExamSystem(m.examSystem)) continue;
      const e = exam(m.examSystem); e.mocks += 1;
      const parts = String(m.subject || '').includes('|') && m.subjects?.length === 2 ? m.subjects : [];
      for (const s of m.subjects || []) e.subjects.add(s);
      if (parts.length === 2) e.pairs.set(parts.join('|'), parts);
    }
    return {
      premium, settings: cfg, usage,
      exams: Object.values(exams).map((e) => ({ system: e.system, subjects: [...e.subjects].sort(), pairs: [...e.pairs.values()], mocks: e.mocks })),
      topics: cat.topics,
    };
  });

  get('goals', async (req) => ctx.goal(req.user.id));

  post('goals', async (req) => {
    const current = await ctx.goal(req.user.id);
    const { errors, value } = validateGoal(req.body, { today: tashkentDay(), current });
    if (Object.keys(errors).length) return { status: 400, body: { error: 'Invalid goal', code: 'invalid_goal', fields: errors } };
    if (Object.keys(value).length) await rpc('learning_save_goals', { p_user_id: req.user.id, p: value });
    return ctx.goal(req.user.id);
  });

  get('weak-topics', async (req, premium) => {
    const l = await ctx.learner(req.user.id, premium);
    return { ...weakOf(l), scope: l.scope, windowDays: l.settings.weak_window_days, premium, ...(premium ? { all: l.topics } : {}) };
  });

  get('reviews', async (req) => {
    const { status, subject, topic } = req.query;
    if (status !== undefined && !['due', 'upcoming', 'mastered', 'all'].includes(status)) return bad('Invalid status');
    for (const v of [subject, topic]) if (v !== undefined && (typeof v !== 'string' || v.length > 200)) return bad('Invalid filter');
    const int = (v, max) => Math.min(Math.max(Number.parseInt(v, 10) || 0, 0), max);
    const [reviews, usage] = await Promise.all([
      reviewsOf(req.user.id, { status: status || 'all', subject, topic, limit: int(req.query.limit, 100) || 30, offset: int(req.query.offset, 100_000) }), usageOf(req.user.id)]);
    return { ...reviews, usage };
  });

  get('bookmarks', async (req) => ({ items: await rpc('learning_bookmarks', { p_user_id: req.user.id }) }));

  get('history', async (req) => {
    const [done, open] = await Promise.all([sessionRows(req.user.id, 'completed', 50), sessionRows(req.user.id, 'in_progress', 5)]);
    return { completed: done, unfinished: open };
  });

  get('summary', async (req, premium) => {
    const userId = req.user.id;
    const [l, usage, reviews, exam, open, done, practised] = await Promise.all([
      ctx.learner(userId, premium), usageOf(userId), reviewsOf(userId), unfinishedExam(userId), sessionRows(userId, 'in_progress', 1), completedMocks(userId), practisedToday(userId)]);
    const daily = await dailyState(userId, l.settings);
    if (daily.status === 'not_started') {
      const inScope = l.catalog.topics.some((t) => t.examSystem === l.scope.examSystem && (!l.scope.subjects.length || l.scope.subjects.includes(t.subject)));
      daily.available = inScope || reviews.counts.due > 0;
    }
    const mock = recommendMock(l.catalog, l.scope, done, premium);
    const state = {
      premium, goal: l.goal, scope: l.scope, usage, daily,
      reviews: { ...reviews.counts, reviewedToday: reviews.reviewedToday },
      weak: weakOf(l, { done: practised }),
      unfinishedExam: exam, unfinishedPractice: open[0] || null, mock,
      lastExam: done[0] ? { testId: done[0].test_id, title: done[0].mock_tests?.title || '', examSystem: done[0].mock_tests?.exam_system || null, score: Number(done[0].score) || 0,
        maxScore: done[0].max_score === null ? null : Number(done[0].max_score), completedAt: done[0].completed_at } : null,
    };
    // The plan and the points map add their part. One that fails does not take the dashboard down.
    const parts = await Promise.allSettled(ctx.summaryParts.map((part) => part({ req, premium, learner: l, state, completed: done })));
    for (const p of parts) { if (p.status === 'fulfilled') Object.assign(state, p.value); else console.error('learning summary part:', p.reason?.message || p.reason); }
    return { ...state, nextAction: nextAction(state) };
  });

  // ---------- starting ----------

  const start = async (userId, kind, ids, config) => {
    if (ids.length === 0) return { status: 404, body: { error: 'No questions available', code: 'no_questions' } };
    return rpc('learning_start_session', { p_user_id: userId, p_kind: kind, p_question_ids: ids, p_config: config });
  };
  const planTask = (body) => (isUuid(body?.planTaskId) ? { planTaskId: body.planTaskId } : {});

  post('daily/start', async (req, premium) => {
    const userId = req.user.id;
    const cfg = await ctx.settings();
    const today = await dailyState(userId, cfg);
    if (today.sessionId) return { sessionId: today.sessionId, created: false, count: today.total };
    const [l, usage] = await Promise.all([ctx.learner(userId, premium), usageOf(userId)]);
    const allowed = Math.min(cfg.daily_reviews, usage.review.remaining ?? cfg.daily_reviews);
    const [due, pool] = await Promise.all([
      // Reviews of the student's own exam; mistakes from another exam wait for the mistakes page.
      allowed > 0 ? reviewsOf(userId, { status: 'due', availableOnly: true, examSystem: l.scope.examSystem || undefined, subjects: l.scope.subjects, limit: allowed }) : { items: [] },
      rpc('learning_pool', { p_user_id: userId, p_filter: { examSystem: l.scope.examSystem, subjects: l.scope.subjects, perTopic: 20 } }),
    ]);
    const picked = pickDaily({ due: due.items.map((i) => i.questionId), weak: weakSummary(l.topics, { settings: cfg }).topics, pool, settings: cfg, today: tashkentDay() });
    return start(userId, 'daily', picked.ids, { composition: picked.composition, examSystem: l.scope.examSystem });
  });

  // Body: examSystem?, subject? (omitted: all goal subjects), topics? [topic keys of subject] or
  // [{subject, topic}], difficulties?, count, focus: 'weak' (weakest topics), source?, planTaskId?
  // source 'diagnostic': while no topic can be judged yet, the set is chosen so that some can be.
  post('practice/start', async (req, premium) => {
    const b = req.body || {}; const userId = req.user.id;
    const count = Number(b.count);
    if (!Number.isInteger(count) || count < 1 || count > MAX_PRACTICE_COUNT) return bad(`count must be an integer from 1 to ${MAX_PRACTICE_COUNT}`);
    if (!premium && count > Math.max(...PRACTICE_COUNTS)) return bad('This set size needs Pro', 'subscription_required', 403);
    if (b.examSystem !== undefined && !isExamSystem(b.examSystem)) return bad('Invalid exam');
    if (b.subject !== undefined && (typeof b.subject !== 'string' || !b.subject || b.subject.length > 100)) return bad('Invalid subject');
    const difficulties = b.difficulties ?? [];
    if (!Array.isArray(difficulties) || difficulties.length > 3 || !difficulties.every((d) => ['easy', 'medium', 'hard'].includes(d))) return bad('Invalid difficulty');
    let topics = b.topics ?? [];
    if (!Array.isArray(topics) || topics.length > 30) return bad('Invalid topics');
    topics = topics.map((t) => (typeof t === 'string' ? { subject: b.subject, topic: t } : { subject: t?.subject, topic: t?.topic }));
    if (!topics.every((t) => typeof t.subject === 'string' && typeof t.topic === 'string' && t.topic.length <= 200)) return bad('Invalid topics');
    if (b.focus !== undefined && b.focus !== 'weak') return bad('Invalid focus');
    // Several chosen topics in one set, and a mix of all weak topics, are premium.
    if (!premium && (topics.length > 1 || b.focus === 'weak')) return bad('Combined topics need Pro', 'subscription_required', 403);

    const usage = await usageOf(userId);
    if (usage.practice.remaining === 0) return { status: 403, body: { error: 'Daily practice limit reached', code: 'practice_limit', usage } };
    const n = Math.min(count, usage.practice.remaining ?? count);

    let subjects = b.subject ? [b.subject] : []; let examSystem = b.examSystem; let diagnostic = null;
    if (!examSystem || b.focus === 'weak' || (!b.subject && topics.length === 0)) {
      const l = await ctx.learner(userId, premium);
      examSystem ||= l.scope.examSystem;
      if (!b.subject && topics.length === 0 && examSystem === l.scope.examSystem) subjects = l.scope.subjects;
      if (b.source === 'diagnostic' && b.focus !== 'weak' && !b.subject && topics.length === 0 && weakSummary(l.topics, { settings: l.settings }).status === 'insufficient') diagnostic = l;
      if (b.focus === 'weak') {
        topics = weakSummary(l.topics, { settings: l.settings, limit: 5 }).topics.map(({ subject, topic }) => ({ subject, topic }));
        if (topics.length === 0) return bad('Not enough answers to find weak topics', 'insufficient_data', 409);
      }
    }
    // More per topic than the set needs: a subject may have one topic or none, and some are left out (due reviews).
    const pool = await rpc('learning_pool', { p_user_id: userId, p_filter: { examSystem, subjects, topics, difficulties, perTopic: topics.length ? 100 : Math.max(20, 2 * n), ...(diagnostic ? { limit: 2000 } : {}) } });
    const ids = diagnostic ? pickDiagnostic({ pool, topics: diagnostic.topics, count: n, settings: diagnostic.settings, today: tashkentDay() }) : pickPractice({ pool, count: n, today: tashkentDay() });
    const out = await start(userId, 'topic', ids, {
      examSystem, subject: b.subject || topics[0]?.subject || null, topics, difficulties, requested: count, source: typeof b.source === 'string' && b.source ? b.source.slice(0, 30) : 'practice', ...planTask(b) });
    return out.sessionId ? { ...out, requested: count, limitedBy: out.count < n ? 'bank' : n < count ? 'allowance' : null, usage } : out;
  });

  post('review/start', async (req) => {
    const b = req.body || {}; const userId = req.user.id;
    for (const v of [b.subject, b.topic]) if (v !== undefined && v !== null && (typeof v !== 'string' || v.length > 200)) return bad('Invalid filter');
    const want = Number.isInteger(b.count) ? Math.min(Math.max(b.count, 1), MAX_PRACTICE_COUNT) : REVIEW_SET_SIZE;
    const usage = await usageOf(userId);
    if (usage.review.remaining === 0) return { status: 403, body: { error: 'Daily review limit reached', code: 'review_limit', usage } };
    const due = await reviewsOf(userId, { status: 'due', availableOnly: true, subject: b.subject || undefined, topic: b.topic || undefined, limit: Math.min(want, usage.review.remaining ?? want) });
    if (due.items.length === 0) return { status: 404, body: { error: 'Nothing is due', code: 'nothing_due' } };
    return start(userId, 'review', due.items.map((i) => i.questionId), { subject: b.subject || null, topic: b.topic || null, ...planTask(b) });
  });

  post('retry/start', async (req) => {
    const { questionIds, sessionId } = req.body || {}; const userId = req.user.id;
    let ids = questionIds;
    if (sessionId !== undefined) {
      if (!isUuid(sessionId)) return bad('Invalid session');
      const rows = await read('mistakes', supabaseAdmin.from('attempts').select('question_id').eq('user_id', userId).eq('session_id', sessionId).eq('is_correct', false).not('user_answer', 'is', null));
      ids = [...new Set((rows || []).map((r) => r.question_id))];
    } else if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every(isUuid)) return bad('questionIds must be 1 to 200 ids');
    return start(userId, 'retry', ids.slice(0, MAX_PRACTICE_COUNT), { ...(sessionId ? { fromSession: sessionId } : {}), requested: ids.length });
  });

  // ---------- a session ----------

  function summarize(s) {
    const answered = s.questions.filter((q) => q.answered);
    const correct = answered.filter((q) => q.result.isCorrect);
    return {
      total: s.questions.length, answered: answered.length, correct: correct.length, incorrect: answered.length - correct.length,
      accuracy: answered.length ? correct.length / answered.length : null,
      seconds: Math.round(answered.reduce((n, q) => n + (Number(q.timeMs) || 0), 0) / 1000),
      recovered: correct.filter((q) => q.result.hadMistake).length,
    };
  }

  get('session/:id', async (req, premium, res) => {
    if (rejectIfNotUuid(res, req.params.id, 'session')) return undefined;
    const [session, usage] = await Promise.all([rpc('learning_session', { p_user_id: req.user.id, p_session_id: req.params.id }), usageOf(req.user.id)]);
    if (!session) return bad('Session not found', 'not_found', 404);
    return { ...session, summary: summarize(session), usage, premium };
  });

  post('session/:id/answer', async (req, premium, res) => {
    if (rejectIfNotUuid(res, req.params.id, 'session')) return undefined;
    const { questionId, answer, timeMs } = req.body || {};
    if (rejectIfNotUuid(res, questionId, 'questionId')) return undefined;
    const text = typeof answer === 'number' && Number.isInteger(answer) && answer >= 0 ? String(answer)
      : typeof answer === 'string' ? answer.trim() : Array.isArray(answer) ? JSON.stringify(answer) : '';
    if (text === '' || text.length > 2000) return bad('An answer (max 2000 characters) is required', 'invalid_answer');
    return rpc('learning_submit_answer', { p_user_id: req.user.id, p_session_id: req.params.id, p_question_id: questionId, p_answer: text,
      p_time_ms: Number.isFinite(timeMs) ? Math.round(Math.min(Math.max(timeMs, 0), 3_600_000)) : null });
  }, saveLimiter);

  post('session/:id/finish', async (req, premium, res) => {
    if (rejectIfNotUuid(res, req.params.id, 'session')) return undefined;
    return { status: 200, body: { status: await rpc('learning_finish_session', { p_user_id: req.user.id, p_session_id: req.params.id }) } };
  });

  return ctx;
}
