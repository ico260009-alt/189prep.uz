// P0.2, issue 3: a session that was given a stored paper is only ever shown, saved, graded and
// reviewed from that paper. Whatever goes wrong with reading it, the answer is "try again",
// never the questions as they are now. The real server.js runs against the in-memory fake
// (Supabase and the AI are simulated); the SQL side is tests/db/final_grading_integrity.test.js.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fakeSupabase.js';
import { makeExamRpcs, addSession, storePaper, iso, now } from './examRpcFake.js';
import { movedPdfPath } from '../../lib/examPdf.js';

const T = 'aaaaaaaa-0000-4000-8000-000000000021';
const T2 = 'aaaaaaaa-0000-4000-8000-000000000022';
const [A, B, E, W] = ['a', 'b', 'e', 'f'].map((x) => `bbbbbbbb-0000-4000-8000-00000000000${x}`);
const USERS = Array.from({ length: 30 }, (_, i) => `u-${i}`);
let U = ''; let nextUser = 0; // a new student for each test: request limits are per student
const OLD_PDF = 'exam-pdfs/tests/first.pdf';
let fake; let baseUrl; let server; let rpcs; let realFetch; let paperFault; let essayTopics;

const q = (id, n, extra = {}) => ({ id, test_id: T, order_num: n, text: `original ${id}`, question_type: 'mcq', options: ['1', '2', '3', '4'], correct_option_index: 2, points: 1, status: 'published', ...extra });
const call = async (path, body) => {
  const res = await realFetch(baseUrl + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer token-${U}` }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const outcome = (r) => `${r.status} ${r.body?.code ?? ''}`.trim();
const session = (id) => fake.tables.test_sessions.find((s) => s.id === id);
const question = (id) => fake.tables.questions.find((x) => x.id === id);
const start = async () => (await call('/api/start-exam', { testId: T })).body.sessionId;
const answers = { [A]: 2, [B]: 2, [W]: '1/2' };
// What an admin does while the exam runs: another text, key, topic and PDF.
const editEverything = () => {
  for (const id of [A, B]) Object.assign(question(id), { text: 'EDITED', correct_option_index: 0, points: 40 });
  Object.assign(question(E), { text: 'EDITED topic' });
  Object.assign(question(W), { correct_answer_text: '9' });
  fake.tables.mock_tests[0].pdf_url = 'exam-pdfs/tests/second.pdf';
};

before(async () => {
  rpcs = makeExamRpcs();
  fake = await createFakeSupabase({
    users: Object.fromEntries(USERS.map((id) => [`token-${id}`, { id, email: `${id}@example.com`, aud: 'authenticated', role: 'authenticated', email_confirmed_at: '2026-01-01T00:00:00Z' }])), rpc: rpcs,
  });
  Object.assign(process.env, { VITE_SUPABASE_URL: fake.url, VITE_SUPABASE_PUBLISHABLE_KEY: 'anon-key', SUPABASE_SECRET_KEY: 'service-key', NODE_ENV: 'production', GROQ_API_KEY: 'groq-test' });
  delete process.env.REDIS_URL; delete process.env.GEMINI_API_KEY;
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input.url || input);
    if (paperFault && url.includes('/rpc/exam_session_paper')) return paperFault();
    if (url.startsWith('https://api.groq.com')) {
      essayTopics.push(init.body);
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"score":"20","feedback":"ok"}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(input, init);
  };
  const { default: app } = await import('../../server.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { globalThis.fetch = realFetch; await new Promise((r) => { server.close(r); }); await fake.close(); });
beforeEach(() => {
  U = USERS[nextUser]; nextUser += 1;
  paperFault = null; essayTopics = [];
  fake.papers = new Map(); fake.rpc = { ...rpcs, claim_free_essay_grading: () => true, complete_free_essay_grading: () => null, release_free_essay_grading: () => null };
  fake.files = new Set([OLD_PDF, 'exam-pdfs/tests/second.pdf']);
  fake.tables.profiles = [{ id: U, email: `${U}@example.com`, role: 'user', subscription_tier: 'free', subscription_until: null, is_suspended: false }];
  fake.tables.mock_tests = [T, T2].map((id) => ({ id, title: 'M', subject: 'Matematika', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60, question_count: id === T ? 4 : 1, scoring_config: {}, pdf_url: id === T ? OLD_PDF : null }));
  fake.tables.questions = [q(A, 1), q(B, 2), q(E, 3, { question_type: 'essay', options: null, correct_option_index: null, points: 0, text: 'original topic' }),
    q(W, 4, { question_type: 'written', options: null, correct_option_index: null, correct_answer_text: '0,5' }), q('c', 1, { test_id: T2 })];
  for (const t of ['test_sessions', 'attempts', 'session_questions', 'exam_session_answers', 'free_essay_gradings']) fake.tables[t] = [];
});

const reply = (status, body) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const stored = (sid) => structuredClone(fake.papers.get(sid));
const FAULTS = {
  'PGRST202 (function not in the schema cache)': () => reply(404, { code: 'PGRST202', message: 'Could not find the function public.exam_session_paper(p_session_id) in the schema cache' }),
  '42883 (function does not exist)': () => reply(404, { code: '42883', message: 'function public.exam_session_paper(uuid) does not exist' }),
  'XX000 (database error)': () => reply(500, { code: 'XX000', message: 'connection lost' }),
  'the paper row is missing': () => reply(400, { code: 'P0001', message: 'Stored exam paper is missing or incomplete' }),
  'the function answers null': () => reply(200, null),
  'a paper with a question missing': (sid) => { const p = stored(sid); p.questions.pop(); return reply(200, p); },
  'a paper in another order': (sid) => { const p = stored(sid); p.questions.reverse(); return reply(200, p); },
  'a paper stored at another moment than recorded': (sid) => reply(200, { ...stored(sid), captured: 'in_progress' }),
};

describe('the stored paper cannot be read', () => {
  for (const [name, fault] of Object.entries(FAULTS)) {
    test(`${name}: every step says "try again", nothing is graded, and all works once it is back`, async () => {
      const sid = await start();
      editEverything();
      paperFault = fault(sid);
      const steps = {
        delivery: ['/api/get-exam-questions', { sessionId: sid }],
        autosave: ['/api/exam/save', { sessionId: sid, items: [{ questionId: A, answer: 2, seq: 1 }] }],
        submission: ['/api/submit-exam', { sessionId: sid, answers }],
        essay: ['/api/grade-essay', { sessionId: sid, essay: 'matn' }],
        pdf: ['/api/exam/pdf', { sessionId: sid }],
      };
      for (const [step, [path, body]] of Object.entries(steps)) {
        const r = await call(path, body);
        assert.equal(outcome(r), '503 retry', step);
        assert.doesNotMatch(JSON.stringify(r.body), /EDITED|schema cache|Stored exam paper/, step);
      }
      assert.deepEqual([session(sid).status, session(sid).score, fake.tables.attempts.length, essayTopics.length], ['in_progress', null, 0, 0]);

      paperFault = null;
      assert.equal((await call(...steps.autosave)).status, 200);
      assert.equal((await call(...steps.delivery)).body.questions[0].text, `original ${A}`);
      const done = await call(...steps.submission);
      assert.deepEqual([done.status, done.body.score, done.body.maxScore], [200, 3, 3], JSON.stringify(done.body));
      paperFault = fault(sid);
      assert.equal(outcome(await call('/api/exam/review', { sessionId: sid })), '503 retry', 'review');
      assert.equal(outcome(await call('/api/grade-answer', { sessionId: sid, questionId: W, userAnswer: '9' })), '503 retry', 're-grading');
      assert.equal(session(sid).score, 3);
    });
  }

  test('time runs out: the exam waits with its answers and is graded from its paper later', async () => {
    const sid = await start();
    for (const id of [A, B]) assert.equal((await call('/api/exam/save', { sessionId: sid, items: [{ questionId: id, answer: 2, seq: 1 }] })).status, 200);
    editEverything();
    session(sid).expires_at = iso(now() - 300e3);
    paperFault = FAULTS['PGRST202 (function not in the schema cache)'](sid);
    assert.equal(outcome(await call('/api/get-exam-questions', { sessionId: sid })), '503 retry');
    assert.equal(outcome(await call('/api/submit-exam', { sessionId: sid, answers: {} })), '503 retry');
    assert.equal(outcome(await call('/api/start-exam', { testId: T2 })), '503 retry', 'another exam does not replace it');
    assert.deepEqual([session(sid).status, fake.tables.exam_session_answers.length], ['in_progress', 2]);
    paperFault = null;
    assert.equal((await call('/api/start-exam', { testId: T2 })).status, 200);
    assert.deepEqual([session(sid).status, session(sid).score], ['completed', 2]);
  });

  test('a custom test (practice session) is protected in the same way', async () => {
    const sid = addSession(fake, U, null, { session_type: 'practice', expires_at: null, content_state: 'stored' });
    fake.tables.session_questions.push({ session_id: sid, question_id: A }, { session_id: sid, question_id: B });
    fake.papers.set(sid, { captured: 'start', examSystem: null, scoringConfig: {}, questions: [structuredClone(question(A)), structuredClone(question(B))] });
    editEverything();
    paperFault = FAULTS['PGRST202 (function not in the schema cache)'](sid);
    assert.equal(outcome(await call('/api/submit-exam', { sessionId: sid, answers })), '503 retry');
    paperFault = null;
    assert.equal((await call('/api/submit-exam', { sessionId: sid, answers })).body.score, 2);
  });
});

describe('which sessions have a paper', () => {
  test('without content_state (migration 013 not applied) nothing is guessed', async () => {
    const sid = await start();
    delete session(sid).content_state;
    assert.equal(outcome(await call('/api/get-exam-questions', { sessionId: sid })), '503 retry');
    assert.equal(outcome(await call('/api/submit-exam', { sessionId: sid, answers })), '503 retry');
    assert.equal(session(sid).status, 'in_progress');
  });

  test('a legacy session uses the current questions, does not need the paper function, and its result says so', async () => {
    const sid = addSession(fake, U, T, { question_ids: [A, B] });
    paperFault = FAULTS['42883 (function does not exist)'](sid);
    assert.equal((await call('/api/get-exam-questions', { sessionId: sid })).body.questions.length, 2);
    assert.equal((await call('/api/submit-exam', { sessionId: sid, answers })).body.score, 2);
    assert.equal((await call('/api/exam/review', { sessionId: sid })).body.contentSource, 'current');
  });

  test('a session that was running during the migration uses the paper stored then, and says so', async () => {
    const sid = addSession(fake, U, T, { question_ids: [A, B] });
    storePaper(fake, sid);
    fake.papers.get(sid).captured = 'in_progress';
    assert.equal(outcome(await call('/api/get-exam-questions', { sessionId: sid })), '503 retry', 'recorded as stored at the start');
    session(sid).content_state = 'stored_late';
    editEverything();
    assert.equal((await call('/api/get-exam-questions', { sessionId: sid })).body.questions[0].text, `original ${A}`);
    assert.equal((await call('/api/submit-exam', { sessionId: sid, answers })).body.score, 2);
    assert.equal((await call('/api/exam/review', { sessionId: sid })).body.contentSource, 'in_progress');
  });
});

describe('the parts of a paper outside its questions', () => {
  test('the essay topic is the one the student was given', async () => {
    const sid = await start();
    editEverything();
    assert.equal((await call('/api/grade-essay', { sessionId: sid, essay: 'matn' })).status, 200);
    assert.match(essayTopics[0], /original topic/);
    assert.doesNotMatch(essayTopics[0], /EDITED/);
  });

  test('the PDF is the one the exam started with, also after it was moved, never a newer one', async () => {
    const pdf = async (sid) => { const r = await call('/api/exam/pdf', { sessionId: sid }); return r.body.url?.match(/sign\/(.+)\?/)?.[1] ?? r.body.code; };
    const sid = await start();
    editEverything();
    assert.equal((await call('/api/get-exam-questions', { sessionId: sid })).body.hasPdf, true);
    assert.equal(await pdf(sid), OLD_PDF);
    const moved = `exam-pdfs/${movedPdfPath(T, OLD_PDF)}`;
    fake.files = new Set([moved, 'exam-pdfs/tests/second.pdf']);
    assert.equal(await pdf(sid), moved);
    fake.files = new Set(['exam-pdfs/tests/second.pdf']);
    assert.equal(await pdf(sid), 'pdf_unavailable', 'the file is gone: said so, not replaced');
    fake.tables.mock_tests[0].pdf_url = null;
    assert.equal((await call('/api/get-exam-questions', { sessionId: sid })).body.hasPdf, true, 'the answer sheet stays');
    assert.equal(movedPdfPath(T, OLD_PDF), movedPdfPath(T, OLD_PDF));
    assert.notEqual(movedPdfPath(T, OLD_PDF), movedPdfPath(T2, OLD_PDF));
  });

  test('a PDF attached after the start does not appear in a running exam', async () => {
    fake.tables.mock_tests[0].pdf_url = null;
    const sid = await start();
    fake.tables.mock_tests[0].pdf_url = OLD_PDF;
    assert.equal((await call('/api/get-exam-questions', { sessionId: sid })).body.hasPdf, false);
    assert.equal((await call('/api/exam/pdf', { sessionId: sid })).body.code, 'no_pdf');
  });
});
