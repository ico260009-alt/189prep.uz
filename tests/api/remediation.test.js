// Route-level regression tests for the security remediation (docs/security-remediation/).
// Each case names the audit finding it guards. They run server.js against the in-memory
// Supabase fake (tests/api/fakeSupabase.js); the database side of the same properties
// (seal predicates, the atomic essay claim, row locks) is tested against real Postgres in
// tests/db/remediation.test.js.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createFakeSupabase } from './fakeSupabase.js';
import { makeExamRpcs } from './examRpcFake.js';
import { computeTelegramHash } from '../../lib/telegramAuth.js';

const future = () => new Date(Date.now() + 30 * 86400e3).toISOString();
const BOT_TOKEN = '123456:TEST';

const USERS = {
  free: { id: 'u-free', email: 'free@example.com', tier: 'free' },
  free2: { id: 'u-free2', email: 'free2@example.com', tier: 'free' },
  pro: { id: 'u-pro', email: 'pro@example.com', tier: 'pro', paid: true },
  admin: { id: 'u-admin', email: 'admin@example.com', tier: 'free', role: 'admin' },
  suspendedAdmin: { id: 'u-sadmin', email: 'sadmin@example.com', tier: 'free', role: 'admin', suspended: true },
  suspended: { id: 'u-susp', email: 'susp@example.com', tier: 'pro', paid: true, suspended: true },
};

const T_ESSAY = 'aaaaaaaa-0000-4000-8000-0000000000e1';
const T_SEALED = 'aaaaaaaa-0000-4000-8000-0000000000s1'.replace('s', 'b');
const T_OPEN = 'aaaaaaaa-0000-4000-8000-0000000000c1';
const Q_ESSAY = 'bbbbbbbb-0000-4000-8000-0000000000e2';
const Q_SEALED = 'bbbbbbbb-0000-4000-8000-0000000000b1';
const Q_OPEN = 'bbbbbbbb-0000-4000-8000-0000000000c1';
const SID = 'cccccccc-0000-4000-8000-000000000001';

let fake; let baseUrl; let server;
const aiCalls = [];
let groqMode = 'ok';
const logs = [];

function resetTables() {
  fake.tables.profiles = Object.values(USERS).map((u) => ({
    id: u.id, email: u.email, role: u.role || 'user', subscription_tier: u.tier,
    subscription_until: u.paid ? future() : null, is_suspended: !!u.suspended,
  }));
  fake.tables.mock_tests = [
    { id: T_ESSAY, exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60 },
    { id: T_SEALED, exam_system: 'dtm', is_hidden: false, is_premium: false, duration_minutes: 60 },
    { id: T_OPEN, exam_system: 'dtm', is_hidden: false, is_premium: false, duration_minutes: 60 },
  ];
  fake.tables.questions = [
    { id: Q_ESSAY, test_id: T_ESSAY, order_num: 1, status: 'published', text: 'Ona tilim haqida esse yozing', question_type: 'essay', points: 0 },
    { id: Q_SEALED, test_id: T_SEALED, order_num: 1, status: 'published', text: 'S', question_type: 'mcq', options: ['a', 'b'], correct_option_index: 1, points: 1, explanation_uz: 'sir' },
    { id: Q_OPEN, test_id: T_OPEN, order_num: 1, text: 'O', question_type: 'mcq', options: ['a', 'b'], correct_option_index: 0, points: 1, explanation_uz: 'ochiq', status: 'published' },
  ];
  fake.tables.test_sessions = [];
  fake.tables.attempts = [];
  fake.tables.session_questions = [];
  fake.tables.login_logs = [];
  fake.tables.free_essay_gradings = [];
  fake.tables.essay_results = [];
  fake.onAdminCreateUser = null;
  aiCalls.length = 0;
  logs.length = 0;
  groqMode = 'ok';
  fake.rpc.claim_free_essay_grading = claimEssayRpc;
  fake.rpc.complete_free_essay_grading = (a, { db }) => {
    const r = db.tables.free_essay_gradings.find((x) => x.user_id === a.p_user_id && x.question_id === a.p_question_id);
    if (r) r.status = 'graded';
    return null;
  };
  fake.rpc.release_free_essay_grading = (a, { db }) => {
    db.tables.free_essay_gradings = db.tables.free_essay_gradings.filter(
      (x) => !(x.user_id === a.p_user_id && x.question_id === a.p_question_id && x.status === 'claimed'));
    return null;
  };
  fake.rpc.answer_key_locked_tests = (a) => a.p_test_ids.filter((t) => t === T_SEALED);
  const { create_exam_session: _c, answer_key_locked_tests: _l, ...examRpcs } = makeExamRpcs();
  Object.assign(fake.rpc, examRpcs);
  fake.tables.exam_session_answers = [];
  fake.rpc.check_practice_answer = (a) => ({ is_correct: a.p_user_answer === '1', attempts_left: 2, correct_answer: null });
  fake.rpc.generate_random_practice_session = () => SID;
  fake.rpc.create_practice_session = () => SID;
}

