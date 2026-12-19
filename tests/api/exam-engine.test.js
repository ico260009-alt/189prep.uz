// Route tests for the exam engine API (lib/examApi.js, start-exam and get-exam-questions
// in server.js) against the in-memory Supabase fake. The fake RPCs below mirror
// supabase/migrations/009_exam_engine.sql closely enough to test the routes; the SQL
// functions themselves are tested against real PostgreSQL in tests/db/exam_engine.test.js.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fakeSupabase.js';

const T = 'aaaaaaaa-0000-4000-8000-000000000001';      // DTM-style mock, 3 questions
const T_CFG = 'aaaaaaaa-0000-4000-8000-000000000002';  // negative marking + multi-select
const T_SEALED = 'aaaaaaaa-0000-4000-8000-000000000003';
const USERS = {
  amina: { id: 'u-amina', email: 'amina@example.com' },
  bek: { id: 'u-bek', email: 'bek@example.com' },
};
const KEY_FIELDS = ['correct_option_index', 'correct_answer_text', 'explanation_uz', 'explanation_ru', 'answer_tolerance'];
const MAX_PAUSES = 2;
const PAUSE_ALLOWANCE = 300;

let fake; let baseUrl; let server;
let counter = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

function resetTables() {
  fake.tables.profiles = Object.values(USERS).map((u) => ({ id: u.id, email: u.email, role: 'user', subscription_tier: 'free', subscription_until: null, is_suspended: false }));
  fake.tables.mock_tests = [
    { id: T, title: 'Matematika 1', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60, scoring_config: {} },
    { id: T_CFG, title: 'Config', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60, scoring_config: { negativeMarking: 0.5, multiSelect: 'strict' } },
    { id: T_SEALED, title: 'Sealed', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 60, scoring_config: {} },
  ];
  fake.tables.questions = [
    { id: 'q1', test_id: T, order_num: 1, text: '2+2', question_type: 'mcq', options: ['3', '4'], correct_option_index: 1, points: 1, topic: 'Arifmetika', difficulty: 'easy', explanation_uz: 'To‘rt.' },
    { id: 'q2', test_id: T, order_num: 2, text: '√2.25', question_type: 'numeric', options: null, correct_answer_text: '1.5', answer_tolerance: 0, points: 2, topic: 'Algebra', difficulty: 'medium' },
    { id: 'q3', test_id: T, order_num: 3, text: 'Juft sonlar', question_type: 'multi_select', options: ['1', '2', '3', '4'], correct_answer_text: '[1,3]', points: 2, topic: 'Algebra', difficulty: 'hard' },
    { id: 'c1', test_id: T_CFG, order_num: 1, text: 'TF', question_type: 'true_false', options: ['To‘g‘ri', 'Noto‘g‘ri'], correct_option_index: 0, points: 2 },
    { id: 'c2', test_id: T_CFG, order_num: 2, text: 'MS', question_type: 'multi_select', options: ['a', 'b', 'c'], correct_answer_text: '0,1', points: 2 },
    { id: 's1', test_id: T_SEALED, order_num: 1, text: 'Sealed', question_type: 'mcq', options: ['a', 'b'], correct_option_index: 0, points: 1, explanation_uz: 'secret' },
  ];
  fake.tables.test_sessions = [];
  fake.tables.attempts = [];
  fake.tables.session_questions = [];
  fake.tables.exam_session_answers = [];
  fake.sealed = new Set();
}

