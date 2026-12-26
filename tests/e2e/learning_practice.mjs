// The practice screens in a real browser against the real API and database: the daily set, topic
// practice, every question type, revision, limits, a lost connection, reloads, saved questions.
//
//   POSTGREST_BIN=/path/to/postgrest [WEB_PORT=5183 CONTROL_PORT=5283] node tests/e2e/learning_practice.mjs [OUT_DIR]
//
// Starts its own stack (learning_stack.mjs) and stops it. OUT_DIR gets a screenshot of every
// screen. Answers cannot be deleted, so every part has a student of its own or counts from
// where the student is.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TESTS, uuid } from '../support/learningSeed.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const WEB_PORT = process.env.WEB_PORT || '5183'; const CONTROL_PORT = process.env.CONTROL_PORT || '5283';
const BASE = `http://localhost:${WEB_PORT}`; const OUT = process.argv[2];
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'learning_stack.mjs');
const stack = spawn(process.execPath, [file], { env: { ...process.env, WEB_PORT, CONTROL_PORT }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => { stack.stdout.on('data', (d) => { if (String(d).includes('READY')) resolve(); }); stack.on('exit', () => reject(new Error('The stack did not start'))); });

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
async function sql(text) {
  const res = await fetch(`http://127.0.0.1:${CONTROL_PORT}/sql`, { method: 'POST', body: text });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
const id = (key) => uuid(`user:${key}`);
// Questions this student was given: only those can be retried.
const given = (key, questions) => sql(`INSERT INTO bookmarks (user_id, question_id) SELECT '${id(key)}', q FROM unnest(ARRAY['${questions.map((q) => q.id).join("','")}']::uuid[]) q ON CONFLICT DO NOTHING;`);
const setUsed = (key, metric, n) => sql(`INSERT INTO learning_usage (user_id, day, metric, used) VALUES ('${id(key)}', learning_today(), '${metric}', ${n}) ON CONFLICT (user_id, day, metric) DO UPDATE SET used = ${n};`);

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
async function look(page, name) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`${name} (${page.who}): no sideways scroll`, wide <= 0, `${wide}px`);
  if (OUT) await page.screenshot({ path: path.join(OUT, `${name}-${page.who.replaceAll(' ', '-')}.png`), fullPage: true });
}
// The API as this student.
const api = (page, method, url, body) => page.evaluate(async ([m, u, b]) => {
  const key = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'));
  const token = JSON.parse(localStorage.getItem(key)).access_token;
  const res = await fetch(`/api/learning/${u}`, { method: m, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  return res.json();
}, [method, url, body]);
const sessionOf = (page) => page.url().split('/').pop();
const open = async (page, sessionId) => { await page.goto(`${BASE}/practice/session/${sessionId}`); await page.waitForSelector('#question-title'); };
const primary = (page) => page.locator('.player__actions .btn--primary');
const place = async (page) => { const n = (await page.locator('#question-title').innerText()).match(/\d+/g).map(Number); return page.who.includes(' ru ') ? n[0] - 1 : n[1] - 1; };

// Fills in the right or a wrong answer to the question on the screen; returns the question.
async function fill(page, right = true) {
  const session = await api(page, 'GET', `session/${sessionOf(page)}`);
  const q = session.questions[await place(page)];
  const [row] = await sql(`SELECT json_build_object('i', question_correct_index(q), 'text', q.correct_answer_text) FROM questions q WHERE id = '${q.id}';`);
  const key = typeof row === 'string' ? JSON.parse(row) : row;
  const area = page.locator('.player__input');
  if (['mcq', 'matching', 'true_false'].includes(q.questionType)) await area.getByRole('radio').nth(right ? key.i : (key.i + 1) % 2).click();
  else if (q.questionType === 'multi_select') for (const i of right ? JSON.parse(key.text) : [0]) await area.getByRole('checkbox').nth(i).click();
  else if (q.questionType === 'multipart_ab') { const p = right ? JSON.parse(key.text) : { a: '0', b: '0' }; await area.locator('input').nth(0).fill(String(p.a)); await area.locator('input').nth(1).fill(String(p.b)); }
  else await area.locator('input, textarea').fill(right ? key.text : '99999');
  return q;
}
async function solve(page, right = true) {
  const q = await fill(page, right);
  await primary(page).click();
  await page.waitForSelector('.explanation');
  return q;
}
const verdict = (page) => page.locator('.player__verdict').innerText();

async function run(name, fn) { try { await fn(); } catch (err) { check(name, false, err.stack || String(err)); } }

await run('daily set', async () => {
  const page = await signIn('new');
  await page.goto(`${BASE}/practice`); await page.waitForSelector('.daily-card'); await look(page, 'hub');
  await page.locator('.daily-card .btn--primary').click(); await page.waitForSelector('#question-title');
  const before = await api(page, 'GET', `session/${sessionOf(page)}`);
  check('no key and no explanation before an answer', before.questions.every((q) => q.result === null && !('correctAnswer' in q)) && !(await page.locator('.explanation').count()));
  check('nothing to send yet: the button is off', await primary(page).isDisabled());
  await look(page, 'question');
  for (let i = 0; i < 10; i += 1) {
    await solve(page, i >= 3);
    if (i === 0) {
      check('a wrong answer is named in words', (await verdict(page)).includes('Noto‘g‘ri') && await page.locator('.option--correct .option__note').innerText() === 'To‘g‘ri javob');
      check('and comes back tomorrow', (await verdict(page)).includes('ertaga'));
      check('focus moves to the explanation', await page.evaluate(() => document.activeElement.closest('.explanation') !== null));
      await look(page, 'feedback');
    }
    await primary(page).click();
    if (i === 0) check('focus moves to the next question', await page.evaluate(() => document.activeElement.id === 'question-title'));
  }
  await page.waitForSelector('.stats');
  const figures = await page.locator('.stat__value').allInnerTexts();
  check('summary: 7 right, 3 wrong, 70%', figures[0] === '7' && figures[1] === '3' && figures[2] === '70%', figures);
  await page.waitForSelector('.next-step'); await look(page, 'summary');
  await page.locator('.result-row__head').first().click();
  check('a mistake opens with its answer and explanation', await page.locator('.result-row__body .explanation').count() === 1);
  await look(page, 'summary-open');
  await page.getByRole('button', { name: /Xatolarni qayta ishlash/ }).click(); await page.waitForSelector('#question-title');
  for (let i = 0; i < 3; i += 1) { await solve(page); await primary(page).click(); }
  await page.waitForSelector('.stats');
  check('mistakes put right are named', (await page.locator('.notice--success').innerText()).includes('3 ta savolga'));
  await page.goto(`${BASE}/practice`); await page.waitForSelector('.set-link');
  check('the daily card shows the result', (await page.locator('.daily-card').innerText()).includes('10 tadan 7 tasi'));
  check('history lists both sets', await page.locator('.set-link').count() === 2);
  await look(page, 'hub-done');
  await page.context().close();
});

await run('question types', async () => {
  for (const [right, options] of [[true, { width: 320, height: 640, lang: 'ru' }], [false, { width: 1280, height: 800, lang: 'uz' }], [false, { width: 375, lang: 'ru' }]]) {
    const page = await signIn('returning', options); await given('returning', TESTS.types.questions);
    const { sessionId } = await api(page, 'POST', 'retry/start', { questionIds: TESTS.types.questions.map((q) => q.id) });
    await open(page, sessionId);
    const seen = [];
    for (let i = 0; i < 8; i += 1) {
      const q = await solve(page, right); seen.push(q.questionType);
      const text = await verdict(page);
      const ok = right ? /To‘g‘ri|Верно/.test(text) : /Noto‘g‘ri|Неверно/.test(text);
      check(`${q.questionType} is graded ${right ? 'right' : 'wrong'} (${page.who})`, ok, text);
      if (i < 6) await look(page, `type-${q.questionType}`);
      await primary(page).click();
    }
    check('all six types were shown', new Set(seen).size === 6, seen);
    await page.waitForSelector('.stats'); await look(page, 'types-summary');
    await page.context().close();
  }
});

await run('reload and resume', async () => {
  const page = await signIn('nohistory'); await given('nohistory', TESTS.types.questions.slice(0, 4));
  const { sessionId } = await api(page, 'POST', 'retry/start', { questionIds: TESTS.types.questions.slice(0, 4).map((q) => q.id) });
  await open(page, sessionId);
  await solve(page); await primary(page).click(); await solve(page); await primary(page).click();
  await fill(page); const typed = await page.locator('.player__input input').inputValue();
  await page.reload(); await page.waitForSelector('#question-title');
  check('opens at the first question without an answer', await place(page) === 2);
  check('an answer not sent yet is still there', await page.locator('.player__input input').inputValue() === typed && typed !== '');
  await page.getByRole('button', { name: 'Keyinroq' }).click();
  check('"later" goes to the next open question', await place(page) === 3);
  await page.getByRole('button', { name: 'Mashqdan chiqish' }).click(); await page.waitForSelector('.modal'); await look(page, 'leave');
  await page.getByRole('button', { name: /keyin davom ettirish/ }).click(); await page.waitForSelector('.set-link');
  check('the practice page offers to continue', (await page.locator('.set-link').first().innerText()).includes('2/4'));
  // Time counts only while the page is visible.
  await page.locator('.set-link').first().click(); await page.waitForSelector('#question-title'); await fill(page);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(6000);
  await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); });
  await primary(page).click(); await page.waitForSelector('.explanation');
  const ms = (await api(page, 'GET', `session/${sessionId}`)).questions[2].timeMs;
  check('time is measured, without the hidden seconds', ms > 0 && ms < 6000, String(ms));
  await page.context().close();
});

