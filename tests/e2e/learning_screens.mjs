// Every learning screen for each of the ten students at seven widths, in both languages: nothing
// scrolls sideways, no error state, no leftover values (undefined, NaN) and no script errors.
//
//   POSTGREST_BIN=/path/to/postgrest node tests/e2e/learning_screens.mjs [OUT_DIR]
//   ONLY_LANG=uz (or ru): half of it, to run both halves at once on different ports
import fs from 'node:fs';
import path from 'node:path';
import { openLearning, sideways } from '../support/browser.mjs';

const OUT = process.argv[2]; if (OUT) fs.mkdirSync(OUT, { recursive: true });
const WIDTHS = [320, 375, 390, 430, 768, 1024, 1440];
const ROUTES = ['dashboard', 'practice', 'mistakes', 'bookmarks', 'progress', 'points', 'plan', 'results', 'mocks', 'profile', 'pricing', 'onboarding?edit=1'];
const app = await openLearning({ webPort: process.env.WEB_PORT || 5186, controlPort: process.env.CONTROL_PORT || 5286 });

async function visit(key, lang) {
  const page = await app.signIn(key, { lang }); const bad = [];
  for (const route of ROUTES) {
    await page.setViewportSize({ width: 375, height: 780 });
    await page.goto(`${app.base}/${route}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForFunction(() => !document.querySelector('.skeleton, [aria-busy="true"]'), null, { timeout: 8000 }).catch(() => bad.push(`${route}: still loading`));
    const text = await page.locator('body').innerText();
    if (/undefined|NaN|\[object|\bnull\b|Infinity/.test(text)) bad.push(`${route}: ${text.match(/.{0,30}(undefined|NaN|\[object|\bnull\b|Infinity).{0,20}/)[0]}`);
    if (await page.locator('.state--error, .notice--error').count()) bad.push(`${route}: shows an error`);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const over = await sideways(page);
      if (over > 0) bad.push(`${route} at ${width}: ${over}px wider`);
      if (OUT && (width === 375 || width === 1440)) await page.screenshot({ path: path.join(OUT, `${key}-${lang}-${route.split('?')[0]}-${width}.png`), fullPage: true });
    }
  }
  app.check(`${key} (${lang}): ${ROUTES.length} screens at ${WIDTHS.length} widths`, bad.length === 0, bad);
  await page.context().close();
}
const jobs = Object.keys(app.students).flatMap((key, i) => (i % 2 ? [[key, 'uz'], [key, 'ru']] : [[key, 'ru'], [key, 'uz']]))
  .filter(([, lang]) => !process.env.ONLY_LANG || lang === process.env.ONLY_LANG);
await Promise.all([1, 2, 3, 4].map(async () => { while (jobs.length) { const [key, lang] = jobs.shift(); try { await visit(key, lang); } catch (err) { app.check(`${key} (${lang})`, false, String(err)); } } }));
await app.finish();
