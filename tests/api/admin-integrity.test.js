// Route tests for the admin content integrity fixes (audit P0): approved questions only,
// the PDF link, and the import endpoints' failure handling. Supabase and Gemini are fakes;
// the SQL runs on real PostgreSQL in tests/db/admin_integrity.test.js and the storage
// policy is checked in the same file.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fakeSupabase.js';
import { makeExamRpcs, addSession as addSessionTo, iso, now } from './examRpcFake.js';
import { parsePdfRef } from '../../lib/examPdf.js';
import { askGeminiAboutImage } from '../../lib/geminiRequest.js';

const T = 'aaaaaaaa-0000-4000-8000-000000000011';
const T_PDF = 'aaaaaaaa-0000-4000-8000-000000000012';
const USERS = {
  amina: { id: 'u-amina', email: 'amina@example.com' },
  bek: { id: 'u-bek', email: 'bek@example.com' },
  admin: { id: 'u-admin', email: 'admin@example.com' },
};
let fake; let baseUrl; let server; let geminiReplies = [];
const realFetch = globalThis.fetch;

const q = (id, n, status, extra = {}) => ({ id, test_id: T, order_num: n, text: id, question_type: 'mcq', options: ['a', 'b'], correct_option_index: 0, points: 1, status, ...extra });
const addSession = (user, testId, extra) => addSessionTo(fake, USERS[user].id, testId, extra);
const setStatus = (id, status) => { fake.tables.questions.find((x) => x.id === id).status = status; };
const declare = (n) => { fake.tables.mock_tests[0].question_count = n; };

