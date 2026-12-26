// Browser journey: study goal set-up, the dashboard and the goal on the profile page.
// Starts its own local stack (learning_stack.mjs) and stops it.
//
//   POSTGREST_BIN=/path/to/postgrest node tests/e2e/learning_onboarding.mjs
//   WEB_PORT / CONTROL_PORT: ports of the stack (5182 / 5282); SHOTS=dir: save screenshots.
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PASSWORD } from '../support/localStack.mjs';
import { addDays, tashkentDay } from '../../shared/learning.js';

// Playwright is not a dependency of the app: installed globally (NODE_PATH) or in node_modules.
const { chromium } = createRequire(import.meta.url)('playwright');
const WEB_PORT = process.env.WEB_PORT || '5182'; const CONTROL_PORT = process.env.CONTROL_PORT || '5282';
const WEB = `http://localhost:${WEB_PORT}`;
const child = spawn(process.execPath, [fileURLToPath(new URL('./learning_stack.mjs', import.meta.url))], { env: { ...process.env, WEB_PORT, CONTROL_PORT }, stdio: ['ignore', 'pipe', 'inherit'] });
const exited = new Promise((r) => { child.on('exit', r); });
const stack = await new Promise((resolve, reject) => {
  let out = '';
  child.stdout.on('data', (d) => { out += d; if (out.includes('READY')) resolve(JSON.parse(out.split('\n').find((l) => l.startsWith('{')))); });
  // A taken port leaves the stack process alive without READY.
  setTimeout(() => reject(new Error(`The local stack did not start in 60 s (are ports ${WEB_PORT} and ${CONTROL_PORT} free?)`)), 60_000).unref();
  child.on('exit', (code) => reject(new Error(`The local stack stopped (${code}): ${out.slice(-500)}`)));
}).catch((err) => { console.error(err.message); child.kill('SIGTERM'); process.exit(1); });
// Runs SQL in the throwaway database; one row of JSON comes back parsed.
const sql = async (text) => {
  const r = await fetch(stack.control, { method: 'POST', body: text }); const rows = await r.json();
  assert.ok(r.ok, `SQL failed: ${rows.error}`);
  return rows[0]?.startsWith('{') ? JSON.parse(rows[0]) : rows;
};

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { child.kill('SIGTERM'); process.exit(1); });

let browser; let failed = 0;
const check = async (name, run) => {
  try { await run(); console.log(`ok   ${name}`); } catch (err) { failed += 1; console.log(`FAIL ${name}\n     ${String(err.stack || err).split('\n').slice(0, 6).join('\n     ')}`); }
};
const problems = [];

async function open(key, { lang = 'uz', width = 375 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  await context.addInitScript((l) => { if (!localStorage.getItem('app_lang')) localStorage.setItem('app_lang', JSON.stringify(l)); }, lang);
  const page = await context.newPage(); page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => problems.push(`${key}: ${e.message}`));
  await page.goto(`${WEB}/login`);
  await page.fill('input[type=email]', `${key}@test.local`); await page.fill('input[type=password]', PASSWORD); await page.keyboard.press('Enter');
  await page.waitForURL(/dashboard|onboarding/);
  return page;
}
const settled = (page) => page.waitForFunction(() => !document.querySelector('.skeleton, .spinner') && !!document.querySelector('h1'));
async function fits(page, name) {
  for (const width of [320, 375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(size[0] <= size[1], `${name} scrolls sideways at ${width}: ${size}`);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 375, height: 800 });
}
const goalRow = async (key) => (await sql(`SELECT row_to_json(x) FROM (SELECT g.*, p.target_score, p.exam_date FROM profiles p LEFT JOIN learning_goals g ON g.user_id = p.id WHERE p.id = '${stack.students[key]}') x;`));
const pick = (page, name) => page.locator('.pick', { hasText: name }).first().click();
const h1 = (page, text) => page.getByRole('heading', { level: 1, name: text }).waitFor();
const focusedField = (page) => page.waitForTimeout(80).then(() => page.evaluate(() => document.activeElement?.closest('[data-field]')?.dataset.field || null));