await run('lost connection', async () => {
  const page = await signIn('nohistory');
  const { sessionId } = await api(page, 'POST', 'practice/start', { examSystem: 'dtm', subject: 'matematika', count: 5 });
  const used = async () => (await api(page, 'GET', 'options')).usage.practice.used;
  const before = await used();
  await open(page, sessionId); await fill(page);
  await page.route('**/answer', (r) => r.abort());
  await primary(page).click(); await page.waitForSelector('.player__foot .notice--error', { timeout: 20_000 });
  check('offline: the choice stays and can be sent again', await page.locator('.option[aria-checked="true"]').count() === 1 && (await primary(page).innerText()).includes('Qayta yuborish'));
  await look(page, 'offline');
  await page.unroute('**/answer');
  // The server gets the answer, its reply is lost: the automatic retry must not count twice.
  let lost = 0;
  await page.route('**/answer', async (r) => { if (lost) return r.continue(); lost = 1; await r.fetch(); return r.abort(); });
  await primary(page).click(); await page.waitForSelector('.explanation');
  const usage = await used() - before;
  const [rows] = await sql(`SELECT count(*) FROM attempts WHERE session_id = '${sessionId}';`);
  check('a lost reply: one answer, one unit of the allowance', usage === 1 && Number(rows) === 1, { usage, rows });
  check('and the stored verdict is shown', (await verdict(page)).includes('To‘g‘ri'));
  await page.context().close();
});

