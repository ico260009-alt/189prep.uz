// Route tests for P0.1: nothing is graded, started or shown on the basis of a failed read;
// submitting can be repeated; results use the content the student was given. Supabase is the
// in-memory fake. The SQL side runs on real PostgreSQL in tests/db/exam_content_integrity.test.js.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fakeSupabase.js';
import { makeExamRpcs, addSession as addSessionTo, iso, now } from './examRpcFake.js';

const T = 'aaaaaaaa-0000-4000-8000-000000000021';
const T2 = 'aaaaaaaa-0000-4000-8000-000000000022';
const U = 'u-amina';
let fake; let baseUrl; let server; let rpcs;

const q = (id, n, extra = {}) => ({ id, test_id: T, order_num: n, text: `text ${id}`, question_type: 'mcq', options: ['1', '2', '3', '4'], correct_option_index: 2, points: 1, status: 'published', ...extra });
const call = async (path, body) => {
  const res = await fetch(baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer token-${U}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null), retryAfter: res.headers.get('retry-after') };
};
const start = async (testId = T) => (await call('/api/start-exam', { testId })).body.sessionId;
const save = (sessionId, questionId, answer, seq) => call('/api/exam/save', { sessionId, items: [{ questionId, answer, seq }] });
const submit = (sessionId, answers = {}) => call('/api/submit-exam', { sessionId, answers });
const review = (sessionId) => call('/api/exam/review', { sessionId });
const session = (id) => fake.tables.test_sessions.find((s) => s.id === id);
const question = (id) => fake.tables.questions.find((x) => x.id === id);

