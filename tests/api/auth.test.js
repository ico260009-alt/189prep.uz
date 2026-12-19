// Route-level tests for e-mail registration (POST /api/auth/register), the Telegram
// squatter defence, the e-mail-verification guard on authenticated routes and error
// disclosure, against the in-memory Supabase fake (tests/api/fakeSupabase.js).
// The real Supabase Auth behaviour the fake models is documented next to each case.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fakeSupabase.js';
import { computeTelegramHash } from '../../lib/telegramAuth.js';

const BOT_TOKEN = '123456:TEST';
const GOOD = {
  fullName: 'Dilnoza Rahimova',
  email: 'dilnoza@example.com',
  password: 'Kitob-Daftar-2026',
  confirmPassword: 'Kitob-Daftar-2026',
  acceptTerms: true,
  acceptPrivacy: true,
};

let fake; let baseUrl; let server;
let ipCounter = 0;
const turnstileCalls = [];
let turnstileOk = true;
const logs = [];

async function call(path, { body, headers = {}, ip, token, method = 'POST' } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`, ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const payload = method === 'GET' ? undefined : (typeof body === 'string' ? body : JSON.stringify(body ?? {}));
  const res = await fetch(baseUrl + path, { method, headers: h, body: payload });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json, headers: res.headers };
}
const register = (over = {}, opts = {}) => call('/api/auth/register', { body: { ...GOOD, ...over }, ...opts });

before(async () => {
  fake = await createFakeSupabase({ users: {} });
  process.env.VITE_SUPABASE_URL = fake.url;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-key';
  process.env.SUPABASE_SECRET_KEY = 'service-key';
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  process.env.NODE_ENV = 'production';
  delete process.env.REDIS_URL;
  delete process.env.TURNSTILE_SECRET_KEY;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://challenges.cloudflare.com/turnstile/')) {
      turnstileCalls.push(Object.fromEntries(new URLSearchParams(String(init.body))));
      return new Response(JSON.stringify({ success: turnstileOk }), { status: 200 });
    }
    return realFetch(input, init);
  };
  for (const level of ['log', 'warn', 'error']) {
    const orig = console[level];
    console[level] = (...args) => { logs.push(args.map(String).join(' ')); if (process.env.DEBUG_TESTS) orig(...args); };
  }

  const { default: app } = await import('../../server.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await fake.close();
});

beforeEach(() => {
  fake.authConfig = { confirmEmail: true };
  fake.signups = [];
  fake.signupError = null;
  fake.mailsSent = 0;
  fake.logouts = 0;
  turnstileCalls.length = 0;
  turnstileOk = true;
  logs.length = 0;
  delete process.env.TURNSTILE_SECRET_KEY;
});

describe('POST /api/auth/register: success and verification policy', () => {
  test('a valid registration is created through Supabase Auth and asks to confirm the e-mail', async () => {
    const r = await register();
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.deepEqual(r.body, { status: 'check_email' });
    assert.equal(fake.signups.length, 1);
    const sent = fake.signups[0].body;
    assert.equal(sent.email, 'dilnoza@example.com');
    assert.equal(sent.password, GOOD.password);                 // handed to Supabase Auth, which hashes it
    assert.deepEqual(sent.data, { full_name: 'Dilnoza Rahimova' }); // nothing else goes into user metadata
    assert.equal(fake.mailsSent, 1);
  });

  test('the newly registered but unconfirmed account cannot sign in or use the API yet', async () => {
    await register({ email: 'unverified@example.com' });
    const user = Object.values(fake.users).find((u) => u.email === 'unverified@example.com');
    // Supabase refuses the password grant for an unconfirmed address …
    const res = await fetch(`${fake.url}/auth/v1/token?grant_type=password`, { method: 'POST', body: JSON.stringify({ email: user.email, password: GOOD.password }) });
    assert.equal((await res.json()).error_code, 'email_not_confirmed');
    // … and even with a token for it, our API refuses it (defense in depth).
    const api = await call('/api/start-exam', { token: `token-${user.id}`, body: { testId: '00000000-0000-4000-8000-000000000001' } });
    assert.equal(api.status, 403);
    assert.equal(api.body.error, 'email_not_confirmed');
  });

  test('once confirmed, the same account is accepted by authenticated routes', async () => {
    await register({ email: 'verified@example.com' });
    const user = Object.values(fake.users).find((u) => u.email === 'verified@example.com');
    user.email_confirmed_at = new Date().toISOString();
    const r = await call('/api/auth/log', { token: `token-${user.id}` });
    assert.equal(r.status, 200);
  });

  test('input is normalised before it reaches Supabase (trimmed, lower-cased e-mail; collapsed name)', async () => {
    const r = await register({ fullName: '  Ali   Valiyev ', email: '  Ali.Valiyev@Example.COM ' });
    assert.equal(r.status, 202);
    assert.equal(fake.signups[0].body.email, 'ali.valiyev@example.com');
    assert.equal(fake.signups[0].body.data.full_name, 'Ali Valiyev');
  });

  test('"Confirm email" off: no session is handed out, the new session is revoked, the user signs in on /login', async () => {
    fake.authConfig.confirmEmail = false;
    const r = await register({ email: 'instant@example.com' });
    assert.equal(r.status, 202);
    assert.deepEqual(r.body, { status: 'sign_in' });
    assert.equal(JSON.stringify(r.body).includes('access_token'), false);
    assert.equal(fake.logouts, 1);
  });
});

describe('POST /api/auth/register: account enumeration', () => {
  test('a duplicate e-mail gets exactly the same reply as a new one (confirm e-mail on)', async () => {
    const first = await register({ email: 'twice@example.com' });
    const again = await register({ email: 'TWICE@example.com', fullName: 'Someone Else' });
    assert.equal(again.status, first.status);
    assert.deepEqual(again.body, first.body);
    assert.equal(fake.mailsSent, 1);   // Supabase sends nothing for the repeat
  });

  test('a duplicate e-mail gets the same reply as a new one (confirm e-mail off)', async () => {
    fake.authConfig.confirmEmail = false;
    const first = await register({ email: 'dup-off@example.com' });
    const again = await register({ email: 'dup-off@example.com' });
    assert.equal(again.status, first.status);
    assert.deepEqual(again.body, first.body);
  });
});

describe('POST /api/auth/register: server-side validation (client checks bypassed)', () => {
  const cases = [
    ['invalid e-mail', { email: 'not-an-email' }, 'email', 'email_invalid'],
    ['e-mail with two @', { email: 'a@b@example.com' }, 'email', 'email_invalid'],
    ['internationalised/homograph e-mail', { email: 'аdmin@example.com' }, 'email', 'email_invalid'],
    ['reserved Telegram address', { email: 'tg_12345@t.me' }, 'email', 'email_reserved'],
    ['missing e-mail', { email: '' }, 'email', 'email_required'],
    ['missing name', { fullName: '   ' }, 'fullName', 'name_required'],
    ['name with a bidi override', { fullName: 'Ali\u202Enimda' }, 'fullName', 'name_invalid'],
    ['name with markup', { fullName: '<script>x</script>' }, 'fullName', 'name_invalid'],
    ['over-long name', { fullName: 'A'.repeat(81) }, 'fullName', 'name_too_long'],
    ['over-long e-mail', { email: `${'a'.repeat(60)}@${'b'.repeat(200)}.com` }, 'email', 'email_too_long'],
    ['short password', { password: 'Ab1', confirmPassword: 'Ab1' }, 'password', 'password_too_short'],
    ['password without digits', { password: 'onlyletters', confirmPassword: 'onlyletters' }, 'password', 'password_needs_mix'],
    ['common password', { password: 'password123', confirmPassword: 'password123' }, 'password', 'password_common'],
    ['password over 72 bytes', { password: `Aa1${'я'.repeat(40)}`, confirmPassword: `Aa1${'я'.repeat(40)}` }, 'password', 'password_too_long'],
    ['password containing the e-mail name', { email: 'sardorbek@example.com', password: 'sardorbek2026', confirmPassword: 'sardorbek2026' }, 'password', 'password_contains_personal'],
    ['password mismatch', { confirmPassword: 'Kitob-Daftar-2025' }, 'confirmPassword', 'password_mismatch'],
    ['terms not accepted', { acceptTerms: false }, 'acceptTerms', 'terms_required'],
    ['terms "accepted" as a string', { acceptTerms: 'true' }, 'acceptTerms', 'terms_required'],
    ['privacy not accepted', { acceptPrivacy: undefined }, 'acceptPrivacy', 'privacy_required'],
    ['wrong types', { email: ['x@example.com'], fullName: { a: 1 } }, 'email', 'email_required'],
  ];
  for (const [label, over, field, code] of cases) {
    test(`${label} → 400 ${field}:${code}, nothing sent to Supabase`, async () => {
      const r = await register(over);
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(r.body.error, 'validation_failed');
      assert.equal(r.body.fields[field], code);
      assert.equal(fake.signups.length, 0);
    });
  }

  test('an empty body reports every required field', async () => {
    const r = await call('/api/auth/register', { body: {} });
    assert.equal(r.status, 400);
    assert.deepEqual(Object.keys(r.body.fields).sort(), ['acceptPrivacy', 'acceptTerms', 'confirmPassword', 'email', 'fullName', 'password']);
  });

  test('a JSON array or malformed JSON body is rejected without a stack trace or parser message', async () => {
    assert.equal((await call('/api/auth/register', { body: [GOOD] })).status, 400);
    const bad = await call('/api/auth/register', { body: '{"email": ' });
    assert.equal(bad.status, 400);
    assert.doesNotMatch(JSON.stringify(bad.body), /at |\.js:|SyntaxError|Unexpected/);
  });

  test('a body over the 100 kB limit is refused before any processing', async () => {
    const r = await register({ fullName: 'x'.repeat(200 * 1024) });
    assert.equal(r.status, 413);
    assert.equal(fake.signups.length, 0);
  });

  test('extra fields (role, app_metadata, redirect) are ignored, not passed to Supabase', async () => {
    const r = await register({ email: 'extra@example.com', role: 'admin', subscription_tier: 'pro', app_metadata: { role: 'admin' }, data: { role: 'admin' }, emailRedirectTo: 'https://evil.example' });
    assert.equal(r.status, 202);
    const sent = fake.signups[0];
    assert.deepEqual(sent.body.data, { full_name: 'Dilnoza Rahimova' });
    assert.equal(sent.body.app_metadata, undefined);
    assert.doesNotMatch(sent.redirectTo || '', /evil/);
  });
});

describe('POST /api/auth/register: e-mail link target (open redirect)', () => {
  test('an allowed origin is used for the confirmation link', async () => {
    await register({ email: 'o1@example.com' }, { headers: { Origin: 'https://189prep.uz' } });
    assert.equal(fake.signups[0].redirectTo, 'https://189prep.uz/login?verified=1');
  });

  test('the canonical www host (where the apex redirects) gets links to itself', async () => {
    await register({ email: 'www1@example.com' }, { headers: { Origin: 'https://www.189prep.uz' } });
    assert.equal(fake.signups[0].redirectTo, 'https://www.189prep.uz/login?verified=1');
  });

  test('a forged Origin never becomes the link target; the canonical site is used', async () => {
    for (const origin of ['https://evil.example', 'https://189prep.uz.evil.example', 'https://evil-189prep.vercel.app', 'null']) {
      fake.signups = [];
      await register({ email: `o-${fake.signups.length}-${origin.length}@example.com` }, { headers: { Origin: origin } });
      assert.equal(fake.signups[0].redirectTo, 'https://189prep.uz/login?verified=1', origin);
    }
  });

  test('CORS-trusted look-alikes (any "189prep-*" Vercel project, subdomains) are not e-mail link targets', async () => {
    // Anyone can create a Vercel project called 189prep-<anything>; the confirmation link
    // carries a session, so only exactly listed origins may receive it.
    for (const origin of ['https://189prep-attacker.vercel.app', 'https://189prep-git-x-team.vercel.app', 'https://evil.189prep.uz']) {
      fake.signups = [];
      await register({ email: `look-${origin.length}-${origin.charCodeAt(16)}@example.com` }, { headers: { Origin: origin } });
      assert.equal(fake.signups[0].redirectTo, 'https://189prep.uz/login?verified=1', origin);
    }
  });
});

describe('POST /api/auth/register: Supabase errors are mapped, never echoed', () => {
  test('Supabase weak-password (leaked password protection) → field error', async () => {
    fake.signupError = { status: 422, code: 'weak_password', msg: 'Password is known to be weak and easy to guess' };
    const r = await register({ email: 'weak@example.com' });
    assert.equal(r.status, 400);
    assert.equal(r.body.fields.password, 'password_weak');
  });

  test('Supabase rate limit → 429 rate_limited', async () => {
    fake.signupError = { status: 429, code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' };
    const r = await register({ email: 'rl@example.com' });
    assert.equal(r.status, 429);
    assert.equal(r.body.error, 'rate_limited');
  });

  test('unexpected Supabase error → generic 502, internal message not exposed, password never logged', async () => {
    fake.signupError = { status: 400, code: 'unexpected_failure', msg: 'database error: relation auth.users at host db-internal-17' };
    const r = await register();
    assert.equal(r.status, 502);
    assert.deepEqual(r.body, { error: 'register_failed' });
    assert.ok(logs.length > 0);
    for (const line of logs) {
      assert.doesNotMatch(line, new RegExp(GOOD.password));
      assert.doesNotMatch(line, /dilnoza@example\.com/);
    }
  });

  test('Supabase signup disabled → 503 signup_unavailable', async () => {
    fake.signupError = { status: 422, code: 'signup_disabled', msg: 'Signups not allowed for this instance' };
    assert.equal((await register({ email: 'disabled@example.com' })).body.error, 'signup_unavailable');
  });
});

describe('POST /api/auth/register: abuse protection', () => {
  test('per-address limit: the 4th registration for one e-mail within an hour is refused', async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push((await register({ email: 'flood-target@example.com' })).status);
    assert.deepEqual(statuses, [202, 202, 202, 429]);
    assert.equal(fake.signups.length, 3);
  });

  test('per-IP limit: 20 registrations per hour from one address, then 429', async () => {
    const ip = '203.0.113.77';
    let last;
    for (let i = 0; i < 21; i++) last = await register({ email: `bulk${i}@example.com` }, { ip });
    assert.equal(last.status, 429);
    assert.equal(last.body.error, 'rate_limited');
    assert.equal(fake.signups.length, 20);
  });

  test('requests rejected by validation do not use up the IP quota', async () => {
    const ip = '203.0.113.88';
    for (let i = 0; i < 25; i++) await register({ email: 'bad' }, { ip });
    assert.equal((await register({ email: 'fine-after-typos@example.com' }, { ip })).status, 202);
  });

  test('TURNSTILE_SECRET_KEY set: a missing or failing CAPTCHA blocks signup; a valid one passes', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    assert.equal((await register({ email: 'c1@example.com' })).body.error, 'captcha_failed');
    turnstileOk = false;
    assert.equal((await register({ email: 'c2@example.com', captchaToken: 'tok.abc' })).body.error, 'captcha_failed');
    turnstileOk = true;
    const ok = await register({ email: 'c3@example.com', captchaToken: 'tok.abc' });
    assert.equal(ok.status, 202);
    assert.equal(turnstileCalls.at(-1).secret, 'turnstile-secret');
    assert.equal(fake.signups.length, 1);
    assert.equal(fake.signups[0].body.gotrue_meta_security?.captcha_token, undefined);  // not forwarded: single-use
  });

  test('failed CAPTCHAs use up the IP quota (malformed forms still do not)', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'turnstile-secret';
    turnstileOk = false;
    const ip = '203.0.113.99';
    let last;
    for (let i = 0; i < 21; i++) last = await register({ email: `cap${i}@example.com`, captchaToken: 'tok.bad' }, { ip });
    assert.equal(last.status, 429);
    assert.equal(turnstileCalls.length, 20);   // the 21st never reached Cloudflare
  });

  test('no TURNSTILE_SECRET_KEY: the token is forwarded to Supabase Auth CAPTCHA instead', async () => {
    const r = await register({ email: 'c4@example.com', captchaToken: 'tok.forward' });
    assert.equal(r.status, 202);
    assert.deepEqual(fake.signups[0].body.gotrue_meta_security, { captcha_token: 'tok.forward' });
    assert.equal(turnstileCalls.length, 0);
  });

  test('Supabase CAPTCHA rejection → captcha_failed', async () => {
    fake.signupError = { status: 400, code: 'captcha_failed', msg: 'captcha protection: request disallowed' };
    assert.equal((await register({ email: 'c5@example.com', captchaToken: 'tok.x' })).body.error, 'captcha_failed');
  });
});

describe('GET /api/auth/telegram/config (login button)', () => {
  test('returns only the public numeric bot id, never the token secret', async () => {
    const r = await call('/api/auth/telegram/config', { method: 'GET', body: undefined });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { botId: 123456 });
    assert.doesNotMatch(JSON.stringify(r.body), /TEST/);
  });

  test('a missing or malformed token gives 503, not a guess', async () => {
    const saved = process.env.TELEGRAM_BOT_TOKEN;
    try {
      for (const bad of ['', 'not-a-token', ':TEST', 'abc:TEST']) {
        process.env.TELEGRAM_BOT_TOKEN = bad;
        const r = await call('/api/auth/telegram/config', { method: 'GET', body: undefined });
        assert.equal(r.status, 503, bad);
        assert.equal(r.body.error, 'telegram_unavailable');
      }
    } finally {
      process.env.TELEGRAM_BOT_TOKEN = saved;
    }
  });
});

describe('Telegram reserved addresses (account squatting)', () => {
  const signed = (p) => ({ ...p, hash: computeTelegramHash(p, BOT_TOKEN) });
  const now = () => Math.floor(Date.now() / 1000);

  test('an unconfirmed account squatting tg_<id>@t.me is removed and the real Telegram user gets in', async () => {
    // The attacker used Supabase's public signup directly (bypassing /api/auth/register).
    fake.users['token-squatter'] = { id: 'd0000000-0000-4000-8000-00000000000a', email: 'tg_5550001@t.me', email_confirmed_at: null, app_metadata: { provider: 'email' } };
    fake.passwords = { ...(fake.passwords || {}), 'tg_5550001@t.me': 'attacker-pass' };
    fake.tables.profiles = [{ id: 'd0000000-0000-4000-8000-00000000000a', email: 'tg_5550001@t.me' }];
    const r = await call('/api/auth/telegram', { body: signed({ id: 5550001, first_name: 'Real', auth_date: now() }) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(fake.deletedUsers.includes('d0000000-0000-4000-8000-00000000000a'));
    assert.notEqual(r.body.user.id, 'd0000000-0000-4000-8000-00000000000a');
    assert.equal(r.body.user.app_metadata.telegram_id, 5550001);
  });

  test('a confirmed account on that address is never deleted; the login fails with a generic message', async () => {
    fake.users['token-confirmed'] = { id: 'd0000000-0000-4000-8000-00000000000b', email: 'tg_5550002@t.me', email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: {} };
    fake.passwords['tg_5550002@t.me'] = 'some-other-pass';
    fake.tables.profiles = [{ id: 'd0000000-0000-4000-8000-00000000000b', email: 'tg_5550002@t.me' }];
    const r = await call('/api/auth/telegram', { body: signed({ id: 5550002, first_name: 'X', auth_date: now() }) });
    assert.equal(r.status, 409);
    assert.ok(!(fake.deletedUsers || []).includes('d0000000-0000-4000-8000-00000000000b'));
    assert.doesNotMatch(JSON.stringify(r.body), /already|registered|email_exists/i);
  });

  test('new Telegram accounts are marked in app_metadata (not editable by the user)', async () => {
    const r = await call('/api/auth/telegram', { body: signed({ id: 5550003, first_name: 'N', auth_date: now() }) });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.app_metadata.telegram_id, 5550003);
  });
});

describe('authenticated routes and error disclosure', () => {
  test('missing, malformed and forged tokens are rejected', async () => {
    assert.equal((await call('/api/auth/log')).status, 401);
    assert.equal((await call('/api/auth/log', { headers: { Authorization: 'Basic abc' } })).status, 401);
    assert.equal((await call('/api/auth/log', { token: 'forged.jwt.value' })).status, 401);
  });

  test('the global error handler does not leak internal messages', async () => {
    const r = await call('/api/auth/telegram', { body: '{bad json' });
    assert.equal(r.status, 400);
    assert.doesNotMatch(JSON.stringify(r.body), /SyntaxError|position|JSON at/);
  });

  test('security headers are present on API responses', async () => {
    const r = await register({ email: 'h@example.com' });
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(r.headers.get('content-security-policy'));
  });
});
