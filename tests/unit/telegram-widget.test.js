// Regression test: the Telegram login button was not rendered in production.
// telegram-widget.js turns data-onauth into a function with eval(); the enforced CSP
// has no 'unsafe-eval', so the widget threw and never created its iframe. The widget
// used redirect mode (data-auth-url) for a while; the page now draws its own button and
// opens Telegram's login popup (Telegram.Login.auth), with no eval. AuthPage still reads
// redirect-mode fields back, for anyone returning from that flow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { extractTelegramAuth, stripTelegramAuth, TELEGRAM_AUTH_FIELDS } from '../../src/lib/telegramAuthRedirect.js';
import { verifyTelegramPayload } from '../../lib/telegramAuth.js';

const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the login button never uses the eval-based data-onauth callback', () => {
  // The page draws its own button and calls Telegram.Login.auth (popup, result read with
  // JSON.parse from postMessage / oauth.telegram.org), so nothing goes through eval().
  const src = read('src/pages/AuthPage/TelegramButton.jsx');
  assert.doesNotMatch(src, /data-onauth/);
  assert.doesNotMatch(src, /window\.onTelegramAuth/);
  assert.doesNotMatch(src, /data-telegram-login/);   // no auto-initialised widget either
  assert.match(src, /\.auth\(\{ bot_id:/);
  // Returns from the earlier redirect mode are still read back and verified.
  assert.match(read('src/pages/AuthPage/AuthPage.jsx'), /extractTelegramAuth\(location\.search\)/);
});

test('the enforced CSP still has no unsafe-eval (the fix does not weaken it)', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const csp = vercel.headers.find((h) => h.source === '/((?!api/).*)').headers
    .find((h) => h.key === 'Content-Security-Policy').value;
  assert.doesNotMatch(csp, /'unsafe-eval'/);
});

test('extractTelegramAuth returns null for ordinary /login URLs', () => {
  assert.equal(extractTelegramAuth(''), null);
  assert.equal(extractTelegramAuth('?verified=1'), null);
  assert.equal(extractTelegramAuth('?id=1&auth_date=2'), null); // no hash
});

test('extractTelegramAuth keeps only the Telegram-signed fields', () => {
  const p = extractTelegramAuth('?verified=1&id=42&first_name=Ali%20V&username=ali&auth_date=1700000000&hash=abc&utm_source=x');
  assert.deepEqual(p, { id: '42', first_name: 'Ali V', username: 'ali', auth_date: '1700000000', hash: 'abc' });
  for (const k of Object.keys(p)) assert.ok(TELEGRAM_AUTH_FIELDS.includes(k));
});

test('stripTelegramAuth removes the Telegram fields and keeps the rest', () => {
  assert.equal(stripTelegramAuth('?id=42&hash=abc&auth_date=1'), '');
  assert.equal(stripTelegramAuth('?verified=1&id=42&hash=abc&auth_date=1'), '?verified=1');
});

test('a payload read back from the redirect URL passes server verification', () => {
  const token = 'TEST:synthetic-bot-token-not-real';
  const user = { id: 987654321, first_name: 'Test & User', username: 'synthetic_user', photo_url: 'https://t.me/i/userpic/320/x.jpg', auth_date: Math.floor(Date.now() / 1000) };
  const dcs = Object.keys(user).sort().map((k) => `${k}=${user[k]}`).join('\n');
  const hash = crypto.createHmac('sha256', crypto.createHash('sha256').update(token).digest()).update(dcs).digest('hex');
  // Build the URL the way telegram-widget.js does in data-auth-url mode.
  const query = Object.entries({ ...user, hash }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const payload = extractTelegramAuth(`?${query}`);
  assert.equal(verifyTelegramPayload(payload, token).ok, true);
  // An extra query parameter is dropped, so it cannot break the signature.
  const withExtra = extractTelegramAuth(`?verified=1&${query}`);
  assert.deepEqual(withExtra, payload);
});
