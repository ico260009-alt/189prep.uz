// The study plan ("Shaxsiy reja"): GET /api/learning/plan, POST plan/focus, plan/task,
// plan/rebuild and the plan's part of the dashboard summary. What goes into a plan is decided in
// planner.js; this file reads the student's data, stores the result and shows it.
//
// The plan is read far more often than it changes: it is made again only when replanReason()
// finds that something it was made from is different. A free account gets one task for today,
// worked out on the spot; the stored plan of an ended subscription is neither changed nor shown.
import { isUuid } from '../validate.js';
import {
  DAILY_MINUTES, MAX_FOCUS, WINDOW_DAYS, buildPlan, examState, goalDays, goalMinutes, goalReady, lightDay, planInputs, replanReason, topicCandidates, topicKey,
} from './planner.js';
import { addDays, isoWeekday, tashkentDay } from '../../shared/learning.js';

const RETAKE_AFTER_DAYS = 21;
const MOCKS_AHEAD = 4; // a window never holds more
const TASK_COLUMNS = 'id, day, position, kind, subject, topic, minutes, question_count, payload, status, session_id';

const rowOf = (t) => ({ id: t.id, day: t.day, position: t.position, kind: t.kind, subject: t.subject, topic: t.topic, minutes: t.minutes, questionCount: t.question_count, payload: t.payload || {}, status: t.status, sessionId: t.session_id });