// Mirrors public.claim_free_essay_grading (migration 008): one claim per user and essay
// question, re-claimable only when a claim is stale.
function claimEssayRpc(a, { db }) {
  const rows = db.tables.free_essay_gradings;
  const row = rows.find((x) => x.user_id === a.p_user_id && x.question_id === a.p_question_id);
  if (!row) { rows.push({ user_id: a.p_user_id, question_id: a.p_question_id, status: 'claimed', claimed_at: Date.now() }); return true; }
  if (row.status === 'claimed' && Date.now() - row.claimed_at > 600e3) { row.claimed_at = Date.now(); return true; }
  return false;
}

let sessionCounter = 0;
function addSession(user, testId, extra = {}) {
  const id = `00000000-0000-4000-8000-${String(++sessionCounter).padStart(12, '0')}`;
  fake.tables.test_sessions.push({
    id, user_id: USERS[user].id, test_id: testId, status: 'in_progress', session_type: 'exam',
    expires_at: new Date(Date.now() + 3600e3).toISOString(), essay_graded_at: null, completed_at: null,
    started_at: new Date(Date.now() - 3600e3).toISOString(), content_state: 'legacy', ...extra,
  });
  return id;
}

let ipCounter = 0;
async function call(path, { user, body, raw, headers = {}, method = 'POST', ip } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || `10.9.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`, ...headers };
  if (user) h.Authorization = `Bearer token-${USERS[user].id}`;
  const res = await fetch(baseUrl + path, { method, headers: h, body: method === 'GET' ? undefined : (raw ?? JSON.stringify(body ?? {})) });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json, headers: res.headers };
}
const geminiCalls = () => aiCalls.filter((c) => c.provider === 'gemini');

before(async () => {
  fake = await createFakeSupabase({
    users: Object.fromEntries(Object.values(USERS).map((u) => [`token-${u.id}`, { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: '2026-01-01T00:00:00Z' }])),
  });
  process.env.VITE_SUPABASE_URL = fake.url;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-key';
  process.env.SUPABASE_SECRET_KEY = 'service-key';
  process.env.GROQ_API_KEY = 'groq-test';
  process.env.GEMINI_API_KEY = 'gemini-test';
  process.env.TELEGRAM_BOT_TOKEN = BOT_TOKEN;
  process.env.NODE_ENV = 'production';
  delete process.env.REDIS_URL;
  delete process.env.VERCEL;

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.groq.com')) {
      aiCalls.push({ provider: 'groq' });
      await new Promise((r) => setTimeout(r, 20));
      if (groqMode === 'fail') return new Response(JSON.stringify({ error: 'down' }), { status: 500 });
      const content = JSON.stringify({ score: '18', feedback: 'ok', mistakes: [], analysis: 'ok' });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }
    if (url.startsWith('https://generativelanguage.googleapis.com')) {
      aiCalls.push({ provider: 'gemini', url, headers: { ...(init.headers || {}) } });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '[]' }] } }] }), { status: 200 });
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

beforeEach(() => resetTables());