async function call(path, { user, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (user) headers.Authorization = `Bearer token-${USERS[user].id}`;
  const res = await realFetch(baseUrl + path, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json, headers: res.headers };
}
const start = (user = 'amina', testId = T) => call('/api/start-exam', { user, body: { testId } });
const load = (sessionId, user = 'amina') => call('/api/get-exam-questions', { user, body: { sessionId } });
const ids = (r) => r.body.questions.map((x) => x.id);

before(async () => {
  fake = await createFakeSupabase({
    users: Object.fromEntries(Object.values(USERS).map((u) => [`token-${u.id}`, { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: '2026-01-01T00:00:00Z' }])),
    rpc: makeExamRpcs(),
  });
  Object.assign(process.env, {
    VITE_SUPABASE_URL: fake.url, VITE_SUPABASE_PUBLISHABLE_KEY: 'anon-key', SUPABASE_SECRET_KEY: 'service-key', NODE_ENV: 'production', GEMINI_API_KEY: 'test',
  });
  delete process.env.REDIS_URL;
  globalThis.fetch = async (url, options) => {
    if (!String(url).includes('generativelanguage')) return realFetch(url, options);
    const r = geminiReplies.shift() || { status: 400 };
    return new Response(JSON.stringify(r.status ? { error: {} } : { candidates: [{ content: { parts: [{ text: r.text }] } }] }), { status: r.status || 200 });
  };
  const { default: app } = await import('../../server.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  globalThis.fetch = realFetch;
  await new Promise((r) => { server.close(r); });
  await fake.close();
});
beforeEach(() => {
  geminiReplies = [];
  fake.files = new Set(['exam-pdfs/tests/paper.pdf']);
  fake.tables.profiles = Object.values(USERS).map((u) => ({ id: u.id, email: u.email, role: u.id === 'u-admin' ? 'admin' : 'user', subscription_tier: 'free', subscription_until: null, is_suspended: false }));
  fake.tables.mock_tests = [
    { id: T, title: 'M', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60, question_count: 2, scoring_config: {}, pdf_url: null },
    { id: T_PDF, title: 'P', exam_system: 'alevel', is_hidden: false, is_premium: true, duration_minutes: 60, question_count: 1, scoring_config: {}, pdf_url: 'exam-pdfs/tests/paper.pdf' },
  ];
  fake.tables.questions = [q('ok1', 1, 'published'), q('ok2', 2, 'approved'), q('wait', 3, 'pending_review'),
    { ...q('p1', 1, 'published'), test_id: T_PDF }];
  for (const t of ['test_sessions', 'attempts', 'session_questions', 'exam_session_answers']) fake.tables[t] = [];
});

describe('P0-1: approved questions only', () => {
  test('delivery, autosave, grading and review all use the approved questions', async () => {
    const { sessionId } = (await start()).body;
    const loaded = await load(sessionId);
    assert.deepEqual(ids(loaded), ['ok1', 'ok2']);
    assert.equal(loaded.body.declaredCount, 2);
    const refused = await call('/api/exam/save', { user: 'amina', body: { sessionId, items: [{ questionId: 'wait', answer: 0, seq: 1 }] } });
    assert.equal(refused.status, 400);
    const r = await call('/api/submit-exam', { user: 'amina', body: { sessionId, answers: { ok1: 0, ok2: 0, wait: 0 } } });
    assert.equal(r.status, 200);
    assert.equal(r.body.maxScore, 2);
    assert.equal(r.body.score, 2);
    assert.deepEqual(fake.tables.attempts.map((a) => a.question_id), ['ok1', 'ok2']);
    const review = await call('/api/exam/review', { user: 'amina', body: { sessionId } });
    assert.deepEqual(review.body.gradedQuestions.map((x) => x.id), ['ok1', 'ok2']);
  });

  test('an exam that approval leaves short is refused, not served incomplete', async () => {
    declare(3);
    const r = await start();
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'test_not_ready');
    assert.equal(fake.tables.test_sessions.length, 0);
  });

  test('approving or withdrawing questions does not change an exam under way', async () => {
    const { sessionId } = (await start()).body;
    setStatus('wait', 'published');
    setStatus('ok2', 'draft');
    assert.deepEqual(ids(await load(sessionId)), ['ok1', 'ok2']);
    const r = await call('/api/submit-exam', { user: 'amina', body: { sessionId, answers: { ok1: 0, ok2: 0 } } });
    assert.equal(r.body.score, 2);
  });

  test('a finished exam keeps the questions it had, approved or not', async () => {
    const sid = addSession('amina', T, { status: 'completed', completed_at: iso(now()), score: 1, question_total: 1 });
    fake.tables.attempts.push({ session_id: sid, user_id: 'u-amina', test_id: T, question_id: 'wait', user_answer: '0', is_correct: true, points_earned: 1, created_at: iso(now()) });
    const r = await call('/api/exam/review', { user: 'amina', body: { sessionId: sid } });
    assert.deepEqual(r.body.gradedQuestions.map((x) => x.id), ['wait']);
    assert.equal(r.body.score, 1);
  });

  test('a legacy session without a list (from before 011): approved questions, and an incomplete exam is still refused', async () => {
    const sid = addSession('amina', T);
    assert.deepEqual(ids(await load(sid)), ['ok1', 'ok2']);
    declare(3);
    assert.equal((await load(sid)).body.code, 'test_not_ready');
    // Already answered before the update: the student keeps that question.
    fake.tables.exam_session_answers.push({ session_id: sid, question_id: 'wait', user_id: 'u-amina', answer: 0, flagged: false, time_spent_ms: 0, client_seq: 1 });
    assert.deepEqual(ids(await load(sid)), ['ok1', 'ok2', 'wait']);
  });

  test('a short exam and an exam with no questions are refused', async () => {
    fake.tables.questions = [q('ok1', 1, 'published')];
    declare(90);
    const r = await start();
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'test_not_ready');
    fake.tables.questions = [];
    assert.equal((await start()).body.code, 'test_not_ready');
    assert.equal((await load(addSession('amina', T))).body.code, 'test_not_ready');
    assert.equal(fake.tables.test_sessions.length, 1);
  });
});