await run('practice limit', async () => {
  const page = await signIn('nohistory');
  const { sessionId } = await api(page, 'POST', 'practice/start', { examSystem: 'dtm', subject: 'matematika', count: 5 });
  await open(page, sessionId);
  await solve(page); await primary(page).click(); await solve(page); await primary(page).click();
  await setUsed('nohistory', 'practice', 20);
  await fill(page); await primary(page).click(); await page.waitForSelector('#limit-title'); await page.getByText('Bugun yana bepul').waitFor();
  const text = await page.locator('.player__main').innerText();
  check('limit in the middle: work kept, reset time, Pro, free alternatives', text.includes('2 ta savol') && text.includes('00:00') && text.includes('Pro') && text.includes('Bugungi 10'), text);
  await page.waitForTimeout(300); await look(page, 'limit');
  await page.reload(); await page.waitForSelector('#limit-title');
  check('after a reload the limit is known before the next question', true);
  await page.getByRole('button', { name: /Yakunlab/ }).click(); await page.waitForSelector('.stats');
  check('finished with what was answered', (await page.locator('.stat__value').first().innerText()) === '2');
  await setUsed('nohistory', 'practice', 16);
  await page.goto(`${BASE}/practice`); await page.waitForSelector('.practice-form');
  await page.locator('.practice-form__go').click(); await page.waitForSelector('#question-title');
  check('a shorter set explains itself', (await page.locator('.player__main .notice').innerText()).includes('4 ta savol'));
  await page.context().close();
});