describe('SEC-02: AI import endpoints are admin-only', () => {
  const routes = [
    ['/api/detect-boxes', { pageBase64: 'aGVsbG8=' }],
    ['/api/parse-cropped', { imageBase64: 'aGVsbG8=' }],
    ['/parse-pdf', { pdfBase64: 'aGVsbG8=' }],
  ];
  for (const [path, body] of routes) {
    test(`${path}: anonymous request → 401, no Gemini call`, async () => {
      assert.equal((await call(path, { body })).status, 401);
      assert.equal(geminiCalls().length, 0);
    });
    for (const user of ['free', 'pro', 'suspendedAdmin']) {
      test(`${path}: ${user} → 403 admin_required, no Gemini call`, async () => {
        const r = await call(path, { user, body });
        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.equal(r.body.code, 'admin_required');
        assert.equal(geminiCalls().length, 0);
      });
    }
    test(`${path}: a large body from a non-admin is refused before it is parsed`, async () => {
      const big = JSON.stringify({ ...body, pad: 'x'.repeat(3 * 1024 * 1024) });
      const r = await call(path, { user: 'free', raw: big });
      assert.equal(r.status, 403);
    });
  }

  test('/api/detect-boxes: admin is served; the Gemini key travels in a header, not the URL (SEC-17)', async () => {
    const r = await call('/api/detect-boxes', { user: 'admin', body: { pageBase64: 'aGVsbG8=' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(geminiCalls().length, 1);
    assert.doesNotMatch(geminiCalls()[0].url, /[?&]key=/);
    assert.equal(geminiCalls()[0].headers['x-goog-api-key'], 'gemini-test');
  });

  test('/api/parse-cropped: admin is served', async () => {
    const r = await call('/api/parse-cropped', { user: 'admin', body: { imageBase64: 'aGVsbG8=' } });
    assert.notEqual(r.status, 401);
    assert.notEqual(r.status, 403);
    assert.equal(geminiCalls().length, 1);
  });

  test('admin with a missing or wrong-typed image → 400, not 500', async () => {
    assert.equal((await call('/api/detect-boxes', { user: 'admin', body: { pageBase64: 42 } })).status, 400);
    assert.equal((await call('/api/parse-cropped', { user: 'admin', body: {} })).status, 400);
    assert.equal(geminiCalls().length, 0);
  });
});

describe('SEC-03: one free essay grading per user and essay question', () => {
  const essay = (s) => ({ essay: 'x'.repeat(120), sessionId: s });

  test('a free user cannot get a second free grading by starting a new session of the same mock', async () => {
    const s1 = addSession('free', T_ESSAY);
    assert.equal((await call('/api/grade-essay', { user: 'free', body: essay(s1) })).status, 200);
    assert.deepEqual(fake.tables.essay_results.map((x) => x.session_id), [s1], 'the grade is kept with its exam');
    fake.tables.essay_results = [];
    const s2 = addSession('free', T_ESSAY);
    const r = await call('/api/grade-essay', { user: 'free', body: essay(s2) });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'essay_already_graded');
    assert.equal(aiCalls.length, 1);
  });

  test('parallel requests from one free user get exactly one grading', async () => {
    const sessions = Array.from({ length: 5 }, () => addSession('free', T_ESSAY));
    const results = await Promise.all(sessions.map((s) => call('/api/grade-essay', { user: 'free', body: essay(s) })));
    assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results.map((r) => r.status)));
    assert.equal(results.filter((r) => r.status === 403).length, 4);
    assert.equal(aiCalls.length, 1);
  });

  test('another free user still gets their own free grading', async () => {
    assert.equal((await call('/api/grade-essay', { user: 'free', body: essay(addSession('free', T_ESSAY)) })).status, 200);
    assert.equal((await call('/api/grade-essay', { user: 'free2', body: essay(addSession('free2', T_ESSAY)) })).status, 200);
  });

  test('a provider failure releases the claim, so the user is not charged for it', async () => {
    const s = addSession('free', T_ESSAY);
    groqMode = 'fail';
    assert.equal((await call('/api/grade-essay', { user: 'free', body: essay(s) })).status, 500);
    assert.equal(fake.tables.free_essay_gradings.length, 0);
    groqMode = 'ok';
    assert.equal((await call('/api/grade-essay', { user: 'free', body: essay(s) })).status, 200);
    assert.equal(fake.tables.free_essay_gradings[0].status, 'graded');
  });

  test('a session completed long ago does not unlock a free grading', async () => {
    const s = addSession('free', T_ESSAY, { status: 'completed', completed_at: new Date(Date.now() - 3600e3).toISOString() });
    assert.equal((await call('/api/grade-essay', { user: 'free', body: essay(s) })).status, 403);
    assert.equal(aiCalls.length, 0);
  });

  test('if the claim cannot be checked, grading fails closed (503) and no AI call is made', async () => {
    fake.rpc.claim_free_essay_grading = () => { throw new Error('db down'); };
    const r = await call('/api/grade-essay', { user: 'free', body: essay(addSession('free', T_ESSAY)) });
    assert.equal(r.status, 503);
    assert.equal(aiCalls.length, 0);
  });

  test('an active subscriber is not limited and does not consume the free claim', async () => {
    for (let i = 0; i < 3; i++) {
      assert.equal((await call('/api/grade-essay', { user: 'pro', body: essay(addSession('pro', T_ESSAY)) })).status, 200);
    }
    assert.equal(fake.tables.free_essay_gradings.length, 0);
  });

  test('a suspended user is refused', async () => {
    const r = await call('/api/grade-essay', { user: 'suspended', body: essay(addSession('suspended', T_ESSAY)) });
    assert.equal(r.status, 403);
    assert.equal(aiCalls.length, 0);
  });
});

