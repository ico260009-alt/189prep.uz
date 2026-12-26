// One student from registration to an AI explanation, in the browser, against the real API and
// database (the AI provider is a local stand-in):
//   register, sign in, onboarding and goal, a DTM mock, its results, mistakes, Daily 10, topic
//   practice up to the free limit, what free accounts see of Pro, Pro, analytics, points map,
//   study plan, a finished task, an explanation.
//
//   POSTGREST_BIN=/path/to/postgrest node tests/e2e/learning_journey.mjs [OUT_DIR]
import fs from 'node:fs';
import path from 'node:path';
import { openLearning, sideways } from '../support/browser.mjs';
import { addDays, tashkentDay } from '../../shared/learning.js';

const OUT = process.argv[2]; if (OUT) fs.mkdirSync(OUT, { recursive: true });
const app = await openLearning({ webPort: process.env.WEB_PORT || 5187, controlPort: process.env.CONTROL_PORT || 5287, ai: true });
const { base, check, sql } = app;
const EMAIL = 'yangi.talaba@test.local'; const PASSWORD = 'Talaba-2026';
let n = 0;
const page = await app.newPage({ who: 'journey' });
const look = async (name) => { check(`${name}: no sideways scroll`, await sideways(page) <= 0); if (OUT) await page.screenshot({ path: path.join(OUT, `${String(++n).padStart(2, '0')}-${name}.png`), fullPage: true }); };
const api = (method, url, body) => page.evaluate(async ([m, u, b]) => {
  const key = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
  const res = await fetch(`/api/learning/${u}`, { method: m, headers: { Authorization: `Bearer ${JSON.parse(localStorage.getItem(key)).access_token}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return { status: res.status, ...(await res.json()) };
}, [method, url, body]);
const primary = page.locator('.player__actions .btn--primary');
const correctIndex = async (id) => Number((await sql(`SELECT question_correct_index(q) FROM questions q WHERE id = '${id}';`))[0]);

// Solves the set on the screen by clicking; right(i) decides each answer. Stops at the limit.
async function solveSet(right = () => true) {
  await page.waitForURL(/practice\/session/); await page.waitForSelector('#question-title, #limit-title');
  const session = await api('GET', `session/${page.url().split('/').pop()}`);
  let done = 0;
  for (const q of session.questions.filter((x) => !x.result)) {
    if (await page.locator('#limit-title').count()) break;
    const k = await correctIndex(q.id);
    await page.locator('.player__input').getByRole('radio').nth(right(done) ? k : (k + 1) % 2).click();
    await primary.click();
    await page.waitForSelector('.explanation, #limit-title');
    if (await page.locator('#limit-title').count()) break;
    done += 1;
    if (done < session.questions.filter((x) => !x.result).length) { const was = await page.locator('#question-title').innerText(); await primary.click(); await page.waitForFunction((t) => document.querySelector('#limit-title') || document.querySelector('#question-title')?.innerText !== t, was); }
  }
  return { session, done };
}

try {
  // ---- account and goal ----
  await page.goto(`${base}/register`);
  await page.fill('#reg-name', 'Yangi Talaba'); await page.fill('#reg-email', EMAIL); await page.fill('#reg-password', PASSWORD); await page.fill('#reg-confirm', PASSWORD);
  for (const box of await page.locator('input[type=checkbox]').all()) await box.check();
  await look('register');
  await page.locator('button[type=submit]').click();
  await page.getByRole('button', { name: 'Kirish sahifasiga o‘tish' }).click(); await page.waitForURL(/login/);
  await page.fill('input[type=email]', EMAIL); await page.fill('input[type=password]', PASSWORD); await page.keyboard.press('Enter');
  await page.waitForURL(/onboarding/);
  check('a new account is taken to the goal set-up', true);
  await page.locator('[data-field=examSystem] .pick', { hasText: 'DTM' }).click();
  await page.locator('[data-field=second] .pick', { hasText: 'Fizika' }).click(); await look('goal-1');
  await page.click('button[type=submit]'); await page.waitForURL(/step=2/);
  await page.fill('#goal-target', '150'); await page.locator('.pick', { hasText: 'Sanani bilaman' }).click(); await page.fill('input[type=date]', addDays(tashkentDay(), 100)); await look('goal-2');
  await page.click('button[type=submit]'); await page.waitForURL(/step=3/);
  await page.locator('.picks--short .pick', { hasText: '45' }).click(); await look('goal-3');
  await page.click('button[type=submit]'); await page.getByRole('heading', { name: 'Tayyor. Birinchi 10 savolni yechamizmi?' }).waitFor(); await look('goal-done');
  const [uid] = await sql(`SELECT id FROM profiles WHERE email = '${EMAIL}';`);
  check('the goal is stored', (await sql(`SELECT exam_system || ' ' || minutes_per_day || ' ' || status FROM learning_goals WHERE user_id = '${uid}';`))[0] === 'dtm 45 completed');

  // ---- a mock exam ----
  await page.goto(`${base}/mocks`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.mock-card', { hasText: 'DTM blok test 1' }).getByRole('button', { name: 'Testni boshlash' }).click();
  await page.waitForURL(/\/exam/); await page.waitForSelector('.exam__q');
  if (await page.locator('[role=dialog] .btn--primary').count()) await page.locator('[role=dialog] .btn--primary').first().click();
  const paper = await sql(`SELECT json_build_object('n', order_num, 'k', question_correct_index(q), 'topic', topic) FROM questions q JOIN mock_tests t ON t.id = q.test_id WHERE t.title LIKE 'DTM blok test 1%' ORDER BY order_num;`);
  const key = paper.map((x) => (typeof x === 'string' ? JSON.parse(x) : x));
  // Every third question wrong, all of geometry wrong.
  const right = (x) => x.topic !== 'Geometriya' && x.n % 3 !== 0;
  for (const x of key) {
    await page.locator('.exam__side .qgrid__cell').nth(x.n - 1).click();
    await page.locator('.exam__q [role=radio]').nth(right(x) ? x.k : (x.k + 1) % 4).click();
  }
  await page.waitForFunction(() => document.querySelector('[data-testid=save-status]')?.dataset.status === 'saved', null, { timeout: 20_000 });
  await page.locator('.exam__side .btn-submit-exam').click(); await page.getByTestId('confirm-submit').click();
  await page.waitForSelector('#next-title', { timeout: 30_000 });
  const weight = (i) => (i <= 30 ? 11 : i <= 60 ? 31 : 21);
  const expected = key.filter(right).reduce((s, x) => s + weight(x.n), 0) / 10;
  const [score] = await sql(`SELECT score FROM test_sessions WHERE user_id = '${uid}' AND learning_kind IS NULL AND status = 'completed';`);
  check('the mock is scored as before', Number(score) === expected, { score, expected });
  await page.setViewportSize({ width: 375, height: 780 }); await look('mock-results');
  const wrong = key.filter((x) => !right(x)).length;
  check('every mistake is in the revision plan', Number((await sql(`SELECT count(*) FROM review_items WHERE user_id = '${uid}';`))[0]) === wrong);
  check('the weakest topic of the mock is offered', await page.getByRole('button', { name: /Eng zaif mavzu: Geometriya/ }).count() === 1);

  check('and so is today\'s set', await page.locator('.daily-card').count() === 1);

  // ---- mistakes and Daily 10 ----
  await page.getByRole('button', { name: /^Xatolarni ishlash/ }).click();
  await page.waitForURL(/practice\/session/); await page.waitForSelector('#question-title');
  const retry = page.url();
  await page.goto(`${base}/dashboard`); await page.waitForSelector('.panel');
  check('a set that was only opened is not unfinished work', !(await page.locator('main').innerText()).includes('Boshlangan mashqni tugating'));
  await page.goto(retry); await page.waitForSelector('#question-title');
  await page.locator('.player__input').getByRole('radio').first().click(); await primary.click(); await page.waitForSelector('.explanation');
  await page.goto(`${base}/dashboard`); await page.waitForSelector('.panel');
  check('the unfinished set comes first on the dashboard', (await page.locator('main').innerText()).includes('Boshlangan mashqni tugating')); await look('dashboard-unfinished');
  await page.goto(`${base}/practice`); await page.waitForSelector('.daily-card'); await look('practice');
  await page.locator('.daily-card .btn--primary').click();
  const daily = await solveSet((i) => i % 5 !== 0);
  check('Daily 10 has ten different questions', new Set(daily.session.questions.map((q) => q.id)).size === 10 && daily.done === 10);
  await primary.click(); await page.waitForSelector('.stats');
  check('its summary shows the real result', (await page.locator('.stat__value').first().innerText()) === '8'); await look('daily-summary');
  await page.goto(`${base}/mistakes`); await page.waitForSelector('[role=tab]'); await look('mistakes');

  // ---- topic practice up to the free limit ----
  const startTopic = async () => {
    await page.goto(`${base}/practice`); await page.waitForSelector('#practice-form, form');
    await page.locator('form').getByRole('button', { name: 'Matematika' }).or(page.locator('form label', { hasText: 'Matematika' })).first().click();
    await page.getByRole('button', { name: 'Mashqni boshlash' }).click();
  };
  await startTopic(); const first = await solveSet((i) => i > 2);
  await startTopic(); const second = await solveSet();
  check('Daily 10 does not use up the practice allowance: 20 topic questions a day', first.done + second.done === 20, [first.done, second.done]);
  // The 21st answer is refused by the server itself.
  const third = await api('POST', 'practice/start', { examSystem: 'dtm', subject: 'matematika', count: 5 });
  const refused = third.sessionId ? await api('POST', `session/${third.sessionId}/answer`, { questionId: third.questions?.[0]?.id ?? (await api('GET', `session/${third.sessionId}`)).questions[0].id, answer: '0', timeMs: 1000 }) : third;
  check('the 21st is refused by the server', refused.status === 403 && refused.code === 'practice_limit', refused);
  await page.goto(`${base}/practice`); await page.waitForSelector('.daily-card'); await look('practice-limit');

  // ---- what a free account sees of Pro ----
  const freeAnalytics = await api('GET', 'analytics'); const freePoints = await api('GET', 'points'); const freePlan = await api('GET', 'plan');
  check('free: the points map gives the top topic only', freePoints.premium === false && !(freePoints.opportunities?.length > 0), Object.keys(freePoints));
  check('free: the plan is a preview', !('days' in freePlan) && !('week' in freePlan) && freePlan.status !== 'ready', Object.keys(freePlan));
  check('free: analytics is the basic part', freeAnalytics.premium === false && !freeAnalytics.pacing, Object.keys(freeAnalytics));
  await page.goto(`${base}/plan`); await page.waitForSelector('.plan-page h2'); await look('plan-free');
  await page.getByRole('button', { name: 'Pro bilan tanishish' }).click(); await page.waitForURL(/pricing/); await look('pricing');

  // ---- Pro (an administrator grants it; there is no online payment) ----
  await sql(`UPDATE profiles SET subscription_tier = 'pro', subscription_until = now() + interval '30 days' WHERE id = '${uid}';`);
  await page.goto(`${base}/progress`); await page.waitForSelector('main h2'); await page.waitForLoadState('networkidle'); await look('analytics');
  const analytics = await api('GET', 'analytics');
  check('Pro: full analytics', analytics.premium === true && !!analytics.pacing, Object.keys(analytics));
  await page.goto(`${base}/points`); await page.waitForSelector('main h2'); await page.waitForLoadState('networkidle'); await look('points');
  const points = await api('GET', 'points');
  check('Pro: the whole points map', points.premium === true && points.opportunities.length > 3, Object.keys(points));
  await page.goto(`${base}/plan`); await page.waitForSelector('.plan-task'); await look('plan');
  const plan = await api('GET', 'plan');
  check('Pro: a plan from today, with Daily 10 already done', plan.status === 'ready' && plan.days.length > 7 && plan.today.every((t) => t.kind !== 'daily' || t.status === 'completed'), plan.today);
  check('after a three-hour mock today asks for nothing more', plan.today.length === 0 && plan.days.some((d) => d.tasks.some((t) => t.kind === 'analysis')), plan.today);
  // The next study day comes.
  await sql(`UPDATE test_sessions SET started_at = started_at - interval '1 day', completed_at = completed_at - interval '1 day' WHERE user_id = '${uid}'; UPDATE daily_sets SET day = day - 1 WHERE user_id = '${uid}'; UPDATE review_items SET due_on = due_on - 1 WHERE user_id = '${uid}'; UPDATE learning_goals SET study_days = '{1,2,3,4,5,6,7}' WHERE user_id = '${uid}';`);
  await page.goto(`${base}/plan`); await page.waitForSelector('section[aria-labelledby="plan-today"] .plan-task'); await look('plan-next-day');
  await page.locator('section[aria-labelledby="plan-today"]').getByRole('button', { name: /^(Boshlash|Davom ettirish)/ }).first().click(); await solveSet(); await primary.click(); await page.waitForSelector('.stats');
  await page.goto(`${base}/plan`); await page.waitForSelector('.plan-task');
  check('a finished set ticks its task off', await page.locator('section[aria-labelledby="plan-today"] .plan-task[data-status="completed"]').count() >= 1); await look('plan-done');

  // ---- an explanation ----
  await page.goto(`${base}/practice`); await page.waitForSelector('.daily-card');
  await page.getByRole('button', { name: 'Mashqni boshlash' }).click(); await page.waitForURL(/practice\/session/); await page.waitForSelector('#question-title');
  check('no explanation before an answer', await page.locator('.explain').count() === 0);
  const q = (await api('GET', `session/${page.url().split('/').pop()}`)).questions[0];
  await page.locator('.player__input').getByRole('radio').nth(((await correctIndex(q.id)) + 1) % 2).click(); await primary.click(); await page.waitForSelector('.explain');
  await page.locator('.explain__toggle').click(); await page.locator('.explain__modes button').first().click(); await page.waitForSelector('.explain__result');
  check('the explanation is shown in steps', await page.locator('.explain__steps li').count() > 1); await look('explanation');
} catch (err) { check('the journey', false, err.stack); if (OUT) await page.screenshot({ path: path.join(OUT, 'failed.png'), fullPage: true }); }
await app.finish();