await run('revision', async () => {
  const page = await signIn('expired');
  await page.goto(`${BASE}/mistakes`); await page.waitForSelector('.item'); await look(page, 'mistakes');
  const total = Number((await page.locator('#mistakes-all').innerText()).match(/\d+/)[0]);
  await page.locator('#mistakes-all').click(); await page.waitForFunction(() => document.querySelectorAll('.item').length === 20);
  check('question text is shown', (await page.locator('.item .question-text').first().innerText()).includes('toping'));
  await page.getByRole('button', { name: 'Yana ko‘rsatish' }).click(); await page.waitForFunction((n) => document.querySelectorAll('.item').length === Math.min(n, 40), total);
  check('more questions load', true);
  await page.selectOption('#mistakes-subject', 'fizika'); await page.waitForSelector('#mistakes-topic');
  await page.selectOption('#mistakes-topic', { index: 1 }); await page.waitForTimeout(500);
  const shown = await page.locator('.item').count(); const inOption = Number((await page.locator('#mistakes-topic option:checked').innerText()).match(/\((\d+)\)/)[1]);
  check('filters by topic', shown === Math.min(inOption, 20), { shown, inOption });
  await page.locator('.item__toggle').first().click(); check('history of a question', await page.locator('.item__history li').count() >= 1);
  await page.locator('.item__pick input').nth(0).check(); await page.locator('.item__pick input').nth(1).check(); await page.waitForSelector('.pick-bar'); await look(page, 'mistakes-picked');
  await page.getByRole('button', { name: 'Tanlanganni ishlash' }).click(); await page.waitForSelector('#question-title');
  check('chosen questions make a set of two', (await page.locator('.player__bar').innerText()).includes('0/2'));

  await page.goto(`${BASE}/mistakes`); await page.waitForSelector('.item');
  await page.getByRole('button', { name: /Takrorlashni boshlash \(10\)/ }).click(); await page.waitForSelector('#question-title');
  await solve(page); check('a revised question says when it is next', /Keyingi takrorlash 3 kundan keyin/.test(await verdict(page)), await verdict(page));
  await primary(page).click(); await setUsed('expired', 'review', 10);
  await fill(page); await primary(page).click(); await page.waitForSelector('#limit-title');
  check('revision limit', (await page.locator('#limit-title').innerText()).includes('takrorlash')); await look(page, 'limit-review');
  await page.context().close();
});

await run('closed elsewhere', async () => {
  const page = await signIn('tomorrow');
  const { sessionId } = await api(page, 'POST', 'practice/start', { examSystem: 'dtm', subject: 'fizika', count: 5 });
  await open(page, sessionId); await solve(page); await primary(page).click();
  await api(page, 'POST', `session/${sessionId}/finish`, {});
  await fill(page); await primary(page).click(); await page.waitForSelector('.stats');
  check('a set finished on another device ends with its result', (await page.locator('.player__main').innerText()).includes('boshqa qurilmada') || (await page.locator('.notice').first().innerText()).includes('qurilmada'));
  // A daily set begun before midnight can be finished the next day, not later.
  const daily = await api(page, 'POST', 'daily/start', {});
  await sql(`UPDATE daily_sets SET day = day - 1 WHERE session_id = '${daily.sessionId}';`);
  await open(page, daily.sessionId); await solve(page); check('yesterday’s daily set can still be finished', true);
  await sql(`UPDATE daily_sets SET day = day - 1 WHERE session_id = '${daily.sessionId}';`);
  await primary(page).click(); await fill(page); await primary(page).click(); await page.waitForSelector('.state__title');
  check('an older one is closed kindly', (await page.locator('.state').innerText()).includes('yopilgan')); await look(page, 'daily-closed');
  await page.getByRole('button', { name: 'Natijani ko‘rish' }).click(); await page.waitForSelector('.stats'); check('and shows its result', true);
  await page.goto(`${BASE}/practice/session/${uuid('nothing')}`); await page.waitForSelector('.state__title'); check('an unknown set', (await page.locator('.state').innerText()).includes('topilmadi'));
  await page.context().close();
});