try {
  browser = await chromium.launch();

  await check('skipping is respected, in every later visit', async () => {
    const page = await open('new', { lang: 'ru' });
    await page.waitForURL(/onboarding/); await settled(page);
    await fits(page, 'onboarding-1-ru');
    // Leaving by the logo does not bring the student back, there is an invitation instead.
    await page.getByRole('button', { name: '189prep' }).click(); await page.waitForURL(/dashboard/); await settled(page);
    await page.getByRole('link', { name: 'Указать' }).click(); await page.waitForURL(/onboarding/); await settled(page);
    await page.getByRole('button', { name: 'Позже' }).click(); await page.waitForURL(/dashboard/); await settled(page);
    assert.equal((await goalRow('new')).status, 'skipped');
    await page.reload(); await settled(page); assert.match(page.url(), /dashboard$/);
    assert.equal(await page.getByText('Есть цель?').count(), 0);
    await page.getByRole('link', { name: 'Указать экзамен и цель' }).waitFor();
    await fits(page, 'dashboard-skipped-ru');
    await page.evaluate(() => localStorage.removeItem(Object.keys(localStorage).find((k) => k.startsWith('goal_setup_shown'))));
    await page.reload(); await settled(page); assert.match(page.url(), /dashboard$/);
    await page.context().close();
  });

  await check('a new student is taken to the set-up and finishes it', async () => {
    await sql(`DELETE FROM learning_goals WHERE user_id = '${stack.students.new}';`);
    const page = await open('new');
    await page.waitForURL(/onboarding\?step=1/); await settled(page);
    await fits(page, 'onboarding-1-empty');
    await page.click('button[type=submit]');
    await page.getByText('Imtihonni tanlang.').waitFor();
    assert.equal(await focusedField(page), 'examSystem');
    // Only exams with questions are offered.
    assert.deepEqual(await page.locator('[data-field=examSystem] .pick__title').allInnerTexts(), ['DTM', 'Milliy sertifikat']);
    await pick(page, 'DTM');
    // Every DTM paper starts with mathematics, so only the second subject is left to choose.
    assert.ok(await page.locator('input[name=first]').first().isChecked());
    await page.click('button[type=submit]');
    await page.getByText('Ikkala asosiy fanni ham tanlang.').waitFor();
    await page.locator('[data-field=second] .pick', { hasText: 'Fizika' }).click();
    await fits(page, 'onboarding-1');
    await page.click('button[type=submit]');
    await page.waitForURL(/step=2/); await h1(page, 'Maqsad va imtihon sanasi');
    // Saved on "next": leaving now loses nothing.
    let row = await goalRow('new');
    assert.deepEqual([row.exam_system, row.subjects, row.status], ['dtm', ['matematika', 'fizika'], 'pending']);

    await page.fill('#goal-target', '200'); await page.click('button[type=submit]');
    await page.getByText('Ball 1–189 oralig‘ida bo‘lishi kerak.').waitFor();
    assert.equal(await focusedField(page), 'targetScore');
    await page.locator('.goal-quick', { hasText: '150' }).click();
    await pick(page, 'Sanani bilaman'); await page.click('button[type=submit]');
    await page.getByText('Sanani tanlang.', { exact: false }).waitFor();
    assert.equal(await focusedField(page), 'examDate');
    await page.fill('input[type=date]', addDays(tashkentDay(), -1)); await page.click('button[type=submit]');
    await page.getByText('Bu sana o‘tib ketgan.', { exact: false }).waitFor();
    await page.fill('input[type=date]', addDays(tashkentDay(), 100));
    await fits(page, 'onboarding-2');
    await page.click('button[type=submit]');
    await page.waitForURL(/step=3/);

    // The phone's back button goes one step back, with the answers kept.
    await page.goBack(); await h1(page, 'Maqsad va imtihon sanasi');
    assert.equal(await page.inputValue('#goal-target'), '150');
    await page.goForward(); await h1(page, 'Tayyorgarlikka qancha vaqt bor?');
    // A reload in the middle continues with the saved answers.
    await page.goto(`${WEB}/onboarding`); await settled(page); await page.waitForURL(/step=2/);
    assert.equal(await page.inputValue('#goal-target'), '150');
    await page.click('button[type=submit]'); await h1(page, 'Tayyorgarlikka qancha vaqt bor?');
    for (const d of ['Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha']) await page.locator('.picks--days .pick', { hasText: d }).click();
    await page.click('button[type=submit]'); await page.getByText('Kamida bitta kunni tanlang.').waitFor();
    assert.equal(await focusedField(page), 'studyDays');
    await page.locator('.picks--days .pick', { hasText: 'Du' }).click(); await page.locator('.picks--days .pick', { hasText: 'Cho' }).click();
    await page.locator('.picks--short .pick', { hasText: '45' }).click();
    await page.getByText('Haftasiga 2 kun').waitFor();
    await fits(page, 'onboarding-3');
    await page.click('button[type=submit]');
    await h1(page, 'Tayyor. Birinchi 10 savolni yechamizmi?');
    row = await goalRow('new');
    assert.deepEqual([row.status, row.minutes_per_day, row.study_days, row.target_score, row.exam_date], ['completed', 45, [1, 3], '150', addDays(tashkentDay(), 100)]);
    await fits(page, 'onboarding-done');
    await page.getByRole('button', { name: 'Boshlash' }).click();
    await page.waitForURL(/practice\/session\//);
    await page.goto(`${WEB}/dashboard`); await settled(page);
    await page.getByText('Maqsad: DTM').waitFor(); await page.getByText('100 kun', { exact: true }).waitFor();
    assert.match(page.url(), /dashboard$/);
    await page.context().close();
  });

  await check('a student with history is invited, never redirected', async () => {
    const page = await open('returning'); await settled(page);
    assert.match(page.url(), /dashboard$/);
    await page.getByText('Maqsadingiz bormi?').waitFor();
    assert.equal(await page.locator('.weak-row').count(), 3);
    await fits(page, 'dashboard-returning');
    await page.getByRole('button', { name: 'Keyinroq' }).click();
    await page.getByRole('link', { name: 'Imtihon va maqsadni belgilash' }).waitFor();
    // Practising a weak topic from the dashboard opens a set of that topic only.
    await page.locator('.weak-row button').first().click(); await page.waitForURL(/practice\/session\//);
    const config = await sql(`SELECT learning_config FROM test_sessions WHERE user_id = '${stack.students.returning}' AND learning_kind = 'topic';`);
    assert.equal(config.topics.length, 1); assert.equal(config.source, 'dashboard');
    await page.context().close();
  });

  await check('used-up free limits are explained next to the button', async () => {
    const page = await open('exhausted', { lang: 'ru' }); await settled(page);
    await page.getByText('Бесплатные повторения на сегодня закончились.', { exact: false }).waitFor();
    await page.locator('.weak-row button').first().click();
    await page.locator('section:has(.weak-row) [role=alert]').waitFor();
    await fits(page, 'dashboard-exhausted-ru');
    await page.context().close();
  });

  await check('premium: result against the target, no quota and no Pro offer', async () => {
    const page = await open('premium'); await settled(page);
    await page.getByText('Oxirgi natijadan maqsadgacha 59,1 ball.').waitFor(); await page.getByText('Eng yaxshi natija').waitFor();
    const text = await page.locator('main').innerText();
    assert.doesNotMatch(text, /Pro’da|Pro haqida|bepul/);
    await page.context().close();
  });

  await check('exam tomorrow, no date, no history, no topics', async () => {
    for (const [key, expected] of [['tomorrow', 'Ertaga'], ['nodate', 'Sanani kiritish'], ['nohistory', 'Zaif mavzularni aytishga hali erta.'], ['untagged', 'taxminan 50']]) {
      const page = await open(key); await settled(page);
      await page.getByText(expected, { exact: key !== 'untagged' }).first().waitFor();
      await fits(page, `dashboard-${key}`); await page.context().close();
    }
  });

  await check('a plan task without an exercise can be ticked off', async () => {
    const page = await open('tomorrow'); await settled(page);
    await page.locator('.dash-now', { hasText: 'Mock test tahlili' }).waitFor();
    await page.getByRole('button', { name: 'Tahlil qilindi' }).click();
    await page.getByText('Mock test tahlili').waitFor({ state: 'detached' });
    await page.context().close();
  });

  await check('the profile shows the goal, and editing returns there', async () => {
    const page = await open('nodate', { lang: 'ru' }); await page.goto(`${WEB}/profile`); await settled(page);
    await page.locator('.goal-kv').waitFor(); await fits(page, 'profile-ru');
    // Saving the personal data leaves the goal alone.
    await page.fill('#p-uni', 'ТУИТ'); await page.fill('#p-phone', '+998 90 123 45 67'); await page.getByRole('button', { name: 'Сохранить' }).click();
    await page.getByText('Данные сохранены!').waitFor();
    let row = await sql(`SELECT row_to_json(x) FROM (SELECT target_university, phone, target_score, exam_date FROM profiles WHERE id = '${stack.students.nodate}') x;`);
    assert.deepEqual(row, { target_university: 'ТУИТ', phone: '+998901234567', target_score: '160', exam_date: null });
    await page.getByRole('link', { name: 'Изменить' }).click(); await page.waitForURL(/edit=1/); await settled(page);
    await pick(page, 'Знаю месяц');
    const month = addDays(tashkentDay(), 120).slice(0, 7);
    await page.selectOption('select', month);
    await fits(page, 'edit-ru');
    // Another exam has another scale: the old target is cleared, not kept.
    await pick(page, 'Национальный сертификат'); assert.equal(await page.inputValue('#goal-target'), '');
    await pick(page, 'ДТМ'); assert.equal(await page.inputValue('#goal-target'), '160');
    await page.fill('#goal-target', '171,5');
    await page.getByRole('button', { name: 'Сохранить' }).click(); await page.waitForURL(/profile$/); await settled(page);
    await page.getByText('171,5').waitFor(); await page.getByText('примерно', { exact: false }).first().waitFor();
    row = await goalRow('nodate');
    assert.deepEqual([row.target_score, row.exam_date_kind, row.exam_period, row.exam_date, row.status], ['171.5', 'approximate', month, `${month}-01`, 'completed']);
    await page.context().close();
  });

  await check('a failed summary keeps the page usable and can be retried', async () => {
    const page = await open('tomorrow'); await settled(page);
    const block = (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' });
    await page.route('**/api/learning/summary', block); await page.reload();
    await page.getByText('Bugungi vazifalar yuklanmadi').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Mavzu bo‘yicha mashq' }).isVisible());
    await page.unroute('**/api/learning/summary', block);
    await page.getByRole('button', { name: 'Qayta urinish' }).click();
    await page.getByText('Maqsad: DTM').waitFor();
    await page.context().close();
  });

  // Every kind of next action, over a real summary.
  await check('each next action has one main button that does its own thing', async () => {
    const page = await open('premium'); await settled(page);
    const kinds = {
      continue_exam: [{ testId: 't1', title: 'DTM blok test 1' }, 'Davom ettirish'],
      continue_practice: [{ sessionId: 's1', practiceKind: 'topic', answered: 3, total: 10 }, 'Davom ettirish'],
      review: [{ count: 12 }, 'Takrorlash'],
      weak_topic: [{ topic: { examSystem: 'dtm', subject: 'matematika', topic: 'geometriya', label: 'Geometriya', total: 14, correct: 2 } }, 'Mashq qilish'],
      mock: [{ testId: 't2', title: 'DTM blok test 2', minutes: 180, premium: false }, 'Mock testni boshlash'],
      plan_task: [{ task: { id: 'p1', kind: 'topic', subject: 'fizika', topic: 'optika', label: 'Optika', minutes: 25, questionCount: 15, payload: {}, status: 'pending' } }, 'Boshlash'],
      done: [{}, null],
    };
    for (const [kind, [action, button]] of Object.entries(kinds)) {
      const patch = async (route) => { const r = await route.fetch(); route.fulfill({ response: r, json: { ...await r.json(), nextAction: { kind, ...action }, daily: { status: 'completed', answered: 10, total: 10, correct: 7, sessionId: 's0', available: true } } }); };
      await page.route('**/api/learning/summary', patch); await page.reload(); await settled(page);
      const now = page.locator('.dash-now');
      if (button) assert.equal(await now.getByRole('button', { name: button }).count(), 1, kind); else assert.equal(await now.getByRole('button').count(), 0);
      assert.equal(await page.locator('main .btn--primary').count(), button ? 1 : 0, `${kind}: one primary button`);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `next-${kind}.png`) });
      await page.unroute('**/api/learning/summary', patch);
    }
    await page.context().close();
  });

  await check('no errors in the page', async () => { assert.deepEqual(problems, []); });
} finally {
  await browser?.close();
  child.kill('SIGTERM'); await exited;
}
console.log(failed ? `${failed} checks failed` : 'All checks passed');
process.exit(failed ? 1 : 0);