export function registerPlanApi(ctx) {
  const { supabaseAdmin, read, rpc, bad } = ctx;
  const proOnly = () => bad('This feature needs Pro', 'subscription_required', 403);

  // ---------- reading ----------

  async function stored(userId, today) {
    const [plan, tasks] = await Promise.all([
      read('study plan', supabaseAdmin.from('study_plans').select('version, inputs, focus, last_reason').eq('user_id', userId).maybeSingle()),
      read('study plan tasks', supabaseAdmin.from('study_plan_tasks').select(TASK_COLUMNS).eq('user_id', userId).gte('day', addDays(today, -WINDOW_DAYS))
        .order('day').order('position').order('id').limit(500)),
    ]);
    return { version: plan?.version ?? 0, inputs: plan?.version ? plan.inputs : null, focus: plan?.focus || [], reason: plan?.last_reason || null, tasks: (tasks || []).map(rowOf) };
  }

  // Finished full papers of the student's exam, newest first.
  async function finishedMocks(userId, examSystem) {
    const rows = await read('finished exams', supabaseAdmin.from('test_sessions').select('id, test_id, completed_at, mock_tests(title, exam_system, duration_minutes)')
      .eq('user_id', userId).eq('status', 'completed').eq('session_type', 'exam').order('completed_at', { ascending: false }).limit(200));
    return (rows || []).filter((s) => s.mock_tests?.exam_system === examSystem && s.completed_at).map((s) => (
      { sessionId: s.id, testId: s.test_id, day: tashkentDay(new Date(s.completed_at)), at: s.completed_at, title: s.mock_tests.title, minutes: s.mock_tests.duration_minutes }));
  }

  // A mock task is done when any full paper of the exam was finished on that day or later; one
  // begun before midnight counts for the day it was planned on. Each paper ticks off one task.
  async function tickMocks(userId, tasks, done) {
    const linked = new Set(tasks.filter((t) => t.kind === 'mock').map((t) => t.sessionId));
    for (const s of done.filter((x) => !linked.has(x.sessionId)).reverse()) {
      const open = tasks.filter((t) => t.kind === 'mock' && ((t.status === 'pending' && t.day <= s.day) || (t.status === 'missed' && t.day === addDays(s.day, -1))));
      const task = open.findLast((t) => t.status === 'pending') || open.at(-1);
      if (!task) continue;
      await read('plan task', supabaseAdmin.from('study_plan_tasks').update({ status: 'completed', completed_at: s.at, session_id: s.sessionId })
        .eq('id', task.id).eq('user_id', userId).in('status', ['pending', 'missed']));
      task.status = 'completed'; task.sessionId = s.sessionId;
    }
  }

  // Papers in the order to take them: new ones first, then those taken long enough ago.
  function mocksAhead(l, done, today) {
    const out = [];
    const take = (catalog, taken, extra) => {
      while (out.length < MOCKS_AHEAD) {
        const m = ctx.recommendMock(catalog, l.scope, [...taken, ...out.map((x) => ({ test_id: x.id }))], true);
        if (!m) return;
        out.push({ id: m.id, title: m.title, minutes: Math.min(Math.max(Number(m.minutes) || 180, 1), 600), questions: Math.min(Number(m.questions) || 0, 200) || null, ...extra });
      }
    };
    take(l.catalog, done.map((d) => ({ test_id: d.testId })), {});
    const latest = new Map([...done].reverse().map((d) => [d.testId, d.day])); // oldest first, the last time each was taken
    const again = [...latest].filter(([, day]) => day <= addDays(today, -RETAKE_AFTER_DAYS)).sort((a, b) => (a[1] < b[1] ? -1 : 1))
      .map(([id]) => l.catalog.mocks.find((m) => m.id === id)).filter(Boolean);
    take({ mocks: again }, [], { retake: true });
    return out;
  }

  async function reviewsAhead(userId, today) {
    const rows = await read('reviews ahead', supabaseAdmin.from('review_items').select('due_on').eq('user_id', userId).eq('status', 'active')
      .gt('due_on', today).lt('due_on', addDays(today, WINDOW_DAYS)).limit(1000));
    const byDay = {};
    for (const r of rows || []) byDay[r.due_on] = (byDay[r.due_on] || 0) + 1;
    return byDay;
  }

  const candidatesOf = (l, gains = null) => topicCandidates({ catalog: l.catalog, scope: l.scope, classified: l.topics, goal: l.goal, gains });

  // Points each topic can still bring, from the points map. Without it the plan has its own estimate.
  async function gainsOf(userId, l) {
    if (!ctx.pointsMap) return null;
    try {
      const map = await ctx.pointsMap(l, await ctx.completedMocks(userId));
      return map ? new Map(map.opportunities.filter((o) => o.topic).map((o) => [topicKey(o), o.gain])) : null;
    } catch (err) { console.error('plan: points map unavailable:', err?.message || err); return null; }
  }

  // ---------- making and adjusting ----------

  // The stored plan, adjusted first when it no longer holds. force: { reason, from, focus? } of
  // something the student did. due, daily: known already when the summary asks.
  async function currentPlan({ userId, learner: l, due, daily, force = null }) {
    if (!goalReady(l.goal)) return null;
    const today = tashkentDay();
    const topics = candidatesOf(l);
    const keys = new Set(topics.map(topicKey));
    const mockIds = new Set(l.catalog.mocks.map((m) => m.id));
    const playable = (t) => (t.kind === 'mock' ? mockIds.has(t.payload.testId) : t.kind === 'topic' || t.kind === 'mixed' ? (t.subject ? keys.has(topicKey(t)) : topics.length > 0) : true);
    const done = await finishedMocks(userId, l.goal.examSystem);
    const lastMock = done[0] || null;

    let plan = await stored(userId, today);
    // A second round only when another request changed the plan in between.
    for (let round = 0; round < 3; round++) {
      await tickMocks(userId, plan.tasks, done);
      due ??= (await ctx.reviewsOf(userId)).counts.due;
      const why = force || replanReason({ prev: plan.inputs, goal: l.goal, today, tasks: plan.tasks, lastMock, classified: l.topics, playable, due });
      if (!why) break;
      daily ??= await ctx.dailyState(userId, l.settings);
      const focus = why.focus ? why.focus(plan.focus) : plan.focus;
      const built = buildPlan({
        today, from: why.from, goal: l.goal, topics: candidatesOf(l, await gainsOf(userId, l)), focus, mocks: mocksAhead(l, done, today), lastMock, existing: plan.tasks,
        reviews: { due, byDay: await reviewsAhead(userId, today) },
        daily: { available: topics.length > 0 || due > 0, done: daily.status === 'completed',
          questions: l.settings.daily_reviews + l.settings.daily_weak + l.settings.daily_mixed, reviews: l.settings.daily_reviews },
      });
      const version = await rpc('learning_save_plan', {
        p_user_id: userId, p_expected_version: plan.version, p_from: why.from, p_tasks: built.tasks, p_focus: focus, p_reason: why.reason,
        p_inputs: planInputs({ goal: l.goal, today, until: built.until, lighter: built.lighter, lastMock, classified: l.topics }),
      });
      if (version !== null) force = null;
      plan = await stored(userId, today);
      if (version !== null) break;
    }
    return { ...plan, topics, today };
  }

  const labelsOf = (l) => new Map(l.catalog.topics.filter((t) => t.topic).map((t) => [topicKey(t), t.label]));
  // A task as the browser gets it. A day that has passed cannot be "still to do".
  const publicTask = (labels, today) => ({ sessionId, ...t }) => ({ ...t, label: labels.get(topicKey(t)) || null, status: t.status === 'pending' && t.day < today ? 'missed' : t.status, sessionId });
  const progress = (tasks) => { const counted = tasks.filter((t) => t.status !== 'skipped'); return { done: counted.filter((t) => t.status === 'completed').length, total: counted.length }; };
  const goalView = (goal) => ({ examSystem: goal.examSystem, subjects: goal.subjects, targetScore: goal.targetScore, examDate: goal.examDate, examDateKind: goal.examDateKind, examPeriod: goal.examPeriod, minutesPerDay: goal.minutesPerDay, studyDays: goal.studyDays });

  async function view(userId, l, plan) {
    const { today } = plan;
    // A set begun for a task and not finished is continued, not started again.
    const open = new Map((await ctx.sessionRows(userId, 'in_progress', 20, 0)).filter((s) => s.config.planTaskId).reverse()
      .map((s) => [s.config.planTaskId, { id: s.id, answered: s.answered, total: s.total }]));
    const exam = examState(l.goal, today);
    const labels = labelsOf(l);
    const tasks = plan.tasks.map(publicTask(labels, today)).map((t) => (t.status === 'pending' && open.has(t.id) ? { ...t, open: open.get(t.id) } : t));
    const weekdays = goalDays(l.goal);
    const monday = addDays(today, 1 - isoWeekday(today));
    const end = [addDays(monday, 6), plan.inputs?.until, tasks.at(-1)?.day].filter(Boolean).sort().at(-1);
    const days = [];
    for (let d = addDays(monday, -7); d <= end; d = addDays(d, 1)) {
      const list = tasks.filter((t) => t.day === d);
      const kind = exam.exact && d === exam.date ? 'exam' : list.some((t) => t.kind === 'mock') ? 'mock'
        : list.length ? (lightDay(l.goal, exam, d) ? 'light' : 'study') : weekdays.includes(isoWeekday(d)) ? 'empty' : 'rest';
      days.push({ day: d, kind, minutes: list.reduce((n, t) => n + (t.status === 'skipped' ? 0 : t.minutes), 0), tasks: list });
    }
    const category = new Map(plan.topics.map((t) => [topicKey(t), t.category]));
    return {
      status: 'ready', version: plan.version, day: today, goal: goalView(l.goal), exam, minutes: goalMinutes(l.goal), studyDays: weekdays, assumed: { minutes: !l.goal.minutesPerDay, days: !l.goal.studyDays?.length },
      today: tasks.filter((t) => t.day === today), days,
      week: { from: monday, to: addDays(monday, 6), ...progress(tasks.filter((t) => t.day >= monday && t.day <= addDays(monday, 6))) },
      reason: plan.reason ? { code: plan.reason, on: plan.inputs?.on || null, lighter: !!plan.inputs?.lighter } : null,
      focus: plan.focus.map((f) => ({ ...f, label: labels.get(topicKey(f)) || null, category: category.get(topicKey(f)) ?? null })), focusLimit: MAX_FOCUS,
      noQuestions: plan.topics.length === 0,
    };
  }

  // The single task a free account sees, in the order of nextAction(): today's set, reviews, the
  // weakest topic it has not finished a set on today. weak: ctx.weakOf().
  function previewTask({ learner: l, daily, usage, due, weak }) {
    const today = tashkentDay();
    if (goalReady(l.goal) && examState(l.goal, today).state === 'today') return [];
    const task = (kind, minutes, questionCount, topic = {}) => [{ id: null, day: today, position: 0, kind, subject: topic.subject ?? null, topic: topic.topic ?? null, label: topic.label ?? null, minutes, questionCount, payload: {}, status: 'pending' }];
    const topics = candidatesOf(l);
    if (daily.status !== 'completed' && (daily.sessionId || topics.length || due > 0)) return task('daily', DAILY_MINUTES, daily.total);
    const reviews = Math.min(due, usage.review.remaining ?? due, 10);
    if (reviews > 0) return task('review', reviews, reviews);
    const next = weak.topics.find((t) => t.available > 0 && !t.doneToday);
    const count = next ? Math.min(10, usage.practice.remaining ?? 10, next.available) : 0;
    return count > 0 ? task('topic', Math.ceil(count * 1.5), count, next) : [];
  }

  // ---------- routes ----------

  ctx.get('plan', async (req, premium) => {
    const userId = req.user.id;
    const l = await ctx.learner(userId, premium);
    if (premium) {
      const plan = await currentPlan({ userId, learner: l });
      return plan ? view(userId, l, plan) : { status: 'none', day: tashkentDay(), goal: goalView(l.goal), today: [] };
    }
    const [daily, usage, reviews, done, kept] = await Promise.all([ctx.dailyState(userId, l.settings), ctx.usageOf(userId), ctx.reviewsOf(userId), ctx.practisedToday(userId),
      read('study plan', supabaseAdmin.from('study_plans').select('version').eq('user_id', userId).gt('version', 0).maybeSingle())]);
    return {
      status: 'locked', day: tashkentDay(), today: previewTask({ learner: l, daily, usage, due: reviews.counts.due, weak: ctx.weakOf(l, { done }) }),
      exam: examState(l.goal, tashkentDay()), goalSet: goalReady(l.goal), examSystem: l.goal.examSystem, kept: !!kept,
    };
  });

  ctx.summaryParts.push(async ({ req, premium, learner, state }) => {
    if (!premium) return { plan: { status: 'locked', today: previewTask({ learner, daily: state.daily, usage: state.usage, due: state.reviews.due, weak: state.weak }) } };
    const plan = await currentPlan({ userId: req.user.id, learner, due: state.reviews.due, daily: state.daily });
    if (!plan) return { plan: { status: 'none', today: [] } };
    const today = plan.tasks.filter((t) => t.day === plan.today).map(publicTask(labelsOf(learner), plan.today));
    return { plan: { status: 'ready', today, minutes: today.reduce((n, t) => n + (t.status === 'skipped' ? 0 : t.minutes), 0), ...progress(today) } };
  });

  // Body: { subject, topic, remove? }
  ctx.post('plan/focus', async (req, premium) => {
    if (!premium) return proOnly();
    const { subject, topic, remove } = req.body || {};
    if (![subject, topic].every((v) => typeof v === 'string' && v && v.length <= 200)) return bad('subject and topic are required');
    const l = await ctx.learner(req.user.id, true);
    if (!goalReady(l.goal)) return bad('Set a goal first', 'goal_required', 409);
    const key = topicKey({ subject, topic });
    const today = tashkentDay();
    if (!remove && !candidatesOf(l).some((t) => topicKey(t) === key)) return bad('No questions for this topic', 'no_questions', 404);
    const { focus } = (await currentPlan({ userId: req.user.id, learner: l }));
    const present = focus.some((f) => topicKey(f) === key);
    if (!remove && !present && focus.length >= MAX_FOCUS) return bad(`At most ${MAX_FOCUS} topics`, 'focus_limit', 409);
    const force = present === !!remove ? {
      // Today's list stays as it is; the topic comes in from tomorrow.
      reason: remove ? 'focus_removed' : 'focus_added', from: addDays(today, 1),
      focus: (now) => [...now.filter((f) => topicKey(f) !== key), ...(remove ? [] : [{ subject, topic }])].slice(-MAX_FOCUS),
    } : null;
    return view(req.user.id, l, await currentPlan({ userId: req.user.id, learner: l, force }));
  });

  // Body: { taskId, status }. Everything but reading one's results is ticked off by doing it.
  ctx.post('plan/task', async (req, premium) => {
    if (!premium) return proOnly();
    const { taskId, status } = req.body || {};
    if (!isUuid(taskId)) return bad('Invalid task');
    if (!['completed', 'skipped', 'pending'].includes(status)) return bad('Invalid status');
    const today = tashkentDay();
    const task = await read('plan task', supabaseAdmin.from('study_plan_tasks').select(TASK_COLUMNS).eq('id', taskId).eq('user_id', req.user.id).maybeSingle());
    if (!task) return bad('Task not found', 'not_found', 404);
    if (status === 'completed' && task.kind !== 'analysis') return bad('This task is completed by doing it', 'not_manual', 409);
    if (task.status !== status) {
      const from = status === 'pending' ? (task.kind === 'analysis' ? ['skipped', 'completed'] : ['skipped']) : ['pending'];
      if (!from.includes(task.status) || task.day < today) return bad('This task can no longer be changed', 'task_closed', 409);
      await read('plan task', supabaseAdmin.from('study_plan_tasks').update({ status, completed_at: status === 'completed' ? new Date().toISOString() : null })
        .eq('id', taskId).eq('user_id', req.user.id).in('status', from));
    }
    const l = await ctx.learner(req.user.id, true);
    const plan = await currentPlan({ userId: req.user.id, learner: l });
    return plan ? view(req.user.id, l, plan) : { status: 'none', day: today, goal: goalView(l.goal), today: [] };
  });

  ctx.post('plan/rebuild', async (req, premium) => {
    if (!premium) return proOnly();
    const l = await ctx.learner(req.user.id, true);
    const plan = await currentPlan({ userId: req.user.id, learner: l, force: { reason: 'rebuild', from: tashkentDay() } });
    return plan ? view(req.user.id, l, plan) : bad('Set a goal first', 'goal_required', 409);
  });
}