// ---- RPC models of migration 009 ----
const now = () => Date.now();
const iso = (ms) => new Date(ms).toISOString();
function currentPause(s) {
  if (!s.paused_at) return 0;
  return Math.max(0, Math.min((now() - Date.parse(s.paused_at)) / 1000, PAUSE_ALLOWANCE - (s.paused_seconds || 0)));
}
const deadline = (s) => (s.expires_at ? Date.parse(s.expires_at) + currentPause(s) * 1000 : null);
const isPaused = (s) => !!s.paused_at && (now() - Date.parse(s.paused_at)) / 1000 < PAUSE_ALLOWANCE - (s.paused_seconds || 0);
function closePause(s) {
  if (!s.paused_at) return;
  const p = Math.ceil(currentPause(s));
  s.expires_at = iso(Date.parse(s.expires_at) + p * 1000);
  s.paused_seconds = (s.paused_seconds || 0) + p;
  s.paused_at = null;
}
function stateOf(s) {
  const d = deadline(s);
  return {
    sessionId: s.id, testId: s.test_id, sessionType: s.session_type, status: s.status, startedAt: s.started_at,
    deadline: d ? iso(d) : null, serverNow: iso(now()), paused: isPaused(s), pausedAt: isPaused(s) ? s.paused_at : null,
    pauseCount: s.pause_count || 0, pausedSeconds: Math.floor((s.paused_seconds || 0) + currentPause(s)),
    maxPauses: MAX_PAUSES, pauseAllowanceSeconds: PAUSE_ALLOWANCE,
    expired: s.status === 'in_progress' && d !== null && now() >= d, submitReason: s.submit_reason || null,
  };
}
function own(db, args) {
  const s = db.tables.test_sessions.find((x) => x.id === args.p_session_id);
  if (!s || s.user_id !== args.p_user_id) throw new Error('Invalid session');
  if (s.paused_at && !isPaused(s)) closePause(s);
  return s;
}
const rpcs = {
  exam_session_state: (args, { db }) => stateOf(own(db, args)),
  save_exam_answers: (args, { db }) => {
    const s = own(db, args);
    if (s.status !== 'in_progress') throw new Error('Session is not in progress');
    if (isPaused(s)) throw new Error('Session is paused');
    if (s.expires_at && now() > deadline(s) + args.p_grace_seconds * 1000) throw new Error('Session expired');
    const allowed = s.session_type === 'exam'
      ? new Set(db.tables.questions.filter((q) => q.test_id === s.test_id).map((q) => q.id))
      : new Set(db.tables.session_questions.filter((q) => q.session_id === s.id).map((q) => q.question_id));
    if (args.p_items.some((i) => !allowed.has(i.question_id))) throw new Error('Question not in this session');
    let saved = 0;
    for (const it of args.p_items) {
      const row = db.tables.exam_session_answers.find((r) => r.session_id === s.id && r.question_id === it.question_id);
      if (row && row.client_seq >= it.client_seq) continue;
      const next = { session_id: s.id, question_id: it.question_id, user_id: s.user_id, answer: it.answer, flagged: it.flagged, time_spent_ms: Math.max(row?.time_spent_ms || 0, it.time_spent_ms), client_seq: it.client_seq };
      if (row) Object.assign(row, next); else db.tables.exam_session_answers.push(next);
      saved += 1;
    }
    return { saved, ignored: args.p_items.length - saved, state: stateOf(s) };
  },
  pause_exam_session: (args, { db }) => {
    const s = own(db, args);
    if (s.status !== 'in_progress') throw new Error('Session is not in progress');
    if (!s.expires_at) throw new Error('This session has no timer');
    if (isPaused(s)) return stateOf(s);
    if (now() >= deadline(s)) throw new Error('Session expired');
    if ((s.pause_count || 0) >= MAX_PAUSES || (s.paused_seconds || 0) >= PAUSE_ALLOWANCE) throw new Error('Pause limit reached');
    s.paused_at = iso(now()); s.pause_count = (s.pause_count || 0) + 1;
    return stateOf(s);
  },
  resume_exam_session: (args, { db }) => { const s = own(db, args); if (s.status === 'in_progress') closePause(s); return stateOf(s); },
  abandon_exam_session: (args, { db }) => {
    const s = own(db, args);
    if (s.status === 'in_progress') s.status = 'abandoned';
    else if (s.status !== 'abandoned') throw new Error('Session is not in progress');
    return stateOf(s);
  },
  list_expired_exam_sessions: (args, { db }) => db.tables.test_sessions
    .filter((s) => s.user_id === args.p_user_id && s.status === 'in_progress' && s.session_type === 'exam' && s.expires_at
      && now() > deadline(s) + args.p_grace_seconds * 1000)
    .map((s) => s.id),
  finalize_exam_session: (args, { db }) => {
    const s = db.tables.test_sessions.find((x) => x.id === args.p_session_id);
    if (!s || s.user_id !== args.p_user_id || s.status !== 'in_progress') throw new Error('Invalid, expired, or already submitted session');
    closePause(s);
    const exp = s.expires_at ? Date.parse(s.expires_at) : null;
    if (args.p_reason === 'manual' && exp && now() > exp + args.p_grace_seconds * 1000) throw new Error('Session expired');
    if (args.p_reason === 'timeout' && (!exp || now() < exp)) throw new Error('Session has not expired');
    const end = exp ? Math.min(now(), exp) : now();
    const spent = Math.max(0, Math.floor((end - Date.parse(s.started_at)) / 1000) - (s.paused_seconds || 0));
    Object.assign(s, {
      status: 'completed', completed_at: iso(end), score: args.p_score, max_score: args.p_max_score,
      correct_count: args.p_correct_count, answered_count: args.p_answered_count, question_total: args.p_question_total,
      time_spent_seconds: spent, submit_reason: args.p_reason,
    });
    for (const a of args.p_attempts) db.tables.attempts.push({ ...a, user_id: s.user_id, test_id: a.test_id ?? s.test_id, session_id: s.id, created_at: iso(now()) });
    return { attempts: args.p_attempts.length, timeSpentSeconds: spent, completedAt: iso(end), reason: args.p_reason };
  },
  create_exam_session: (args, { db, user }) => {
    const same = db.tables.test_sessions.find((s) => s.user_id === user.id && s.test_id === args.p_test_id && s.status === 'in_progress' && Date.parse(s.expires_at) > now());
    if (same) return same.id;
    for (const s of db.tables.test_sessions) if (s.user_id === user.id && s.status === 'in_progress' && s.session_type === 'exam') s.status = 'abandoned';
    return addSession(user.id, args.p_test_id);
  },
  answer_key_locked_tests: (args) => args.p_test_ids.filter((t) => fake.sealed.has(t)),
};