await run('premium', async () => {
  for (const options of [{ width: 1280, height: 800, lang: 'uz' }, { width: 320, height: 640, lang: 'ru' }]) {
    const page = await signIn('premium', options);
    await page.goto(`${BASE}/practice?subject=matematika&topic=geometriya`); await page.waitForSelector('.practice-form');
    const text = await page.locator('.shell__main').innerText();
    check(`no quota and no offer for Pro (${page.who})`, !/bepul|бесплатн|Pro bilan|С Pro/i.test(text), text.match(/.*(bepul|бесплатн|Pro bilan|С Pro).*/i)?.[0]);
    check('a topic from another screen is chosen', /Geometriya|Геометрия/.test((await page.locator('.chip[aria-pressed="true"]').allInnerTexts()).join()));
    check('30 and 50 questions', await page.locator('.chip', { hasText: /^(30|50)$/ }).count() === 2);
    await look(page, 'hub-premium');
    if (options.width === 1280) {
      await page.locator('.chip', { hasText: /^Algebra/ }).click(); await page.locator('.chip', { hasText: /^5$/ }).click();
      await page.locator('.practice-form__go').click(); await page.waitForSelector('#question-title');
      const s = await api(page, 'GET', `session/${sessionOf(page)}`);
      check('two topics in one set', s.config.topics.length === 2 && s.questions.length === 5, s.config);
      // Keyboard only: a letter, Enter to check, Enter to go on.
      await page.keyboard.press('b'); check('B chooses the second option', await page.locator('.option').nth(1).getAttribute('aria-checked') === 'true');
      await page.keyboard.press('3'); check('3 chooses the third', await page.locator('.option').nth(2).getAttribute('aria-checked') === 'true');
      await page.keyboard.press('Enter'); await page.waitForSelector('.explanation'); await look(page, 'feedback-desktop');
      await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.querySelector('.explanation')); check('Enter goes on', await place(page) === 1);
      await page.goto(`${BASE}/practice`); await page.waitForSelector('.practice-form'); await page.locator('.chip', { hasText: 'Zaif mavzularim' }).click();
      await page.locator('.practice-form__go').click(); await page.waitForSelector('#question-title');
      check('a mix of weak topics', (await api(page, 'GET', `session/${sessionOf(page)}`)).config.topics.length > 1);
    }
    await page.context().close();
  }
});

await run('used up', async () => {
  for (const lang of ['uz', 'ru']) {
    const page = await signIn('exhausted', { lang, width: lang === 'ru' ? 320 : 375 });
    await page.goto(`${BASE}/practice`); await page.waitForSelector('.practice-form');
    check('used up: no start button, the reset time instead', await page.locator('.practice-form__go').count() === 0 && (await page.locator('.practice-form').innerText()).includes('00:00'));
    check('the daily set is still free', await page.locator('.daily-card .btn--primary').isEnabled());
    await look(page, 'hub-exhausted');
    await page.goto(`${BASE}/mistakes`); await page.waitForSelector('.item'); await look(page, 'mistakes-exhausted');
    await page.context().close();
  }
});

await run('saved questions', async () => {
  const page = await signIn('nodate');
  const { sessionId } = await api(page, 'POST', 'practice/start', { examSystem: 'dtm', subject: 'tarix', count: 5 });
  await open(page, sessionId);
  const save = page.getByRole('button', { name: 'Savolni saqlash' });
  await save.click(); await page.waitForFunction(() => document.querySelector('.exam__q-head .btn[aria-pressed="true"]')); await page.waitForTimeout(400);
  await page.reload(); await page.waitForSelector('#question-title');
  check('a saved question stays saved', await save.getAttribute('aria-pressed') === 'true');
  await page.goto(`${BASE}/bookmarks`); await page.waitForSelector('.bookmark');
  check('saved question with its text', (await page.locator('.bookmark__q').innerText()).includes('toping')); await look(page, 'bookmarks');
  await page.getByRole('button', { name: 'Eslatma qo‘shish' }).click(); await page.locator('.bookmark textarea').fill('Formulani eslab qol'); await page.getByRole('button', { name: 'Saqlash' }).click();
  await page.waitForSelector('.bookmark__note'); await page.reload(); await page.waitForSelector('.bookmark__note'); check('the note is stored', (await page.locator('.bookmark__note').innerText()).includes('Formulani'));
  await page.getByRole('button', { name: /^Ishlash/ }).click(); await page.waitForSelector('#question-title'); check('practise a saved question', (await page.locator('.player__bar').innerText()).includes('0/1'));
  await page.goto(`${BASE}/bookmarks`); await page.waitForSelector('.bookmark'); await page.getByRole('button', { name: 'O‘chirish' }).click(); await page.waitForSelector('.state__title'); check('removing works', true); await look(page, 'bookmarks-empty');
  await page.context().close();
});

