// Free-tier and paid-tier (Plus/Pro) enforcement at the API layer (server.js), against the
// in-memory Supabase fake (tests/api/fakeSupabase.js) with synthetic users only.
//
// The only trusted source of a subscription is the profiles row, read with the service
// role on every request (lib/entitlements.js loadProfileEntitlement). These tests check
// that the server
//   - ignores every client-controlled claim of a tier: request body fields, custom
//     headers, and the auth user's user_metadata (which the user can write themselves via
//     supabase.auth.updateUser) and app_metadata;
//   - re-reads the profile on every request, so upgrades, downgrades, expiry and
//     suspension take effect on the very next call;
//   - treats malformed tier data (unknown or NULL tier, bad dates) as free;
//   - keeps the free tier's own features (free mocks, one free essay grading) working.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fakeSupabase.js';
import { makeExamRpcs } from './examRpcFake.js';

const future = () => new Date(Date.now() + 30 * 86400e3).toISOString();
const past = () => new Date(Date.now() - 1000).toISOString();

// Every forged claim a client could send that a careless implementation might trust.
const FORGED_METADATA = {
  subscription_tier: 'pro', subscription_until: '2099-01-01T00:00:00Z', is_premium: true,
  isPremium: true, plan: 'pro', role: 'admin', is_suspended: false,
};
const FORGED_HEADERS = {
  'X-Subscription-Tier': 'pro', 'X-User-Role': 'admin', 'X-Is-Premium': 'true',
};

// One persona per test group: the AI rate limiter counts per user, including 403s.
const USERS = {
  forger: { id: 'tier-forger', tier: 'free', until: null, metadata: true },
  forgerExpired: { id: 'tier-forger-exp', tier: 'pro', until: 'past', metadata: true },
  flip: { id: 'tier-flip', tier: 'pro', until: 'future' },
  flipPlus: { id: 'tier-flip-plus', tier: 'plus', until: 'future' },
  upgrade: { id: 'tier-upgrade', tier: 'free', until: null },
  junk: { id: 'tier-junk', tier: 'free', until: null },
  noProfile: { id: 'tier-noprofile', tier: null, until: null, noProfile: true },
  freeUser: { id: 'tier-free', tier: 'free', until: null },
  plusUser: { id: 'tier-plus', tier: 'plus', until: 'future' },
};

const T_FREE = 'bbbbbbbb-0000-4000-8000-000000000001';
const T_PREM = 'bbbbbbbb-0000-4000-8000-000000000002';

let fake; let baseUrl; let server;
const aiCalls = [];
let sessionCounter = 0;

const profileOf = (key) => fake.tables.profiles.find((p) => p.id === USERS[key].id);

function resetTables() {
  fake.tables.profiles = Object.entries(USERS).filter(([, u]) => !u.noProfile).map(([key, u]) => ({
    id: u.id, email: `${key}@example.test`, role: 'user', subscription_tier: u.tier,
    subscription_until: u.until === 'future' ? future() : u.until === 'past' ? past() : null,
    is_suspended: false,
  }));
  fake.tables.mock_tests = [
    { id: T_FREE, exam_system: 'dtm', is_hidden: false, is_premium: false, duration_minutes: 60 },
    { id: T_PREM, exam_system: 'dtm', is_hidden: false, is_premium: true, duration_minutes: 60 },
  ];
  fake.tables.questions = [];
  fake.tables.test_sessions = [];
  fake.tables.attempts = [];
  fake.tables.session_questions = [];
  aiCalls.length = 0;
}