function addSession(userId, testId, extra = {}) {
  const id = uuid();
  fake.tables.test_sessions.push({
    id, user_id: userId, test_id: testId, status: 'in_progress', session_type: 'exam',
    started_at: iso(now() - 60e3), expires_at: iso(now() + 3600e3), completed_at: null,
    paused_at: null, pause_count: 0, paused_seconds: 0, score: null, ...extra,
  });
  return id;
}
const session = (id) => fake.tables.test_sessions.find((s) => s.id === id);

async function call(path, { user, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (user) headers.Authorization = `Bearer token-${USERS[user].id}`;
  const res = await fetch(baseUrl + path, { method: 'POST', headers, body: JSON.stringify(body ?? {}) });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, body: json };
}
const save = (user, sessionId, items) => call('/api/exam/save', { user, body: { sessionId, items } });

before(async () => {
  fake = await createFakeSupabase({
    users: Object.fromEntries(Object.values(USERS).map((u) => [`token-${u.id}`, { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', email_confirmed_at: '2026-01-01T00:00:00Z' }])),
    rpc: rpcs,
  });
  process.env.VITE_SUPABASE_URL = fake.url;
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-key';
  process.env.SUPABASE_SECRET_KEY = 'service-key';
  process.env.NODE_ENV = 'production';
  delete process.env.GEMINI_API_KEY;
  delete process.env.REDIS_URL;
  const { default: app } = await import('../../server.js');
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  await fake.close();
});
beforeEach(() => resetTables());

describe('starting and loading an exam', () => {
  test('start returns the server state; questions come without answer keys, with saved answers', async () => {
    const r = await call('/api/start-exam', { user: 'amina', body: { testId: T } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.state.status, 'in_progress');
    assert.ok(Date.parse(r.body.state.deadline) > Date.now());
    const sid = r.body.sessionId;
    await save('amina', sid, [{ questionId: 'q1', answer: 1, flagged: true, seq: 1 }]);
    const q = await call('/api/get-exam-questions', { user: 'amina', body: { sessionId: sid } });
    assert.equal(q.status, 200);
    assert.equal(q.body.questions.length, 3);
    for (const question of q.body.questions) for (const f of KEY_FIELDS) assert.equal(question[f], undefined, f);
    assert.deepEqual(q.body.saved.map((s) => [s.questionId, s.answer, s.flagged]), [['q1', 1, true]]);
    assert.equal(q.body.state.paused, false);
  });

  test('another user cannot load my questions', async () => {
    const sid = addSession(USERS.amina.id, T);
    assert.equal((await call('/api/get-exam-questions', { user: 'bek', body: { sessionId: sid } })).status, 403);
    assert.equal((await call('/api/exam/state', { user: 'bek', body: { sessionId: sid } })).status, 404);
  });

  test('loading a session whose time ran out grades it from saved answers and points to the results', async () => {
    const sid = addSession(USERS.amina.id, T);
    await save('amina', sid, [{ questionId: 'q1', answer: 1, seq: 1 }]);
    session(sid).expires_at = iso(now() - 1000);
    const r = await call('/api/get-exam-questions', { user: 'amina', body: { sessionId: sid } });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'completed');
    assert.equal(session(sid).status, 'completed');
    assert.equal(session(sid).submit_reason, 'timeout');
    assert.equal(session(sid).score, 1);
  });

  test('starting a new exam first grades an expired one instead of abandoning it', async () => {
    const old = addSession(USERS.amina.id, T_CFG, { expires_at: iso(now() - 120e3), started_at: iso(now() - 3720e3) });
    fake.tables.exam_session_answers.push({ session_id: old, question_id: 'c1', user_id: USERS.amina.id, answer: 0, flagged: false, time_spent_ms: 0, client_seq: 1 });
    const r = await call('/api/start-exam', { user: 'amina', body: { testId: T } });
    assert.equal(r.status, 200);
    assert.equal(session(old).status, 'completed');
    assert.equal(session(old).score, 2);
    assert.notEqual(r.body.sessionId, old);
  });

  test('a paused session of the same test is resumed, not replaced, even past its original expiry', async () => {
    const sid = addSession(USERS.amina.id, T, { expires_at: iso(now() + 20e3) });
    await call('/api/exam/pause', { user: 'amina', body: { sessionId: sid } });
    session(sid).paused_at = iso(now() - 60e3);          // paused a minute ago
    session(sid).expires_at = iso(now() - 40e3);         // original deadline already passed
    const r = await call('/api/start-exam', { user: 'amina', body: { testId: T } });
    assert.equal(r.status, 200);
    assert.equal(r.body.sessionId, sid);
    assert.equal(r.body.state.paused, false);
    assert.ok(Date.parse(r.body.state.deadline) > now());
  });
});

describe('autosave', () => {
  test('answers are normalised per question type and recovered after a refresh', async () => {
    const sid = addSession(USERS.amina.id, T);
    const r = await save('amina', sid, [
      { questionId: 'q1', answer: '1', seq: 1, timeSpentMs: 5000 },
      { questionId: 'q2', answer: ' 1,5 ', seq: 2, flagged: true },
      { questionId: 'q3', answer: [3, 1], seq: 3 },
    ]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.saved, 3);
    const st = await call('/api/exam/state', { user: 'amina', body: { sessionId: sid } });
    assert.deepEqual(st.body.saved.map((s) => [s.questionId, s.answer, s.flagged]), [['q1', 1, false], ['q2', '1,5', true], ['q3', [1, 3], false]]);
  });

  test('invalid answers, unknown questions and malformed batches are refused', async () => {
    const sid = addSession(USERS.amina.id, T);
    assert.equal((await save('amina', sid, [{ questionId: 'q1', answer: 7, seq: 1 }])).status, 400);
    assert.equal((await save('amina', sid, [{ questionId: 'q2', answer: 'abc', seq: 1 }])).status, 400);
    assert.equal((await save('amina', sid, [{ questionId: 's1', answer: 0, seq: 1 }])).status, 400);
    assert.equal((await save('amina', sid, [])).status, 400);
    assert.equal((await save('amina', sid, 'x')).status, 400);
    assert.equal((await save('amina', 'not-a-uuid', [{ questionId: 'q1', answer: 0, seq: 1 }])).status, 400);
    assert.equal(fake.tables.exam_session_answers.length, 0);
  });

  test('no saving without a token, into someone else’s session, after the end or while paused', async () => {
    const sid = addSession(USERS.amina.id, T);
    assert.equal((await save(undefined, sid, [{ questionId: 'q1', answer: 0, seq: 1 }])).status, 401);
    assert.equal((await save('bek', sid, [{ questionId: 'q1', answer: 0, seq: 1 }])).status, 404);
    await call('/api/exam/pause', { user: 'amina', body: { sessionId: sid } });
    const paused = await save('amina', sid, [{ questionId: 'q1', answer: 0, seq: 1 }]);
    assert.deepEqual([paused.status, paused.body.code], [409, 'paused']);
    await call('/api/exam/resume', { user: 'amina', body: { sessionId: sid } });
    session(sid).expires_at = iso(now() - 30e3);
    const expired = await save('amina', sid, [{ questionId: 'q1', answer: 0, seq: 2 }]);
    assert.deepEqual([expired.status, expired.body.code], [409, 'expired']);
    session(sid).status = 'completed';
    const closed = await save('amina', sid, [{ questionId: 'q1', answer: 0, seq: 3 }]);
    assert.deepEqual([closed.status, closed.body.code], [409, 'closed']);
  });

  test('an older request arriving late does not overwrite a newer answer', async () => {
    const sid = addSession(USERS.amina.id, T);
    await save('amina', sid, [{ questionId: 'q1', answer: 1, seq: 5 }]);
    const late = await save('amina', sid, [{ questionId: 'q1', answer: 0, seq: 4 }]);
    assert.equal(late.body.ignored, 1);
    assert.equal(fake.tables.exam_session_answers[0].answer, 1);
  });

  test('autosave is rate limited per user', async () => {
    const sid = addSession(USERS.bek.id, T);
    let limited = 0;
    for (let i = 1; i <= 125; i += 1) {
      const r = await save('bek', sid, [{ questionId: 'q1', answer: 0, seq: i }]);
      if (r.status === 429) limited += 1;
    }
    assert.ok(limited >= 5, `expected 429s after 120 saves, got ${limited}`);
  });
});

describe('pause, resume, abandon', () => {
  test('two pauses, then the limit; resume extends the deadline', async () => {
    const sid = addSession(USERS.amina.id, T);
    const before0 = Date.parse(session(sid).expires_at);
    for (let i = 0; i < 2; i += 1) {
      const p = await call('/api/exam/pause', { user: 'amina', body: { sessionId: sid } });
      assert.equal(p.body.state.paused, true);
      session(sid).paused_at = iso(now() - 10e3);
      const r = await call('/api/exam/resume', { user: 'amina', body: { sessionId: sid } });
      assert.equal(r.body.state.paused, false);
    }
    assert.ok(Date.parse(session(sid).expires_at) - before0 >= 20e3);
    const third = await call('/api/exam/pause', { user: 'amina', body: { sessionId: sid } });
    assert.deepEqual([third.status, third.body.code], [409, 'pause_limit']);
  });

  test('abandon ends the session; another user cannot abandon it', async () => {
    const sid = addSession(USERS.amina.id, T);
    assert.equal((await call('/api/exam/abandon', { user: 'bek', body: { sessionId: sid } })).status, 404);
    const r = await call('/api/exam/abandon', { user: 'amina', body: { sessionId: sid } });
    assert.equal(r.body.state.status, 'abandoned');
    assert.equal((await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: {} } })).status, 400);
  });
});

describe('submission', () => {
  test('saved answers and the submitted answers are merged and graded on the server', async () => {
    const sid = addSession(USERS.amina.id, T);
    await save('amina', sid, [{ questionId: 'q1', answer: 1, seq: 1, timeSpentMs: 4000 }, { questionId: 'q3', answer: [1], seq: 2 }]);
    const r = await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { q2: '1.5', score: 999 }, score: 999, maxScore: 1 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // q1 1 + q2 2 + q3 partial 1 (one of two right options, no wrong picks)
    assert.equal(r.body.score, 4);
    assert.equal(r.body.maxScore, 5);
    assert.deepEqual([r.body.correctCount, r.body.partialCount, r.body.unansweredCount], [2, 1, 0]);
    assert.equal(r.body.submitReason, 'manual');
    assert.equal(session(sid).score, 4);
    assert.equal(session(sid).max_score, 5);
    assert.ok(fake.tables.attempts.every((a) => a.session_id === sid));
    assert.ok(r.body.analytics.topics.some((t) => t.name === 'Algebra'));
  });

  test('a submit after the deadline and grace is graded from saved answers only, as a timeout', async () => {
    const sid = addSession(USERS.amina.id, T, { started_at: iso(now() - 3700e3) });
    await save('amina', sid, [{ questionId: 'q1', answer: 0, seq: 1 }]);
    session(sid).expires_at = iso(now() - 120e3);
    const r = await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { q1: 1, q2: '1.5' } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.submitReason, 'timeout');
    assert.equal(r.body.score, 0, 'answers sent after the deadline are not counted');
  });

  test('a submit within the grace period still counts its answers', async () => {
    const sid = addSession(USERS.amina.id, T, { expires_at: iso(now() - 20e3) });
    const r = await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { q1: 1 } } });
    assert.equal(r.status, 200);
    assert.equal(r.body.submitReason, 'manual');
    assert.equal(r.body.score, 1);
  });

  test('duplicate submits are idempotent and write nothing twice', async () => {
    const sid = addSession(USERS.amina.id, T);
    const [a, b] = await Promise.all([
      call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { q1: 1 } } }),
      call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { q1: 0 } } }),
    ]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal([a, b].filter((r) => r.body.alreadySubmitted).length, 1);
    assert.equal(fake.tables.attempts.length, 3);
  });

  test('scoring configuration: negative marking and strict multi-select', async () => {
    const sid = addSession(USERS.amina.id, T_CFG);
    const r = await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { c1: 1, c2: [0] } } });
    assert.equal(r.body.score, 0, 'wrong true/false loses 1 of 2 points; total floors at 0');
    const sid2 = addSession(USERS.bek.id, T_CFG);
    const r2 = await call('/api/submit-exam', { user: 'bek', body: { sessionId: sid2, answers: { c1: 0, c2: [0, 1] } } });
    assert.equal(r2.body.score, 4);
  });

  test('finalize-expired grades only the caller’s expired sessions', async () => {
    const mine = addSession(USERS.amina.id, T, { expires_at: iso(now() - 120e3) });
    const live = addSession(USERS.amina.id, T_CFG);
    const theirs = addSession(USERS.bek.id, T, { expires_at: iso(now() - 120e3) });
    const r = await call('/api/exam/finalize-expired', { user: 'amina' });
    assert.deepEqual(r.body.finalized, [mine]);
    assert.equal(session(live).status, 'in_progress');
    assert.equal(session(theirs).status, 'in_progress');
  });
});