describe('SEC-04: Telegram identities are canonical, and concurrent first logins work', () => {
  const payload = (id) => {
    const p = { id, first_name: 'Ali', auth_date: String(Math.floor(Date.now() / 1000)) };
    return { ...p, hash: computeTelegramHash(p, BOT_TOKEN) };
  };

  for (const id of ['0777', '00777', '+777', '7e2', '-777']) {
    test(`a correctly signed but non-canonical id "${id}" → 400, no account created`, async () => {
      const before = Object.keys(fake.users).length;
      const r = await call('/api/auth/telegram', { body: payload(id) });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(Object.keys(fake.users).length, before);
    });
  }

  test('a canonical id signs in as tg_<id>@t.me', async () => {
    const r = await call('/api/auth/telegram', { body: payload('777') });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.email, 'tg_777@t.me');
    assert.equal(r.body.user.app_metadata.telegram_id, 777);
  });

  test('when another request created the same Telegram user a moment earlier, the login succeeds (no 409)', async () => {
    const id = '4242';
    const email = `tg_${id}@t.me`;
    const password = crypto.createHmac('sha256', 'service-key').update(id).digest('hex');
    fake.onAdminCreateUser = (json) => {
      if (json.email !== email) return;
      fake.onAdminCreateUser = null;
      const user = { id: 'tg-race', aud: 'authenticated', role: 'authenticated', email, user_metadata: {}, app_metadata: { telegram_id: 4242 }, email_confirmed_at: new Date().toISOString() };
      fake.users['token-tg-race'] = user;
      fake.passwords ||= {};
      fake.passwords[email] = password;
    };
    const r = await call('/api/auth/telegram', { body: payload(id) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.id, 'tg-race');
    assert.ok(!(fake.deletedUsers || []).includes('tg-race'));
  });

  test('a confirmed account holding the address with a different password is still never taken over', async () => {
    const email = 'tg_5151@t.me';
    fake.users['token-squat'] = { id: 'squat', aud: 'authenticated', role: 'authenticated', email, user_metadata: {}, app_metadata: {}, email_confirmed_at: new Date().toISOString() };
    fake.passwords ||= {};
    fake.passwords[email] = 'attacker-chosen';
    const r = await call('/api/auth/telegram', { body: payload('5151') });
    assert.equal(r.status, 409);
    assert.ok(!(fake.deletedUsers || []).includes('squat'));
  });
});