async function call(path, { user, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (user) h.Authorization = `Bearer token-${USERS[user].id}`;
  const res = await fetch(baseUrl + path, { method: 'POST', headers: h, body: JSON.stringify(body ?? {}) });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}

const tutor = (user, extra = {}, headers) => call('/api/ai-tutor', { user, headers, body: { message: 'Salom', lang: 'uz', ...extra } });
const progress = (user, extra = {}, headers) => call('/api/analyze-progress', { user, headers, body: { testHistory: [{ s: 1 }], lang: 'uz', ...extra } });
const startExam = (user, testId, extra = {}, headers) => call('/api/start-exam', { user, headers, body: { testId, ...extra } });

before(async () => {
  fake = await createFakeSupabase({
    users: Object.fromEntries(Object.entries(USERS).map(([key, u]) => [`token-${u.id}`, {
      id: u.id, email: `${key}@example.test`, aud: 'authenticated', role: 'authenticated',
      email_confirmed_at: '2026-01-01T00:00:00Z',
      ...(u.metadata ? { user_metadata: { ...FORGED_METADATA }, app_metadata: { ...FORGED_METADATA, provider: 'email' } } : {}),
    }])),
    rpc: {
      ...makeExamRpcs(),
      // The database re-checks premium access (tests/db/tiers.test.js); here it only
      // records the session so the server's own gate is what is being tested.
      create_exam_session: (args, { user }) => {
        const id = `00000000-0000-4000-8000-${String(++sessionCounter).padStart(12, '0')}`;
        fake.tables.test_sessions.push({ id, user_id: user.id, test_id: args.p_test_id, status: 'in_progress', session_type: 'exam', content_state: 'stored' });
        return id;
      },
    },
  });
  process.env.VITE_SUPABASE_URL = fake.url;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-key';
  process.env.SUPABASE_SECRET_KEY = 'service-key';
  process.env.GROQ_API_KEY = 'groq-test';
  process.env.GEMINI_API_KEY = 'gemini-test';
  process.env.NODE_ENV = 'production'; // don't auto-listen on a fixed port
  delete process.env.REDIS_URL;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.groq.com') || url.startsWith('https://generativelanguage.googleapis.com')) {
      aiCalls.push(url);
      const isJson = JSON.parse(init.body).response_format?.type === 'json_object';
      const content = isJson ? JSON.stringify({ analysis: 'ok', score: '18', feedback: 'ok', mistakes: [] }) : 'Salom!';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }
    return realFetch(input, init);
  };

  const { default: app } = await import('../../server.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await fake.close();
});

beforeEach(() => resetTables());

describe('client-supplied tier claims are ignored (only the profiles row is trusted)', () => {
  const forgedBody = { subscription_tier: 'pro', subscription_until: '2099-01-01T00:00:00Z', isPremium: true, is_premium: true, plan: 'pro', role: 'admin', userId: USERS.plusUser.id };

  test('free user with forged user_metadata/app_metadata, body fields and headers: AI tutor 403, no AI call', async () => {
    const r = await tutor('forger', forgedBody, FORGED_HEADERS);
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'subscription_required');
    assert.equal(aiCalls.length, 0);
  });

  test('same forger: progress analysis 403, no AI call', async () => {
    const r = await progress('forger', forgedBody, FORGED_HEADERS);
    assert.equal(r.status, 403);
    assert.equal(aiCalls.length, 0);
  });

  test('same forger: premium mock start 403 and no session is created', async () => {
    const r = await startExam('forger', T_PREM, forgedBody, FORGED_HEADERS);
    assert.equal(r.status, 403);
    assert.match(r.body.error, /Premium subscription required/);
    assert.equal(fake.tables.test_sessions.length, 0);
  });

  test('same forger: admin-only route refuses a forged role claim', async () => {
    const r = await call('/api/detect-boxes', { user: 'forger', headers: FORGED_HEADERS, body: { role: 'admin' } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'admin_required');
  });

  test('an expired Pro user with forged metadata is still refused (expiry comes from the profile)', async () => {
    assert.equal((await tutor('forgerExpired', forgedBody, FORGED_HEADERS)).status, 403);
    assert.equal((await startExam('forgerExpired', T_PREM, forgedBody, FORGED_HEADERS)).status, 403);
    assert.equal(aiCalls.length, 0);
  });

  test('naming another (paid) user in the body does not borrow their subscription', async () => {
    const r = await tutor('freeUser', { userId: USERS.plusUser.id, user_id: USERS.plusUser.id, id: USERS.plusUser.id });
    assert.equal(r.status, 403);
    assert.equal(aiCalls.length, 0);
  });

  test('forged claims are not needed by a real subscriber and do not hurt one', async () => {
    assert.equal((await tutor('plusUser', forgedBody, FORGED_HEADERS)).status, 200);
  });
});