describe('review after the exam', () => {
  test('owner sees statuses, keys, explanations and time; others and unfinished sessions are refused', async () => {
    const sid = addSession(USERS.amina.id, T);
    await save('amina', sid, [{ questionId: 'q1', answer: 0, seq: 1, timeSpentMs: 7000, flagged: true }]);
    assert.equal((await call('/api/exam/review', { user: 'amina', body: { sessionId: sid } })).status, 409);
    await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { q2: '1.5' } } });
    assert.equal((await call('/api/exam/review', { user: 'bek', body: { sessionId: sid } })).status, 404);
    const r = await call('/api/exam/review', { user: 'amina', body: { sessionId: sid } });
    assert.equal(r.status, 200);
    assert.equal(r.body.session.title, 'Matematika 1');
    assert.deepEqual(r.body.gradedQuestions.map((q) => q.status), ['incorrect', 'correct', 'unanswered']);
    assert.equal(r.body.gradedQuestions[0].explanation_uz, 'To‘rt.');
    assert.equal(r.body.gradedQuestions[0].correct, '4');
    assert.equal(r.body.gradedQuestions[0].flagged, true);
    assert.equal(r.body.gradedQuestions[0].time_spent_seconds, 7);
    assert.deepEqual([r.body.score, r.body.maxScore, r.body.unansweredCount], [2, 5, 1]);
  });

  test('a custom test keeps sealed answer keys withheld in review', async () => {
    fake.sealed.add(T_SEALED);
    const sid = addSession(USERS.amina.id, null, { session_type: 'practice', expires_at: null });
    fake.tables.session_questions.push({ session_id: sid, question_id: 's1' }, { session_id: sid, question_id: 'q1' });
    const sub = await call('/api/submit-exam', { user: 'amina', body: { sessionId: sid, answers: { s1: 1, q1: 1 } } });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    const r = await call('/api/exam/review', { user: 'amina', body: { sessionId: sid } });
    const sealed = r.body.gradedQuestions.find((q) => q.id === 's1');
    assert.equal(sealed.answer_locked, true);
    for (const f of ['correct_option_index', 'explanation_uz', 'correct']) assert.equal(sealed[f], undefined, f);
    assert.equal(r.body.gradedQuestions.find((q) => q.id === 'q1').correct, '4');
  });

  test('sessions completed before the engine (no attempts.session_id) are matched by time window', async () => {
    const sid = addSession(USERS.amina.id, T, { status: 'completed', score: 1, started_at: iso(now() - 600e3), completed_at: iso(now() - 300e3) });
    fake.tables.attempts.push(
      { user_id: USERS.amina.id, test_id: T, question_id: 'q1', user_answer: '1', is_correct: true, points_earned: 1, created_at: iso(now() - 300e3) },
      { user_id: USERS.amina.id, test_id: T, question_id: 'q1', user_answer: '0', is_correct: false, points_earned: 0, created_at: iso(now() - 9000e3) },
    );
    const r = await call('/api/exam/review', { user: 'amina', body: { sessionId: sid } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.gradedQuestions.map((q) => q.status), ['correct', 'unanswered', 'unanswered']);
    assert.equal(r.body.maxScore, 5);
  });
});