before(async () => {
  rpcs = makeExamRpcs();
  fake = await createFakeSupabase({
    users: { [`token-${U}`]: { id: U, email: 'amina@example.com', aud: 'authenticated', role: 'authenticated', email_confirmed_at: '2026-01-01T00:00:00Z' } }, rpc: rpcs,
  });
  Object.assign(process.env, { VITE_SUPABASE_URL: fake.url, VITE_SUPABASE_PUBLISHABLE_KEY: 'anon-key', SUPABASE_SECRET_KEY: 'service-key', NODE_ENV: 'production' });
  delete process.env.REDIS_URL; delete process.env.GEMINI_API_KEY;
  const { default: app } = await import('../../server.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => { server.close(r); }); await fake.close(); });
beforeEach(() => {
  fake.failTables = new Set(); fake.failRpcs = new Set(); fake.papers = new Map(); fake.rpc = { ...rpcs };
  fake.tables.profiles = [{ id: U, email: 'amina@example.com', role: 'user', subscription_tier: 'free', subscription_until: null, is_suspended: false }];
  fake.tables.mock_tests = [T, T2].map((id) => ({ id, title: 'M', subject: 'Matematika', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60, question_count: 2, scoring_config: {}, pdf_url: null }));
  fake.tables.questions = [q('a', 1), q('b', 2, { points: 3 }), q('c', 1, { test_id: T2 }), q('d', 2, { test_id: T2 })];
  for (const t of ['test_sessions', 'attempts', 'session_questions', 'exam_session_answers']) fake.tables[t] = [];
});

describe('a failed read never becomes a result', () => {
  for (const [what, fails] of [
    ['saved answers', { failTables: ['exam_session_answers'] }],
    ['the stored paper', { failRpcs: ['exam_session_paper'] }],
    ['the session', { failTables: ['test_sessions'] }],
    ['the final write', { failRpcs: ['finalize_exam_session'] }],
  ]) {
    test(`submit while ${what} fails: nothing is written, and a repeat gives the full score once`, async () => {
      const sid = await start();
      await save(sid, 'a', 2, 1);
      await save(sid, 'b', 2, 1);
      for (const [k, v] of Object.entries(fails)) fake[k] = new Set(v);
      const r = await submit(sid);
      assert.deepEqual([r.status, r.body.code, r.retryAfter], [503, 'retry', '3']);
      assert.doesNotMatch(JSON.stringify(r.body), /10\.0\.0\.5/);
      fake.failTables = new Set(); fake.failRpcs = new Set();
      assert.equal(session(sid).status, 'in_progress');
      assert.equal(session(sid).score ?? null, null);
      assert.equal(fake.tables.attempts.length, 0);
      assert.equal(fake.tables.exam_session_answers.length, 2);
      const again = await submit(sid);
      assert.equal(again.status, 200);
      assert.deepEqual([again.body.score, again.body.maxScore], [4, 4]);
      const repeat = await submit(sid);
      assert.equal(repeat.body.alreadySubmitted, true);
      assert.equal(fake.tables.attempts.length, 2, 'one attempt per question');
    });
  }

  test('a session without a paper: a failed read of its test is not graded as DTM', async () => {
    const sid = addSessionTo(fake, U, T, { question_ids: ['a', 'b'] });
    fake.failTables = new Set(['mock_tests']);
    assert.deepEqual([(await submit(sid, { a: 2, b: 2 })).body.code, session(sid).status], ['retry', 'in_progress']);
    fake.failTables = new Set(['questions']);
    assert.equal((await submit(sid, { a: 2, b: 2 })).body.code, 'retry');
    fake.failTables = new Set();
    assert.equal((await submit(sid, { a: 2, b: 2 })).body.score, 4);
  });

  test('loading, reviewing and starting say "retry", never "not found" or an empty exam', async () => {
    const sid = await start();
    for (const [k, v] of [['failTables', 'exam_session_answers'], ['failRpcs', 'exam_session_paper'], ['failTables', 'test_sessions']]) {
      fake[k] = new Set([v]);
      const r = await call('/api/get-exam-questions', { sessionId: sid });
      assert.deepEqual([r.status, r.body.code], [503, 'retry'], v);
      fake[k] = new Set();
    }
    await submit(sid, { a: 2 });
    fake.failTables = new Set(['attempts']);
    assert.equal((await review(sid)).body.code, 'retry');
    fake.failTables = new Set(['mock_tests']);
    assert.equal((await call('/api/start-exam', { testId: T2 })).body.code, 'retry');
  });

  test('a new exam does not start over an expired one that could not be graded', async () => {
    const sid = await start();
    await save(sid, 'a', 2, 1);
    session(sid).expires_at = iso(now() - 300e3);
    fake.failRpcs = new Set(['exam_session_paper']);
    const r = await call('/api/start-exam', { testId: T2 });
    assert.deepEqual([r.status, r.body.code], [503, 'retry']);
    assert.equal(session(sid).status, 'in_progress', 'not abandoned');
    fake.failRpcs = new Set();
    assert.equal((await call('/api/start-exam', { testId: T2 })).status, 200);
    assert.deepEqual([session(sid).status, session(sid).score], ['completed', 1]);
  });
});

describe('answers that arrive while grading', () => {
  test('an autosave between reading and finalising is graded too', async () => {
    const sid = await start();
    await save(sid, 'a', 0, 1);
    let raced = 0;
    fake.rpc.finalize_exam_session = (args, ctx) => {
      if (raced === 0) { raced = 1; Object.assign(fake.tables.exam_session_answers[0], { answer: 2, client_seq: 2 }); }
      return rpcs.finalize_exam_session(args, ctx);
    };
    const r = await submit(sid);
    assert.equal(r.status, 200);
    assert.equal(r.body.score, 1, 'the later, correct answer counts');
    assert.equal(fake.tables.attempts.find((x) => x.question_id === 'a').user_answer, '2');
  });

  test('eight submissions at once: one result', async () => {
    const sid = await start();
    const all = await Promise.all(Array.from({ length: 8 }, () => submit(sid, { a: 2, b: 2 })));
    assert.deepEqual(all.map((r) => r.status), Array(8).fill(200));
    assert.equal(all.filter((r) => !r.body.alreadySubmitted).length, 1);
    assert.equal(fake.tables.attempts.length, 2);
  });
});

describe('results keep the content the student was given', () => {
  test('text, key, points, type, order, scoring rules and archival after the start change nothing', async () => {
    const sid = await start();
    const shown = (await call('/api/get-exam-questions', { sessionId: sid })).body.questions;
    Object.assign(question('a'), { text: 'changed', correct_option_index: 0, points: 50, order_num: 9 });
    Object.assign(question('b'), { question_type: 'written', options: null, correct_option_index: null, correct_answer_text: 'x', status: 'archived', order_num: null });
    Object.assign(fake.tables.mock_tests[0], { title: 'Renamed', exam_system: 'dtm', scoring_config: { negativeMarking: 1 } });
    assert.deepEqual((await call('/api/get-exam-questions', { sessionId: sid })).body.questions, shown);
    assert.equal((await save(sid, 'b', 2, 1)).status, 200, 'autosave validates against the paper');
    const r = await submit(sid, { a: 2, b: 2 });
    assert.deepEqual([r.body.score, r.body.maxScore], [4, 4]);
    const back = (await review(sid)).body;
    assert.equal(back.contentSource, 'start');
    assert.equal(back.session.title, 'M');
    assert.deepEqual(back.gradedQuestions.map((x) => [x.id, x.text, x.correct_option_index, x.is_correct]), [['a', 'text a', 2, true], ['b', 'text b', 2, true]]);
  });

  test('an older result without stored content says so', async () => {
    const sid = addSessionTo(fake, U, T, { status: 'completed', completed_at: iso(now()), score: 1, question_total: 1, question_ids: ['a'] });
    fake.tables.attempts.push({ session_id: sid, user_id: U, test_id: T, question_id: 'a', user_answer: '2', is_correct: true, points_earned: 1, created_at: iso(now()) });
    const r = (await review(sid)).body;
    assert.equal(r.contentSource, 'current');
    assert.equal(r.score, 1);
  });
});

test('the student never receives a key while the exam runs', async () => {
  const r = await call('/api/get-exam-questions', { sessionId: await start() });
  assert.equal(r.body.questions.length, 2);
  for (const f of ['correct_option_index', 'correct_answer_text', 'explanation_uz', 'explanation_ru', 'answer_tolerance', 'key_type']) assert.ok(!r.body.questions.some((x) => f in x), f);
});
