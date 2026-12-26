// Runner for the 108 QA cases: real browser, real Express API, local Supabase.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createClient } from '@supabase/supabase-js';
import { db, makeUser, URL_, PASSWORD } from './seed.mjs';

const { chromium, firefox, webkit } = createRequire('/home/user/')('playwright');
export const ROOT = path.resolve(import.meta.dirname, '../..');
export const VIEWPORTS = { desktop: [1366, 768], hd: [1920, 1080], tablet: [768, 1024], phone: [390, 844], small: [360, 800] };
export const cases = [];
export const CATEGORIES = [];
export const category = (name) => CATEGORIES.push(name);
export const tc = (name, page, meta, fn) => cases.push({ id: `TC-${String(cases.length + 1).padStart(3, '0')}`, category: CATEGORIES.at(-1), name, page, pre: '', steps: '', exp: '', sev: '', ...meta, fn });

class Blocked extends Error {}
class Main extends Error {}
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
export { sleep };
const IGNORED = /telegram\.org|api\/auth\/telegram\/config/;

export class Worker {
  constructor(n, dist, shots) { this.n = n; this.dist = dist; this.shots = shots; this.port = 4170 + n; this.apiPort = 3101 + n; this.base = `http://127.0.0.1:${this.port}`; }
  async start() {
    this.web = spawn('node', [path.join(ROOT, 'tests/qa/serve.mjs'), this.port, this.apiPort, this.dist], { stdio: 'inherit' });
    this.browser = await chromium.launch();
  }
  async restartApi() {
    if (this.api) { const old = this.api; const gone = new Promise((r) => { old.once('exit', r); }); old.kill('SIGKILL'); await gone; }
    const log = fs.openSync(path.join(this.shots, `../api-${this.n}.log`), 'a');
    this.api = spawn('node', ['--import', path.join(ROOT, 'tests/qa/aiStub.mjs'), 'server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(this.apiPort), GROQ_API_KEY: 'stub', NODE_ENV: 'development' }, stdio: ['ignore', log, log] });
    for (let i = 0; i < 100; i += 1) {
      try { if ((await fetch(`http://127.0.0.1:${this.apiPort}/api/health`)).status < 600) return; } catch { /* starting */ }
      await sleep(50);
    }
    throw new Error('API did not start');
  }
  async stop() { await this.browser?.close().catch(() => {}); this.web?.kill(); this.api?.kill('SIGKILL'); }

  async run(c) {
    const t = new Ctx(this, c);
    const started = Date.now();
    let error = null; let blocked = null;
    try {
      await this.restartApi();
      await Promise.race([c.fn(t), sleep(c.timeout || 90000).then(() => { throw new Error('Превышено время выполнения теста'); })]);
    } catch (e) {
      if (e instanceof Blocked) blocked = e.message;
      else if (!(e instanceof Main)) error = String(e.message || e).split('\n').slice(0, 3).join(' ').slice(0, 400);
    }
    const failedMain = t.checks.some((x) => x.main && !x.ok) || !!error;
    const failedSoft = t.checks.some((x) => !x.main && !x.ok);
    const status = blocked ? 'BLOCKED' : failedMain ? 'FAIL' : failedSoft ? 'PARTIAL' : t.checks.length ? 'PASS' : 'NOT TESTED';
    let shot = t.shot;
    if (status !== 'PASS' && status !== 'BLOCKED' && !shot && t.last && !t.last.isClosed()) {
      shot = `${c.id}.png`;
      await t.last.screenshot({ path: path.join(this.shots, shot) }).catch(() => { shot = null; });
    }
    await t.close();
    return { id: c.id, status, checks: t.checks, error, blocked, notes: t.notes, screenshot: shot, ms: Date.now() - started, browser: t.engine };
  }
}

export class Ctx {
  constructor(w, c) { this.w = w; this.c = c; this.base = w.base; this.checks = []; this.notes = []; this.contexts = []; this.problems = []; this.engine = 'chromium'; this.db = db; }
  check(ok, text, detail = '', main = true) { this.checks.push({ ok: !!ok, main, text, detail: ok ? '' : String(detail ?? '').slice(0, 300) }); return !!ok; }
  soft(ok, text, detail) { return this.check(ok, text, detail, false); }
  need(ok, text, detail) { if (!this.check(ok, text, detail)) throw new Main(text); }
  blocked(reason) { throw new Blocked(reason); }
  note(s) { this.notes.push(s); }
  user(o) { return makeUser(o); }

  // The user switches to another tab and comes back.
  async tabReturn(p) {
    for (const v of ['hidden', 'visible']) {
      await p.evaluate((x) => { Object.defineProperty(document, 'visibilityState', { value: x, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('visibilitychange')); }, v);
      await p.waitForTimeout(400);
    }
    await p.waitForTimeout(1500);
  }

  async page({ user = null, vp = 'desktop', lang = null, browser = null, sw = 'block', storage = {}, scale = 2 } = {}) {
    const [width, height] = VIEWPORTS[vp];
    const context = await (browser || this.w.browser).newContext({ viewport: { width, height }, deviceScaleFactor: scale, serviceWorkers: sw, acceptDownloads: true, hasTouch: width < 800, timezoneId: 'Asia/Tashkent' });
    context.setDefaultTimeout(9000);
    this.contexts.push(context);
    const items = { ...storage };
    if (lang) items.app_lang = JSON.stringify(lang);
    if (user) items['sb-127-auth-token'] = JSON.stringify(await this.session(user));
    if (Object.keys(items).length) {
      await context.addInitScript((kv) => { if (!location.protocol.startsWith('http')) return; if (!sessionStorage.getItem('__qa')) { sessionStorage.setItem('__qa', '1'); if (!localStorage.getItem('__qa')) { localStorage.setItem('__qa', '1'); for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); } } }, items);
    }
    const page = await context.newPage();
    this.watch(page);
    this.last = page;
    return page;
  }
  watch(page) {
    const add = (kind, text) => { if (!IGNORED.test(text)) this.problems.push(`${kind}: ${text.slice(0, 220)}`); };
    page.on('pageerror', (e) => add('js', e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) add('console', m.text()); });
    page.on('response', (r) => { if (r.status() >= 400) add(`http ${r.status()}`, `${r.request().method()} ${r.url().replace(/\?.*/, '')}`); });
  }
  async session(user) {
    const c = createClient(URL_, process.env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    const { data, error } = await c.auth.signInWithPassword({ email: user.email, password: user.password });
    if (error) throw error;
    return data.session;
  }
  async client(user) {
    const s = await this.session(user);
    return createClient(URL_, process.env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${s.access_token}` } } });
  }
  async api(pathname, body, user) {
    const token = user ? (await this.session(user)).access_token : null;
    const r = await fetch(this.base + pathname, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body || {}) });
    let data = null; try { data = await r.json(); } catch { /* not JSON */ }
    return { status: r.status, data };
  }
  // Takes a test through the API: every choice question answered, wrongly.
  async sitWrong(user, testId) {
    const s = await this.api('/api/start-exam', { testId }, user);
    const qs = await this.rows(this.db.from('questions').select('id, options, correct_option_index, question_type').eq('test_id', testId));
    const answers = Object.fromEntries(qs.filter((q) => q.question_type === 'mcq').map((q) => [q.id, (q.correct_option_index + 1) % q.options.length]));
    return this.api('/api/submit-exam', { sessionId: s.data.sessionId, answers }, user);
  }
  async rows(q) { const { data, error } = await q; if (error) throw new Error(JSON.stringify(error)); return data; }
  // Nothing went wrong in the browser that the screen did not show.
  clean(text = 'нет ошибок в консоли и сетевых ошибок') { const p = [...new Set(this.problems)]; this.problems = []; return this.soft(p.length === 0, text, p.slice(0, 4).join(' | ')); }
  async snap(page = this.last) { if (this.shot) return; this.shot = `${this.c.id}.png`; await page.screenshot({ path: path.join(this.w.shots, this.shot) }).catch(() => { this.shot = null; }); }

  async loginUi(p, user, password = user.password) {
    await p.fill('#login-email', user.email);
    await p.fill('#login-password', password);
    await p.locator('form button[type=submit]').click();
  }
  async open(p, route) { await p.goto(this.base + route); await p.waitForLoadState('load'); await p.locator('.page-state[aria-busy=true]').waitFor({ state: 'detached' }).catch(() => {}); await this.settle(p); }
  async settle(p) { await p.waitForFunction(() => !document.querySelector('.state .spinner, [aria-busy=true].page-state'), null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(150); }
  card(p, title) { return p.locator('li.mock-card').filter({ has: p.getByRole('heading', { name: title, exact: true }) }); }
  async startTest(p, title) {
    await this.open(p, '/mocks');
    await this.card(p, title).locator('.mock-card__actions button').first().click();
    await p.waitForURL('**/exam');
    await p.getByTestId('exam-timer').waitFor();
  }
  next(p) { return p.getByRole('button', { name: 'Keyingi', exact: true }).click(); }
  // Clicks option i in every question of a choice-only test.
  async answerAll(p, n, pick = () => 0) {
    for (let i = 0; i < n; i += 1) {
      const o = pick(i);
      if (o !== null) await p.locator('.exam-option').nth(o).click();
      if (i < n - 1) await this.next(p);
    }
  }
  async submit(p) {
    await p.locator('.exam__controls').getByRole('button', { name: 'Tekshirish va topshirish' }).or(p.locator('.exam__side .btn-submit-exam')).or(p.locator('.exam__sheet .btn-submit-exam')).locator('visible=true').first().click();
    await p.getByTestId('confirm-submit').click();
    await p.waitForURL('**/exam/results');
    await p.locator('.results__ball').waitFor();
  }
  async ball(p) { return (await p.locator('.results__ball').innerText()).replace(/\s+/g, ' ').trim(); }
  async overflow(p) { return p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); }
  async mail(to, after = 0) {
    for (let i = 0; i < 40; i += 1) {
      const r = await (await fetch(`${process.env.QA_MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
      const m = (r.messages || []).filter((x) => new Date(x.Created).getTime() > after);
      if (m.length) {
        const full = await (await fetch(`${process.env.QA_MAILPIT_URL}/api/v1/message/${m[0].ID}`)).json();
        return { subject: full.Subject, link: (full.HTML.match(/href="([^"]+verify[^"]+)"/) || [])[1]?.replaceAll('&amp;', '&'), count: m.length };
      }
      await sleep(250);
    }
    return null;
  }
  // Firefox and WebKit come from the official Playwright container.
  async otherBrowser(name) {
    this.engine = name;
    const ws = process.env.QA_BROWSER_WS;
    if (!ws) this.blocked(`${name} недоступен: не запущен сервер браузеров (QA_BROWSER_WS)`);
    const b = await { firefox, webkit }[name].connect(ws, { timeout: 30000 });
    this.contexts.push(b);
    return b;
  }
  async close() { for (const c of this.contexts.reverse()) await c.close().catch(() => {}); }
}
export { db, PASSWORD };