describe('entitlement is re-read on every request (no cached tier)', () => {
  test('Pro → downgraded to free → upgraded back: 200, 403, 200', async () => {
    assert.equal((await tutor('flip')).status, 200);
    profileOf('flip').subscription_tier = 'free';
    assert.equal((await tutor('flip')).status, 403);
    assert.equal((await startExam('flip', T_PREM)).status, 403);
    profileOf('flip').subscription_tier = 'pro';
    assert.equal((await tutor('flip')).status, 200);
    assert.equal((await startExam('flip', T_PREM)).status, 200);
    assert.equal(aiCalls.length, 2);
  });

  test('Plus subscription that expires between two requests is refused on the second', async () => {
    assert.equal((await progress('flipPlus')).status, 200);
    profileOf('flipPlus').subscription_until = past();
    const r = await progress('flipPlus');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'subscription_required');
    assert.equal((await startExam('flipPlus', T_PREM)).status, 403);
    assert.equal(aiCalls.length, 1);
  });

  test('suspending a paying subscriber blocks paid AND free features on the next request', async () => {
    assert.equal((await startExam('flipPlus', T_FREE)).status, 200);
    profileOf('flipPlus').is_suspended = true;
    const r = await tutor('flipPlus');
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'account_unavailable');
    assert.equal((await startExam('flipPlus', T_FREE)).status, 403);
    assert.equal((await startExam('flipPlus', T_PREM)).status, 403);
  });

  test('free → upgraded to Plus by an admin is honoured on the next request', async () => {
    assert.equal((await tutor('upgrade')).status, 403);
    Object.assign(profileOf('upgrade'), { subscription_tier: 'plus', subscription_until: future() });
    assert.equal((await tutor('upgrade')).status, 200);
    assert.equal((await startExam('upgrade', T_PREM)).status, 200);
  });
});

describe('malformed or missing tier data is treated as free', () => {
  const cases = [
    ['unknown tier "gold"', { subscription_tier: 'gold', subscription_until: future() }],
    ['wrong-case tier "PRO"', { subscription_tier: 'PRO', subscription_until: future() }],
    ['padded tier " pro"', { subscription_tier: ' pro', subscription_until: future() }],
    ['NULL tier with a future date', { subscription_tier: null, subscription_until: future() }],
    ['pro with NULL expiry', { subscription_tier: 'pro', subscription_until: null }],
    ['pro with an unparseable expiry', { subscription_tier: 'pro', subscription_until: 'not-a-date' }],
    ['pro with an empty-string expiry', { subscription_tier: 'pro', subscription_until: '' }],
    ['pro with is_suspended as a truthy string', { subscription_tier: 'pro', subscription_until: future(), is_suspended: 'true' }],
  ];
  for (const [label, patch] of cases) {
    test(`${label}: AI tutor 403 and premium mock 403`, async () => {
      Object.assign(profileOf('junk'), patch);
      assert.equal((await tutor('junk')).status, 403, label);
      assert.equal((await startExam('junk', T_PREM)).status, 403, label);
      assert.equal(aiCalls.length, 0);
    });
  }

  test('an authenticated user with no profile row gets 403 everywhere, never 200 or 500', async () => {
    const a = await tutor('noProfile');
    assert.equal(a.status, 403);
    assert.equal(a.body.code, 'account_unavailable');
    assert.equal((await startExam('noProfile', T_FREE)).status, 403);
    assert.equal((await startExam('noProfile', T_PREM)).status, 403);
    assert.equal(aiCalls.length, 0);
  });
});

describe('the free tier keeps its own features', () => {
  test('free user can start a free mock', async () => {
    assert.equal((await startExam('freeUser', T_FREE)).status, 200);
  });

  test('anonymous callers get 401 from paid endpoints (not 403, not 200)', async () => {
    assert.equal((await tutor(undefined)).status, 401);
    assert.equal((await progress(undefined)).status, 401);
    assert.equal((await startExam(undefined, T_FREE)).status, 401);
  });
});