await run('a refused start is said where the student is looking', async () => {
  const page = await signIn('premium', { width: 375, height: 700 });
  await page.route('**/api/learning/*/start', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }));
  for (const [url, name] of [['mistakes', /^Ishlash/], ['progress', /^Mashq qilish/], ['points', /^O‘zingizni sinang/]]) {
    await page.goto(`${BASE}/${url}`); const button = page.locator('main').getByRole('button', { name }).last(); await button.waitFor();
    await button.click(); const alert = page.locator('main [role=alert]'); await alert.waitFor(); await page.waitForTimeout(400);
    const box = await alert.boundingBox();
    check(`${url}: the message is on the screen`, box && box.y >= 0 && box.y + box.height <= 700, box);
  }
  await page.goto(`${BASE}/progress`); const tab = page.getByRole('link', { name: 'Ball xaritasi' }).first(); await tab.waitFor(); await tab.focus(); await page.keyboard.press('Enter');
  await page.locator('.an-tabs [aria-current=page]', { hasText: 'Ball xaritasi' }).waitFor(); check('analytics and points are links, the open one is marked', page.url().endsWith('/points'));
  await page.context().close();
});

await run('questions of a running exam', async () => {
  const page = await signIn('substantial');
  const one = TESTS.dtm3.questions[0]; const other = TESTS.types.questions[0];
  await given('substantial', [one, other]);
  const { sessionId } = await api(page, 'POST', 'retry/start', { questionIds: [one.id, other.id] });
  await open(page, sessionId); await fill(page);
  await sql(`INSERT INTO test_sessions (user_id, test_id, status, session_type, started_at, expires_at) VALUES ('${id('substantial')}', '${TESTS.dtm3.id}', 'in_progress', 'exam', now(), now() + interval '1 hour');`);
  await primary(page).click(); await page.waitForSelector('.player .notice--warning');
  check('its answer stays closed, the set goes on', !(await page.locator('.explanation').count()) && (await primary(page).innerText()).includes('Keyingi')); await look(page, 'sealed');
  await primary(page).click(); await solve(page); await primary(page).click(); await page.waitForSelector('.stats');
  check('the rest of the set can be finished', (await page.locator('.stat__value').first().innerText()) === '1');
  await page.goto(`${BASE}/bookmarks`); await page.waitForSelector('.bookmark'); const text = await page.locator('.bookmark', { hasText: 'Imtihon tugagach' }).innerText();
  check('a locked saved question explains itself', text.includes('Imtihon tugagach') && !text.includes('toping'), text); await look(page, 'bookmark-locked');
  await page.goto(`${BASE}/mistakes`); await page.waitForSelector('.item'); await page.locator('#mistakes-all').click();
  await page.getByText('hali tugamagan imtihonda').first().waitFor(); await look(page, 'mistakes-locked'); check('and so does a locked mistake', true);
  await page.context().close();
});

await run('server down', async () => {
  const page = await signIn('new', { lang: 'ru' });
  for (const [url, name] of [['practice', 'hub'], ['mistakes', 'mistakes'], ['bookmarks', 'bookmarks']]) {
    await page.route('**/api/learning/**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }));
    await page.goto(`${BASE}/${url}`); await page.waitForSelector('[role="alert"]'); await look(page, `error-${name}`);
    await page.unroute('**/api/learning/**'); await page.getByRole('button', { name: 'Повторить' }).first().click(); await page.waitForFunction(() => !document.querySelector('[role="alert"]'));
    check(`${name}: retry recovers`, true);
  }
  await page.context().close();
});

check('no script errors on any page', pageErrors.length === 0, pageErrors.slice(0, 3));
await browser.close();
stack.kill('SIGTERM');
const failed = results.filter((r) => !r).length;
console.log(`${results.length - failed} of ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
