// Full-stack harness for tests/e2e/exam_engine.py: the real Express API (server.js) on
// :3001 against the in-memory Supabase fake on a random port, seeded with two test
// students and one test exam, plus the exam-engine RPC models (tests/api/examRpcFake.js).
// A small control server on :54398 lets the browser test move a deadline and read the
// stored state. No network, no credentials, nothing real is touched.
//
//   node tests/e2e/exam_stack.mjs     (started by exam_engine.py)
import http from 'node:http';
import { createFakeSupabase } from '../api/fakeSupabase.js';
import { makeExamRpcs } from '../api/examRpcFake.js';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 86400;
const jwt = (sub, email) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, email, role: 'authenticated', aud: 'authenticated', exp })}.sig`;

export const STUDENTS = {
  amina: { id: '0a000000-0000-4000-8000-0000000000a1', email: 'amina.test@example.com', name: 'Amina Test' },
  bek: { id: '0a000000-0000-4000-8000-0000000000b2', email: 'bek.test@example.com', name: 'Bek Test' },
};
const TEST_ID = 'e0000000-0000-4000-8000-000000000001';

const users = {};
for (const s of Object.values(STUDENTS)) {
  s.token = jwt(s.id, s.email);
  users[s.token] = { id: s.id, aud: 'authenticated', role: 'authenticated', email: s.email, email_confirmed_at: '2026-01-01T00:00:00Z', app_metadata: { provider: 'email' }, user_metadata: { full_name: s.name } };
}

function seed() {
  return {
    profiles: Object.values(STUDENTS).map((s) => ({ id: s.id, email: s.email, full_name: s.name, role: 'user', subscription_tier: 'free', subscription_until: null, is_suspended: false })),
    mock_tests: [{ id: TEST_ID, title: 'Matematika: sinov imtihoni', subject: 'Matematika', exam_system: 'milliy_sertifikat', is_hidden: false, is_premium: false, duration_minutes: 30, question_count: 5, scoring_config: {} }],
    questions: [
      { id: 'q-mcq', test_id: TEST_ID, order_num: 1, status: 'published', text: '2 + 3 = ?', question_type: 'mcq', options: ['4', '5', '6', '7'], correct_option_index: 1, points: 1, topic: 'Arifmetika', difficulty: 'easy', explanation_uz: '2 + 3 = 5.' },
      { id: 'q-tf', test_id: TEST_ID, order_num: 2, status: 'published', text: '7 tub son.', question_type: 'true_false', options: ['To‘g‘ri', 'Noto‘g‘ri'], correct_option_index: 0, points: 1, topic: 'Sonlar nazariyasi', difficulty: 'easy', explanation_uz: '7 faqat 1 ga va o‘ziga bo‘linadi.' },
      { id: 'q-num', test_id: TEST_ID, order_num: 3, status: 'published', text: '√2,25 ni toping.', question_type: 'numeric', options: null, correct_answer_text: '1,5', answer_tolerance: 0, points: 2, topic: 'Algebra', difficulty: 'medium', explanation_uz: '1,5 × 1,5 = 2,25.' },
      { id: 'q-ms', test_id: TEST_ID, order_num: 4, status: 'published', text: 'Juft sonlarni belgilang.', question_type: 'multi_select', options: ['3', '4', '9', '10'], correct_answer_text: '[1,3]', points: 2, topic: 'Sonlar nazariyasi', difficulty: 'medium', explanation_uz: '4 va 10 ikkiga bo‘linadi.' },
      { id: 'q-w', test_id: TEST_ID, order_num: 5, status: 'published', text: 'Uchburchak burchaklari yig‘indisi (gradus)?', question_type: 'written', options: null, correct_answer_text: '180, 180°', points: 1, topic: 'Geometriya', difficulty: 'easy', explanation_uz: 'Har doim 180°.' },
    ],
    test_sessions: [], attempts: [], session_questions: [], exam_session_answers: [], bookmarks: [], error_reports: [], login_logs: [],
  };
}

const fake = await createFakeSupabase({ users, tables: seed(), rpc: makeExamRpcs() });
process.env.VITE_SUPABASE_URL = fake.url;
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'anon-key';
process.env.SUPABASE_SECRET_KEY = 'service-key';
process.env.NODE_ENV = 'production';
delete process.env.REDIS_URL;
delete process.env.GEMINI_API_KEY;
delete process.env.GROQ_API_KEY;

const { default: app } = await import('../../server.js');
app.listen(3001, () => {
  console.log(`FAKE_SUPABASE=${fake.url}`);
  console.log(`STUDENTS=${JSON.stringify(STUDENTS)}`);
  console.log(`TEST_ID=${TEST_ID}`);
});

// Control endpoints for the browser test.
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const sessions = fake.tables.test_sessions;
  if (url.pathname === '/state') {
    return send({ sessions, answers: fake.tables.exam_session_answers, attempts: fake.tables.attempts, log: fake.log.filter((l) => l.path.startsWith('/rest/v1/rpc/')).map((l) => l.path) });
  }
  if (url.pathname === '/deadline') {
    // Move the deadline of a user's running session to now + seconds (may be negative).
    const s = sessions.find((x) => x.user_id === url.searchParams.get('user') && x.status === 'in_progress');
    if (!s) return send({ ok: false });
    s.expires_at = new Date(Date.now() + Number(url.searchParams.get('seconds')) * 1000).toISOString();
    if (Number(url.searchParams.get('seconds')) < 0) s.started_at = new Date(Date.parse(s.expires_at) - 30 * 60_000).toISOString();
    return send({ ok: true, id: s.id, expires_at: s.expires_at });
  }
  if (url.pathname === '/reset') {
    Object.assign(fake.tables, seed());
    fake.log.length = 0;
    return send({ ok: true });
  }
  res.writeHead(404); res.end();
}).listen(54398);