describe('P0-5: exam PDF link', () => {
  const pdf = (sessionId, user) => call('/api/exam/pdf', { user, body: { sessionId } });

  test('only the owner of a running session gets a link, and it expires', async () => {
    const sid = addSession('amina', T_PDF);
    const r = await pdf(sid, 'amina');
    assert.equal(r.status, 200);
    assert.match(r.body.url, /\/object\/sign\/exam-pdfs\/tests\/paper\.pdf\?token=signed-60$/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal((await pdf(sid)).status, 401);
    assert.equal((await pdf(sid, 'bek')).status, 404);
    assert.equal((await pdf('bbbbbbbb-0000-4000-8000-000000000099', 'amina')).status, 404);
  });

  test('a free account cannot start the premium exam, so it has no session to ask with', async () => {
    assert.equal((await start('bek', T_PDF)).status, 403);
    assert.equal(fake.tables.test_sessions.length, 0);
  });

  test('refused when finished, expired or paused', async () => {
    assert.equal((await pdf(addSession('amina', T_PDF, { status: 'completed' }), 'amina')).body.code, 'closed');
    assert.equal((await pdf(addSession('amina', T_PDF, { expires_at: iso(now() - 1000) }), 'amina')).body.code, 'expired');
    assert.equal((await pdf(addSession('amina', T_PDF, { paused_at: iso(now()) }), 'amina')).body.code, 'paused');
  });

  test('only storage objects of this project are signed', () => {
    const own = 'https://proj.supabase.co';
    const pub = `${own}/storage/v1/object/public`;
    assert.deepEqual(parsePdfRef('exam-pdfs/a/b.pdf', own), { bucket: 'exam-pdfs', path: 'a/b.pdf' });
    assert.deepEqual(parsePdfRef(`${pub}/question-images/test-pdfs/x%20y.pdf`, own), { bucket: 'question-images', path: 'test-pdfs/x y.pdf' });
    for (const bad of [null, '', 'avatars/x.pdf', 'exam-pdfs/', 'exam-pdfs/../avatars/x', `${pub}/avatars/x.pdf`,
      'https://evil.example/storage/v1/object/public/question-images/x.pdf', `${own}/rest/v1/questions`, `${pub}/question-images/%2e%2e/x`]) {
      assert.equal(parsePdfRef(bad, own), null, String(bad));
    }
  });
});

describe('P0-6: import endpoints', () => {
  const detect = () => call('/api/detect-boxes', { user: 'admin', body: { pageBase64: 'x' } });

  test('an unreadable reply is an error, not an empty page', async () => {
    geminiReplies = [{ text: 'Sorry, I cannot do that' }];
    const r = await detect();
    assert.equal(r.status, 502);
    assert.equal(r.body.code, 'ai_bad_reply');
    geminiReplies = [{ text: '[]' }];
    assert.deepEqual((await detect()).body, { boxes: [] });
  });

  test('retries stop before the 60 s platform limit and say when to come back', async () => {
    let clock = 0;
    let calls = 0;
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...a) => { clock += ms; return realTimeout(fn, 0, ...a); };
    try {
      await assert.rejects(
        askGeminiAboutImage({ apiKey: 'k', prompt: 'p', imageBase64: 'x', now: () => clock, fetchImpl: async () => { calls += 1; return new Response('{}', { status: 429 }); } }),
        (e) => e.status === 503 && e.code === 'ai_busy' && e.retryAfter === 30,
      );
    } finally { globalThis.setTimeout = realTimeout; }
    assert.ok(calls >= 3 && clock < 55_000, `${calls} calls in ${clock} ms`);
  });

  test('a refused request is not retried', async () => {
    let calls = 0;
    await assert.rejects(
      askGeminiAboutImage({ apiKey: 'k', prompt: 'p', imageBase64: 'x', fetchImpl: async () => { calls += 1; return new Response('{}', { status: 400 }); } }),
      (e) => e.code === 'ai_refused',
    );
    assert.equal(calls, 1);
  });
});
