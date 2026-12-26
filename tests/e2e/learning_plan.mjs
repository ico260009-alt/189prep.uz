// The study plan in a real browser against the real API and database: today's tasks, starting and
// finishing them, the calendar, changed goals, missed days, mocks, rest and exam days, free and
// expired accounts. Days pass by moving the stored plan back with SQL.
//
//   POSTGREST_BIN=/path/to/postgrest node tests/e2e/learning_plan.mjs [OUT_DIR]
//
// Starts its own stack (learning_stack.mjs). WEB_PORT and CONTROL_PORT of a stack that already
// runs, with REUSE=1, use that one. OUT_DIR gets a screenshot of every screen.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TESTS, uuid } from '../support/learningSeed.mjs';
import { addDays, isoWeekday, tashkentDay } from '../../shared/learning.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const WEB_PORT = process.env.WEB_PORT || '5184'; const CONTROL_PORT = process.env.CONTROL_PORT || '5284';
const BASE = `http://localhost:${WEB_PORT}`; const OUT = process.argv[2];
if (OUT) fs.mkdirSync(OUT, { recursive: true });
let stack;
if (!process.env.REUSE) {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'learning_stack.mjs');
  stack = spawn(process.execPath, [file], { env: { ...process.env, WEB_PORT, CONTROL_PORT }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { stack.stdout.on('data', (d) => { if (String(d).includes('READY')) resolve(); }); stack.on('exit', () => reject(new Error('The stack did not start'))); });
}

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
async function sql(text) {
  const res = await fetch(`http://127.0.0.1:${CONTROL_PORT}/sql`, { method: 'POST', body: text });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
const id = (key) => uuid(`user:${key}`);
const today = tashkentDay();
const EVERY_DAY = '{1,2,3,4,5,6,7}';
const goal = (key, { minutes = 45, days = EVERY_DAY, exam = 75, kind = 'exact' } = {}) => sql(`UPDATE learning_goals SET minutes_per_day = ${minutes}, study_days = '${days}', exam_date_kind = '${kind}' WHERE user_id = '${id(key)}';
UPDATE profiles SET exam_date = ${exam === null ? 'NULL' : `learning_today() + ${exam}`} WHERE id = '${id(key)}';`);
const pro = (key, on) => sql(`UPDATE profiles SET subscription_tier = 'pro', subscription_until = now() + interval '${on ? 60 : -3} days' WHERE id = '${id(key)}';`);
const forget = (key) => sql(`UPDATE test_sessions SET completed_at = now() - interval '60 days' WHERE id = '${uuid('plan-mock')}'; DELETE FROM study_plan_tasks WHERE user_id = '${id(key)}'; DELETE FROM study_plans WHERE user_id = '${id(key)}'; DELETE FROM daily_sets WHERE user_id = '${id(key)}';`);
// n days pass without the student.
const pass = (key, n) => sql(`UPDATE study_plan_tasks SET day = day - ${n} WHERE user_id = '${id(key)}'; DELETE FROM daily_sets WHERE user_id = '${id(key)}';
UPDATE study_plans SET inputs = inputs || jsonb_build_object('on', (inputs->>'on')::date - ${n}, 'until', (inputs->>'until')::date - ${n}) WHERE user_id = '${id(key)}';`);

const browser = await chromium.launch();
const pageErrors = [];
async function signIn(key, { width = 375, height = 780, lang = 'uz' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  await ctx.addInitScript((l) => { localStorage.setItem('app_lang', JSON.stringify(l)); }, lang);
  const page = await ctx.newPage(); page.setDefaultTimeout(15_000); page.who = `${key} ${lang} ${width}`;
  page.on('pageerror', (e) => pageErrors.push(`${page.who}: ${e}`));
  await page.goto(`${BASE}/login`);
  await page.fill('input[type=email]', `${key}@test.local`); await page.fill('input[type=password]', 'Test-12345'); await page.keyboard.press('Enter');
  await page.waitForURL((u) => !u.pathname.includes('login'));
  return page;
}
const open = async (page) => { await page.goto(`${BASE}/plan`); await page.waitForSelector('.plan-page h2, .plan-page .state__title'); };
async function look(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`${name} (${page.who}): no sideways scroll`, wide <= 0, `${wide}px`);
  if (OUT) await page.screenshot({ path: path.join(OUT, `${name}-${page.who.replaceAll(' ', '-')}.png`), fullPage: true });
}
const api = (page, method, url, body) => page.evaluate(async ([m, u, b]) => {
  const key = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
  const token = JSON.parse(localStorage.getItem(key)).access_token;
  const res = await fetch(`/api/learning/${u}`, { method: m, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: res.status, ...(await res.json()) };
}, [method, url, body]);
const body = (page) => page.locator('.plan-page').innerText();
const todayRow = (page, title) => page.locator('section[aria-labelledby="plan-today"] .plan-task').filter({ hasText: title });
async function answerAll(page) {
  const sid = page.url().split('/').pop();
  const s = await api(page, 'GET', `session/${sid}`);
  for (const q of s.questions) await api(page, 'POST', `session/${sid}/answer`, { questionId: q.id, answer: q.questionType === 'multi_select' ? '[1]' : q.questionType === 'multipart_ab' ? '{"a":"1","b":"1"}' : '1', timeMs: 1000 });
}
// No day asks for more than the limit, except a mock day that says so.
const fits = (plan, limit) => plan.days.filter((d) => d.day >= today).every((d) => d.minutes <= limit || d.tasks.some((t) => t.kind === 'mock' && t.payload.long));

try {
  // ---- a Pro student's day ----
  await forget('premium'); await pro('premium', true); await goal('premium');
  const p = await signIn('premium');
  await open(p); await look(p, 'plan');
  let plan = await api(p, 'GET', 'plan');
  check('the plan is ready and starts today', plan.status === 'ready' && plan.today.length >= 2 && plan.today[0].kind === 'daily', plan.today);
  check('no day over the limit', fits(plan, 45));
  check('today comes first on the page', (await p.locator('.plan-page h2').first().innerText()).startsWith('Bugun'));
  const topicTask = plan.today.find((t) => ['topic', 'mixed'].includes(t.kind));
  const versions = [plan.version]; for (let i = 0; i < 3; i++) versions.push((await api(p, 'GET', i % 2 ? 'summary' : 'plan')).version ?? plan.version);
  check('refreshing changes nothing', new Set(versions).size === 1 && JSON.stringify((await api(p, 'GET', 'plan')).days) === JSON.stringify(plan.days), versions);
  const summary = await api(p, 'GET', 'summary');
  check('the dashboard gets today only', summary.plan.status === 'ready' && summary.plan.total === plan.today.length && !summary.plan.days, summary.plan);
  const both = await Promise.all([api(p, 'POST', 'plan/rebuild', {}), api(p, 'POST', 'plan/rebuild', {})]);
  const doubles = await sql(`SELECT day, kind, coalesce(topic, ''), count(*) FROM study_plan_tasks WHERE user_id = '${id('premium')}' GROUP BY 1, 2, 3 HAVING count(*) > 1;`);
  check('two requests at once make one plan', both.every((x) => x.status === 'ready') && doubles.length === 0, doubles);

  await open(p);
  if (topicTask) {
    const name = topicTask.label || 'Aralash mashq';
    await todayRow(p, name).getByRole('button', { name: /^Boshlash/ }).click(); await p.waitForURL(/practice\/session/);
    await p.waitForSelector('#question-title');
    await open(p);
    check('a set that was opened but not answered is offered again', await todayRow(p, name).getByRole('button', { name: /^Davom ettirish/ }).isVisible());
    await todayRow(p, name).getByRole('button', { name: /^Davom ettirish/ }).click(); await p.waitForURL(/practice\/session/);
    await answerAll(p); await open(p);
    check('finishing the set ticks the task off', await todayRow(p, name).getAttribute('data-status') === 'completed');
  }
  await todayRow(p, 'Bugungi 10').getByRole('button', { name: /^Boshlash/ }).click(); await p.waitForURL(/practice\/session/);
  await answerAll(p); await open(p);
  check('the daily set ticks its task off', await todayRow(p, 'Bugungi 10').getAttribute('data-status') === 'completed');
  const skip = p.locator('section[aria-labelledby="plan-today"]').getByRole('button', { name: /^O‘tkazib yuborish/ });
  if (await skip.count()) {
    await skip.first().click(); await p.waitForSelector('.plan-task[data-status="skipped"]');
    check('a task can be skipped', true);
    await p.getByRole('button', { name: /^Qaytarish/ }).first().click(); await p.waitForSelector('.plan-task[data-status="skipped"]', { state: 'detached' });
    check('and brought back', true);
  }
  await look(p, 'plan-in-progress');
  plan = await api(p, 'GET', 'plan');
  const dailyId = plan.today.find((t) => t.kind === 'daily').id; const later = plan.days.find((d) => d.day > today && d.tasks.some((t) => t.kind === 'daily')).tasks.find((t) => t.kind === 'daily');
  check('a task that checks itself cannot be ticked off by hand', (await api(p, 'POST', 'plan/task', { taskId: later.id, status: 'completed' })).code === 'not_manual');
  check('a finished task stays finished', (await api(p, 'POST', 'plan/task', { taskId: dailyId, status: 'pending' })).code === 'task_closed');

  // ---- the calendar from the keyboard ----
  const day = () => p.locator('.plan-day[aria-pressed="true"]');
  await day().focus(); const was = await day().getAttribute('aria-label');
  await p.keyboard.press('ArrowRight'); await p.waitForFunction((l) => document.querySelector('.plan-day[aria-pressed="true"]').getAttribute('aria-label') !== l, was);
  check('arrow keys move through the days', await day().evaluate((el) => el === document.activeElement));
  check('one day of the week is in the tab order', await p.locator('.plan-day[tabindex="0"]').count() === 1);
  const size = await p.locator('.plan-day').first().boundingBox();
  check('days are large enough to tap', size.width >= 44 && size.height >= 44, size);

  // ---- focus topics ----
  const topics = (await api(p, 'GET', 'options')).topics.filter((t) => t.examSystem === 'dtm' && t.topic && t.subject === 'fizika');
  const added = await api(p, 'POST', 'plan/focus', { subject: 'fizika', topic: topics[0].topic });
  check('a topic can be added', added.focus.length === 1 && added.reason.code === 'focus_added' && fits(added, 45), added.reason);
  check('today is left alone', JSON.stringify(added.today.map((t) => t.id)) === JSON.stringify(plan.today.map((t) => t.id)));
  check('it is in the days ahead', added.days.some((d) => d.day > today && d.tasks.some((t) => t.topic === topics[0].topic)));
  check('an unknown topic is refused', (await api(p, 'POST', 'plan/focus', { subject: 'fizika', topic: 'yoq' })).code === 'no_questions');
  await open(p); await look(p, 'plan-focus');
  await p.getByRole('button', { name: /^Rejadan olib tashlash/ }).click(); await p.waitForSelector('[aria-label^="Rejadan olib tashlash"]', { state: 'detached' });
  check('and removed again', (await api(p, 'GET', 'plan')).focus.length === 0);

  // ---- a changed goal, missed days ----
  await goal('premium', { minutes: 15 }); await open(p);
  plan = await api(p, 'GET', 'plan');
  check('less time a day: a smaller plan', plan.reason.code === 'time_changed' && plan.days.filter((d) => d.day > today).every((d) => d.minutes <= 15 || d.kind === 'mock'), plan.reason);
  check('the page says what changed', (await body(p)).includes('Kunlik vaqt yoki o‘quv kunlari o‘zgardi'));
  await goal('premium', { minutes: 45 }); await api(p, 'GET', 'plan');
  await pass('premium', 1); await open(p);
  plan = await api(p, 'GET', 'plan');
  const missedText = (await body(p)).includes('keyingi kunlarga taqsimlandi');
  check('a missed day is spread out, nothing doubles', plan.reason.code === 'missed_day' && missedText && fits(plan, 45) && plan.today.filter((t) => t.kind === 'daily').length === 1, plan.reason);
  check('what was done before is listed', await p.locator('section[aria-labelledby="plan-done"] li').count() >= 1);
  await look(p, 'plan-missed');
  await pass('premium', 6); plan = await api(p, 'GET', 'plan');
  check('after a week away it starts from today', plan.reason.code === 'returned' && fits(plan, 45) && plan.days.at(-1).day > addDays(today, 6), plan.reason);

  // ---- a mock ----
  await sql(`UPDATE study_plan_tasks SET day = learning_today(), position = 0 WHERE id = (SELECT id FROM study_plan_tasks WHERE user_id = '${id('premium')}' AND kind = 'mock' AND status = 'pending' ORDER BY day LIMIT 1);
INSERT INTO study_plan_tasks (user_id, day, kind, minutes, question_count, payload) SELECT '${id('premium')}', learning_today(), 'mock', 180, 90, '{"testId": "${TESTS.dtm3.id}", "title": "${TESTS.dtm3.title}", "long": true}'
WHERE NOT EXISTS (SELECT 1 FROM study_plan_tasks WHERE user_id = '${id('premium')}' AND kind = 'mock' AND status = 'pending' AND day = learning_today());`);
  await open(p); check('a long mock day says how long it is', (await body(p)).includes('3 soat') && (await body(p)).includes('Uzunroq kun'));
  await look(p, 'plan-mock-day');
  await sql(`INSERT INTO test_sessions (id, user_id, test_id, session_type, status, started_at, completed_at, expires_at, score, max_score, question_total, answered_count, correct_count)
VALUES ('${uuid('plan-mock')}', '${id('premium')}', '${TESTS.dtm3.id}', 'exam', 'completed', now() - interval '3 hours', now(), now(), 120, 189, 90, 90, 55) ON CONFLICT (id) DO UPDATE SET completed_at = now();`);
  plan = await api(p, 'GET', 'plan');
  const analysis = plan.days.flatMap((d) => d.tasks).find((t) => t.kind === 'analysis' && t.status === 'pending');
  check('a finished mock ticks its task off and brings its analysis', plan.today.find((t) => t.kind === 'mock')?.status === 'completed' && plan.reason.code === 'mock_completed' && analysis?.day === addDays(today, 1), { reason: plan.reason, analysis });
  await pass('premium', 1); await sql(`UPDATE test_sessions SET completed_at = completed_at - interval '1 day' WHERE id = '${uuid('plan-mock')}';`); await open(p);
  const row = todayRow(p, 'Mock test tahlili');
  await row.getByRole('button', { name: /^Natijani ochish/ }).click(); await p.waitForURL(`**/results/${uuid('plan-mock')}`);
  await open(p); await look(p, 'plan-analysis');
  await todayRow(p, 'Mock test tahlili').getByRole('button', { name: 'Tahlil qilindi' }).click(); await p.waitForFunction(() => [...document.querySelectorAll('.plan-task')].some((r) => r.innerText.includes('tahlili') && r.dataset.status === 'completed'));
  check('the analysis is ticked off by the student', true);

  // ---- a rest day, exam day, the day after ----
  await forget('premium'); await goal('premium', { days: `{${isoWeekday(today) % 7 + 1}}` }); await open(p);
  check('a rest day has no tasks', (await body(p)).includes('Bugun dam olish kuni') && (await api(p, 'GET', 'plan')).today.length === 0);
  await look(p, 'plan-rest-day');
  await goal('premium', { exam: 8 }); plan = await api(p, 'GET', 'plan');
  check('close to the exam: ends the day before, one mock at most', plan.days.filter((d) => d.tasks.length).at(-1).day === addDays(today, 7) && plan.days.flatMap((d) => d.tasks).filter((t) => t.kind === 'mock' && t.status === 'pending').length <= 1, plan.reason);
  await goal('premium', { exam: 0 }); await open(p);
  check('no work on the exam day', (await api(p, 'GET', 'plan')).today.length === 0 && (await body(p)).includes('Omad!')); await look(p, 'plan-exam-day');
  await goal('premium', { exam: -1 }); await open(p);
  check('after the exam: an invitation, no tasks', (await body(p)).includes('yangi sanani kiriting') && (await api(p, 'GET', 'plan')).today.length === 0); await look(p, 'plan-exam-passed');

  // ---- the subscription ends and comes back ----
  await forget('premium'); await goal('premium'); await api(p, 'GET', 'plan');
  const count = async () => (await sql(`SELECT count(*), max(version) FROM study_plan_tasks t JOIN study_plans USING (user_id) WHERE user_id = '${id('premium')}';`)).join();
  const before = await count(); await pro('premium', false); await open(p);
  const locked = await api(p, 'GET', 'plan'); await api(p, 'GET', 'summary');
  check('after it ends: one task and no plan in the response', locked.status === 'locked' && locked.today.length === 1 && !locked.days && !locked.focus && locked.kept === true, Object.keys(locked));
  check('the stored plan is untouched', before === await count()); await look(p, 'plan-expired');
  for (const [action, b] of [['rebuild', {}], ['focus', { subject: 'fizika', topic: topics[0].topic }], ['task', { taskId: uuid('x'), status: 'skipped' }]]) {
    const r = await api(p, 'POST', `plan/${action}`, b); check(`plan/${action} needs Pro`, r.code === 'subscription_required', r);
  }
  await pro('premium', true); await pass('premium', 2); plan = await api(p, 'GET', 'plan');
  check('Pro again: the plan goes on', plan.status === 'ready' && fits(plan, 45) && plan.days.some((d) => d.day < today && d.tasks.length));
  const strange = await api(p, 'POST', 'plan/task', { taskId: uuid('x'), status: 'skipped' });
  check('an unknown task is not found', strange.code === 'not_found', strange);

  // ---- other students ----
  const tomorrow = await signIn('tomorrow'); await open(tomorrow);
  plan = await api(tomorrow, 'GET', 'plan');
  check('exam tomorrow: little and light', (plan.today.length === 0 || plan.today.reduce((n, t) => n + t.minutes, 0) <= 20) && (await body(tomorrow)).includes('ertaga'), plan.today); await look(tomorrow, 'plan');
  const nodate = await signIn('nodate', { width: 320 }); await open(nodate);
  check('no date: a plan and an invitation', (await body(nodate)).includes('Sanani kiritish') && (await api(nodate, 'GET', 'plan')).status === 'ready'); await look(nodate, 'plan');
  const returning = await signIn('returning'); await open(returning);
  check('free without a goal: today’s task and the goal', await returning.locator('.plan-task').count() === 1 && (await body(returning)).includes('Maqsadni belgilash')); await look(returning, 'plan');
  await returning.getByRole('button', { name: 'Pro bilan tanishish' }).click(); await returning.waitForURL('**/pricing'); await returning.goBack(); await returning.waitForSelector('.plan-task');
  await returning.getByRole('button', { name: /^Boshlash/ }).click(); await returning.waitForURL(/practice\/session/);
  check('the free task can be started', true);
  await pro('new', true); const fresh = await signIn('new'); await open(fresh);
  check('Pro without a goal: asked to set it', (await body(fresh)).includes('Reja uchun maqsad kerak')); await look(fresh, 'plan');
  await sql(`UPDATE profiles SET subscription_tier = NULL, subscription_until = NULL WHERE id = '${id('new')}';`).catch(() => pro('new', false));
  for (const [key, width, lang] of [['substantial', 1280, 'uz'], ['substantial', 1280, 'ru'], ['substantial', 375, 'ru'], ['nodate', 320, 'ru'], ['nodate', 1280, 'ru'], ['tomorrow', 1280, 'uz'], ['expired', 1280, 'ru'], ['expired', 375, 'uz'], ['expired', 320, 'ru'], ['returning', 1280, 'uz']]) {
    const page = await signIn(key, { width, height: width > 600 ? 900 : 780, lang }); await open(page); await look(page, 'plan');
    if (lang === 'ru') check(`${page.who}: no Uzbek left`, !/[‘ʻ]|\b(kun|daqiqa|bajarildi|savol)\b/.test(await body(page)), (await body(page)).match(/.{0,30}([‘ʻ]|\b(kun|daqiqa|bajarildi|savol)\b).{0,30}/)?.[0]);
    await page.context().close();
  }
  check('no errors in the pages', pageErrors.length === 0, pageErrors);
} catch (err) { check('the script ran to the end', false, String(err?.stack || err)); }
await browser.close();
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed} of ${results.length} checks passed`);
if (stack) { stack.removeAllListeners('exit'); stack.kill('SIGTERM'); await new Promise((r) => { stack.on('exit', r); setTimeout(r, 5000); }); }
process.exit(failed ? 1 : 0);