describe('SEC-07: a suspended account cannot use exam and practice endpoints', () => {
  const cases = [
    ['/api/get-exam-questions', () => ({ sessionId: addSession('suspended', T_OPEN) })],
    ['/api/submit-exam', () => ({ sessionId: addSession('suspended', T_OPEN), answers: {} })],
    ['/api/start-practice', () => ({ subject: 'Matematika', count: 5 })],
    ['/api/check-answer', () => ({ sessionId: SID, questionId: Q_OPEN, userAnswer: '1' })],
    ['/api/grade-answer', () => ({ sessionId: addSession('suspended', T_OPEN, { status: 'completed' }), questionId: Q_OPEN, userAnswer: 'x' })],
  ];
  for (const [path, body] of cases) {
    test(`${path}: suspended → 403 account_unavailable`, async () => {
      const r = await call(path, { user: 'suspended', body: body() });
      assert.equal(r.status, 403, JSON.stringify(r.body));
      assert.equal(r.body.code, 'account_unavailable');
    });
  }

  test('an active user still gets past the suspension check on the same routes', async () => {
    const r = await call('/api/start-practice', { user: 'pro', body: { subject: 'Matematika', count: 5 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});

describe('SEC-18: /api/check-answer validates its input', () => {
  const good = { sessionId: SID, questionId: Q_OPEN, userAnswer: '1' };
  const bad = [
    ['malformed sessionId', { ...good, sessionId: 'not-a-uuid' }],
    ['malformed questionId', { ...good, questionId: "1' OR 1=1" }],
    ['null answer', { ...good, userAnswer: null }],
    ['empty answer', { ...good, userAnswer: '' }],
    ['blank answer', { ...good, userAnswer: '   ' }],
    ['object answer', { ...good, userAnswer: { $ne: 1 } }],
    ['array answer', { ...good, userAnswer: ['1'] }],
    ['negative index', { ...good, userAnswer: -1 }],
    ['oversized answer', { ...good, userAnswer: 'a'.repeat(2001) }],
  ];
  for (const [name, body] of bad) {
    test(`${name} → 400 and the database is not called`, async () => {
      let called = false;
      fake.rpc.check_practice_answer = () => { called = true; return {}; };
      const r = await call('/api/check-answer', { user: 'free', body });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(called, false);
    });
  }

  test('a valid answer is checked, trimmed, and numbers are accepted', async () => {
    const seen = [];
    fake.rpc.check_practice_answer = (a) => { seen.push(a.p_user_answer); return { is_correct: true }; };
    assert.equal((await call('/api/check-answer', { user: 'free', body: { ...good, userAnswer: ' 1 ' } })).status, 200);
    assert.equal((await call('/api/check-answer', { user: 'free', body: { ...good, userAnswer: 1 } })).status, 200);
    assert.deepEqual(seen, ['1', '1']);
  });

  const mapped = [
    ['Question is locked until its exam is over', 403, 'answer_locked'],
    ['Account suspended', 403, 'account_unavailable'],
    ['Maximum attempts reached', 429],
    ['Question already answered', 429],
    ['Question not found in session', 404],
    ['Answer is required', 400],
    ['Invalid or expired or unauthorized session', 403],
    ['relation "secret_table" does not exist', 500],
  ];
  for (const [dbMessage, status, code] of mapped) {
    test(`database error "${dbMessage}" → ${status}, with a fixed message`, async () => {
      fake.rpc.check_practice_answer = () => { throw new Error(dbMessage); };
      const r = await call('/api/check-answer', { user: 'free', body: good });
      assert.equal(r.status, status);
      if (code) assert.equal(r.body.code, code);
      assert.doesNotMatch(JSON.stringify(r.body), /secret_table|relation/);
    });
  }
});

describe('SEC-18: /api/start-practice validates its input; the 200-question cap is kept', () => {
  const bad = [
    ['count above 200', { subject: 'Matematika', count: 201 }],
    ['non-integer count', { subject: 'Matematika', count: 2.5 }],
    ['string count', { subject: 'Matematika', count: 'ten' }],
    ['non-string subject', { subject: { a: 1 }, count: 5 }],
    ['oversized subject', { subject: 'x'.repeat(101), count: 5 }],
    ['unknown difficulty', { subject: 'Matematika', count: 5, difficulty: ['impossible'] }],
    ['non-array difficulty', { subject: 'Matematika', count: 5, difficulty: 'easy' }],
    ['non-UUID questionIds', { questionIds: ['1', '2'] }],
    ['more than 200 questionIds', { questionIds: Array.from({ length: 201 }, () => Q_OPEN) }],
  ];
  for (const [name, body] of bad) {
    test(`${name} → 400`, async () => {
      const r = await call('/api/start-practice', { user: 'free', body });
      assert.equal(r.status, 400, JSON.stringify(r.body));
    });
  }

  test('valid random and retry-mistakes requests are served', async () => {
    let args;
    fake.rpc.generate_random_practice_session = (a) => { args = a; return SID; };
    const r1 = await call('/api/start-practice', { user: 'free', body: { subject: 'Matematika', count: 200, difficulty: ['easy', 'hard'] } });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(args.p_limit, 200);
    const r2 = await call('/api/start-practice', { user: 'free', body: { questionIds: [Q_OPEN] } });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
  });

  test('"no matching questions" from the database is a 404, not a 500', async () => {
    fake.rpc.generate_random_practice_session = () => { throw new Error('No matching questions found'); };
    assert.equal((await call('/api/start-practice', { user: 'free', body: { subject: 'Matematika', count: 5 } })).status, 404);
  });
});

describe('SEC-01: submitted custom tests do not reveal keys of sealed exams', () => {
  function practiceWith(questionIds) {
    const sid = addSession('free', null, { session_type: 'practice', expires_at: null });
    for (const q of questionIds) fake.tables.session_questions.push({ session_id: sid, question_id: q });
    return sid;
  }

  test('keys of a sealed test are withheld; keys of an open test are kept', async () => {
    const sid = practiceWith([Q_SEALED, Q_OPEN]);
    const r = await call('/api/submit-exam', { user: 'free', body: { sessionId: sid, answers: { [Q_SEALED]: 1, [Q_OPEN]: 0 } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sealed = r.body.gradedQuestions.find((q) => q.id === Q_SEALED);
    const open = r.body.gradedQuestions.find((q) => q.id === Q_OPEN);
    for (const f of ['correct_option_index', 'correct_answer_text', 'explanation_uz', 'explanation_ru', 'correct']) {
      assert.ok(!(f in sealed), `${f} leaked`);
    }
    assert.equal(sealed.answer_locked, true);
    assert.equal(open.correct_option_index, 0);
    assert.equal(open.explanation_uz, 'ochiq');
    assert.equal(r.body.score, 2);
  });

  test('if the seal check fails, every key is withheld (fail closed)', async () => {
    fake.rpc.answer_key_locked_tests = () => { throw new Error('db down'); };
    const sid = practiceWith([Q_OPEN]);
    const r = await call('/api/submit-exam', { user: 'free', body: { sessionId: sid, answers: { [Q_OPEN]: 0 } } });
    assert.equal(r.status, 200);
    assert.ok(!('correct_option_index' in r.body.gradedQuestions[0]));
  });

  test('a user’s own submitted exam is reviewed in full', async () => {
    let called = false;
    fake.rpc.answer_key_locked_tests = () => { called = true; return [T_SEALED]; };
    const sid = addSession('free', T_SEALED);
    const r = await call('/api/submit-exam', { user: 'free', body: { sessionId: sid, answers: { [Q_SEALED]: 1 } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.gradedQuestions[0].correct_option_index, 1);
    assert.equal(called, false);
  });
});

describe('hardening', () => {
  test('SEC-09: /api/auth/log is rate limited per user', async () => {
    const statuses = [];
    for (let i = 0; i < 12; i++) statuses.push((await call('/api/auth/log', { user: 'free2', ip: '10.200.0.1' })).status);
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
    assert.equal(statuses[11], 429);
  });

  test('SEC-16: /api/health reports a database failure without its details', async () => {
    fake.failTables = new Set(['mock_tests']);
    try {
      const r = await call('/api/health', { method: 'GET' });
      assert.equal(r.status, 503);
      assert.equal(r.body.db, 'error');
      assert.ok(!('dbError' in r.body), JSON.stringify(r.body));
      assert.doesNotMatch(JSON.stringify(r.body), /XX000|10\.0\.0\.5|connect/);
    } finally {
      fake.failTables = null;
    }
  });

  test('SEC-16: a healthy database reports ok', async () => {
    const r = await call('/api/health', { method: 'GET' });
    assert.equal(r.status, 200);
    assert.equal(r.body.db, 'ok');
  });

  test('SEC-21: in production, a localhost origin gets no CORS grant', async () => {
    const r = await call('/api/health', { method: 'GET', headers: { Origin: 'http://localhost:5173' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
  });

  test('SEC-21: the production origin is still allowed', async () => {
    const r = await call('/api/health', { method: 'GET', headers: { Origin: 'https://189prep.uz' } });
    assert.equal(r.headers.get('access-control-allow-origin'), 'https://189prep.uz');
  });
});
