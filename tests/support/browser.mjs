// Shared by the browser tests of the learning features: starts learning_stack.mjs on its own
// ports, signs students in, reads and changes the throwaway database.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const STACK = path.join(path.dirname(fileURLToPath(import.meta.url)), '../e2e/learning_stack.mjs');

export async function openLearning({ webPort, controlPort, ai = false }) {
  const stack = spawn(process.execPath, [STACK], { env: { ...process.env, WEB_PORT: webPort, CONTROL_PORT: controlPort, ...(ai ? { AI_MOCK: '1' } : {}) }, stdio: ['ignore', 'pipe', 'inherit'] });
  let info = null;
  await new Promise((resolve, reject) => {
    let out = '';
    stack.stdout.on('data', (d) => { out += d; if (out.includes('READY')) { info = JSON.parse(out.split('\n').find((l) => l.startsWith('{'))); resolve(); } });
    stack.on('exit', () => reject(new Error('The stack did not start')));
  });
  const browser = await chromium.launch();
  const errors = []; const results = [];
  const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); };
  const sql = async (text) => { const r = await fetch(info.control, { method: 'POST', body: text }); const out = await r.json(); if (!r.ok) throw new Error(out.error); return out; };
  const newPage = async ({ who, width = 375, height = 780, lang = 'uz' }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await ctx.addInitScript((l) => { if (!localStorage.getItem('app_lang')) localStorage.setItem('app_lang', JSON.stringify(l)); }, lang);
    const page = await ctx.newPage(); page.setDefaultTimeout(15_000);
    page.on('pageerror', (e) => errors.push(`${who}: ${e}`));
    return page;
  };
  const signIn = async (key, options = {}) => {
    const page = await newPage({ who: `${key} ${options.lang || 'uz'}`, ...options });
    await page.goto(`${info.web}/login`);
    await page.fill('input[type=email]', `${key}@test.local`); await page.fill('input[type=password]', info.password); await page.keyboard.press('Enter');
    await page.waitForURL((u) => !u.pathname.includes('login'));
    return page;
  };
  const finish = async () => {
    check('no script errors', errors.length === 0, errors.slice(0, 5));
    await browser.close();
    stack.removeAllListeners('exit');
    const gone = new Promise((r) => { stack.on('exit', r); setTimeout(r, 8000); });
    stack.kill('SIGTERM'); await gone;
    console.log(`${results.filter(Boolean).length} of ${results.length} checks passed`);
    process.exit(results.every(Boolean) ? 0 : 1);
  };
  return { base: info.web, students: info.students, browser, check, sql, newPage, signIn, finish };
}
export const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
