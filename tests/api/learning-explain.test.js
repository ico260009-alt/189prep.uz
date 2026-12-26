// AI explanations end to end: the real API, PostgreSQL with every migration and PostgREST; only
// the AI provider is a stand-in (tests/support/aiMock.mjs).
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { canRun, startApi, startLocalStack } from '../support/localStack.mjs';
import { TESTS, answerTo, questionById, seedBank, takeExam, uuid } from '../support/learningSeed.mjs';
import { installAiMock } from '../support/aiMock.mjs';

const EXPLAIN = '/api/learning/explain';

describe('AI explanations', { skip: canRun ? false : 'PostgreSQL and POSTGREST_BIN are needed' }, () => {
  let stack; let api; let ai; let n = 0;
  const sql = (text, as) => stack.db.psql(text, as);
  const paper = TESTS.dtm1; const right = (i) => i % 2 === 0;

  before(async () => {
    stack = await startLocalStack();
    seedBank(stack);
    api = await startApi(stack, { env: { GROQ_API_KEY: 'test-only', AI_EXPLAIN_TIMEOUT_MS: '300' } });
    ai = installAiMock();
  });
  after(async () => { ai?.restore(); await api?.stop(); await stack?.stop(); });
  beforeEach(() => { ai.calls.length = 0; ai.fault = null; ai.delayMs = 0; process.env.GROQ_API_KEY = 'test-only'; });

  // A student with one finished exam: even questions right, odd ones wrong, the last left blank.
  function student({ premium = false, exam = true } = {}) {
    n += 1;
    const user = stack.createUser({ id: uuid(`explain:${n}`), email: `e${n}@test.local`, name: 'Maxfiy Ism' });
    if (premium) sql(`UPDATE profiles SET subscription_tier = 'pro', subscription_until = now() + interval '9 days' WHERE id = '${user.id}';`);
    const session = exam ? takeExam(stack.db, user.id, paper, 1, (x, i) => (i === 90 ? null : right(i))) : null;
    const call = api.as(user);
    const ask = (i, mode = 'simple', over = {}) => call('POST', EXPLAIN, { questionId: paper.questions[i - 1].id, sessionId: session, mode, lang: 'uz', ...over });
    return { user, session, call, ask, allowance: async () => (await call('GET', `${EXPLAIN}/allowance`)).body };
  }
  const code = (r) => [r.status, r.body?.code];

  test('a finished exam: every mode in both languages, checked and with the allowance', async () => {
    const s = student({ premium: true });
    for (const lang of ['uz', 'ru']) {
      for (const mode of ['simple', 'steps', 'why_wrong', 'concept']) {
        const r = await s.ask(1, mode, { lang });
        assert.equal(r.status, 200, `${lang} ${mode} ${JSON.stringify(r.body)}`);
        assert.ok(r.body.explanation.steps.length > 0 && r.body.explanation.keyPoint);
        assert.ok(!('answer' in r.body.explanation));
      }
    }
    assert.equal(ai.calls.length, 8);
    assert.deepEqual(await s.allowance(), { premium: true, used: 8, limit: 30, remaining: 22, period: 'day', premiumDaily: 30, available: true });
  });

  test('nothing about the student goes to the provider; content sent by the client is ignored', async () => {
    const s = student();
    const r = await s.ask(3, 'why_wrong', { answer: 'CLIENT-ANSWER', question: 'CLIENT-TEXT', correctAnswer: 'CLIENT-KEY', userId: 'x' });
    assert.equal(r.status, 200);
    const sent = JSON.stringify(ai.calls[0].body);
    for (const secret of [s.user.id, s.user.email, 'Maxfiy', s.session, paper.questions[2].id, 'CLIENT-']) assert.ok(!sent.includes(secret), secret);
    const data = JSON.parse(ai.calls[0].body.messages[1].content);
    assert.equal(data.question, paper.questions[2].text);
    assert.deepEqual(data.studentAnswer, ['ABCD'[Number(answerTo(paper.questions[2], false))]]);
  });

  test('only the owner of the session, only questions of that session', async () => {
    const owner = student(); const other = student();
    assert.deepEqual(code(await other.ask(1, 'simple', { sessionId: owner.session })), [404, 'not_found']);
    assert.deepEqual(code(await owner.ask(1, 'simple', { questionId: TESTS.dtm2.questions[0].id })), [404, 'not_found']);
    const anonymous = await fetch(api.url + EXPLAIN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(anonymous.status, 401);
    sql(`UPDATE profiles SET is_suspended = true WHERE id = '${owner.user.id}';`);
    assert.equal((await owner.ask(1)).status, 403);
    assert.equal(ai.calls.length, 0);
  });

  test('bad requests', async () => {
    const s = student();
    for (const over of [{ questionId: 'x' }, { sessionId: null }, { mode: 'solve' }, { lang: 'en' }]) assert.equal((await s.ask(1, 'simple', over)).status, 400, JSON.stringify(over));
    assert.deepEqual(code(await s.ask(2, 'why_wrong')), [400, 'not_wrong']);   // answered correctly
    assert.deepEqual(code(await s.ask(90, 'why_wrong')), [400, 'not_wrong']);  // left blank
    assert.equal((await s.ask(90)).status, 200);                               // a finished exam shows this key anyway
    assert.equal(ai.calls.length, 1);
  });

  test('practice: refused before the answer, allowed after it', async () => {
    const s = student({ exam: false });
    const started = await s.call('POST', '/api/learning/practice/start', { examSystem: 'dtm', subject: 'fizika', count: 5 });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const { sessionId } = started.body;
    const [first, second] = (await s.call('GET', `/api/learning/session/${sessionId}`)).body.questions;
    const ask = (question, mode = 'simple') => s.call('POST', EXPLAIN, { questionId: question.id, sessionId, mode, lang: 'uz' });
    assert.deepEqual(code(await ask(first)), [403, 'not_answered']);
    await s.call('POST', `/api/learning/session/${sessionId}/answer`, { questionId: first.id, answer: answerTo(questionById.get(first.id), false) });
    assert.equal((await ask(first, 'why_wrong')).status, 200);
    assert.deepEqual(code(await ask(second)), [403, 'not_answered']);
    // Finishing early does not open the questions that were not answered.
    await s.call('POST', `/api/learning/session/${sessionId}/finish`);
    assert.deepEqual(code(await ask(second)), [403, 'not_answered']);
    assert.equal((await ask(first, 'concept')).status, 200);
  });

  test('refused while an exam is open, also about an older session', async () => {
    const s = student();
    const [id] = sql(`SELECT create_exam_session('${TESTS.dtm2.id}');`, { role: 'authenticated', uid: s.user.id });
    const about = { questionId: TESTS.dtm2.questions[0].id, sessionId: id };
    const move = (expires, paused = 'NULL') => sql(`UPDATE test_sessions SET expires_at = now() + interval '${expires}', paused_at = ${paused} WHERE id = '${id}';`);
    assert.deepEqual(code(await s.ask(1, 'simple', about)), [403, 'exam_in_progress']);
    assert.deepEqual(code(await s.ask(1)), [403, 'exam_in_progress']);
    move('-2 minutes', "now() - interval '3 minutes'"); // a pause moves the end
    assert.deepEqual(code(await s.ask(1)), [403, 'exam_in_progress']);
    move('-2 minutes'); // over, but not graded yet: its own questions stay closed
    assert.deepEqual(code(await s.ask(1, 'simple', about)), [403, 'not_answered']);
    assert.equal(ai.calls.length, 0);
    assert.equal((await s.ask(1)).status, 200);
  });

  test('refused while the exam of the question is sealed by its schedule', async () => {
    const s = student();
    sql(`UPDATE mock_tests SET available_from = now() + interval '1 day' WHERE id = '${paper.id}';`);
    try { assert.deepEqual(code(await s.ask(1)), [403, 'answer_locked']); } finally { sql(`UPDATE mock_tests SET available_from = NULL WHERE id = '${paper.id}';`); }
    assert.equal(ai.calls.length, 0);
  });

  test('a session from before exam papers were stored uses the question as it is now', async () => {
    const s = student({ exam: false }); const id = uuid('explain:legacy'); const x = paper.questions[70];
    sql(`INSERT INTO test_sessions (id, user_id, test_id, session_type, status, started_at, completed_at, content_state) VALUES ('${id}', '${s.user.id}', '${paper.id}', 'exam', 'completed', now() - interval '2 days', now() - interval '2 days', 'legacy');
         INSERT INTO attempts (user_id, test_id, question_id, session_id, user_answer, is_correct) VALUES ('${s.user.id}', '${paper.id}', '${x.id}', '${id}', '${answerTo(x, false)}', false);`);
    assert.equal((await s.ask(71, 'why_wrong', { sessionId: id })).status, 200);
    assert.deepEqual(code(await s.ask(72, 'simple', { sessionId: id })), [404, 'not_found']);
  });

  test('free: three explanations, then the limit; what was received stays open', async () => {
    const s = student();
    for (let i = 1; i <= 3; i += 1) assert.equal((await s.ask(i, 'steps')).body.allowance.remaining, 3 - i);
    const limited = await s.ask(4, 'steps');
    assert.deepEqual(code(limited), [403, 'ai_limit']);
    assert.deepEqual(limited.body.allowance, { premium: false, used: 3, limit: 3, remaining: 0, period: 'account', premiumDaily: 30 });
    const calls = ai.calls.length;
    assert.equal((await s.ask(1, 'steps')).status, 200);
    assert.equal(ai.calls.length, calls);
    // Not a daily limit: tomorrow there are still none.
    sql(`UPDATE ai_explanation_requests SET day = day - 1 WHERE user_id = '${s.user.id}';`);
    assert.deepEqual(code(await s.ask(5, 'steps')), [403, 'ai_limit']);
  });

  test('another student gets the stored text without a provider call, and it counts for them', async () => {
    const a = student(); const b = student();
    const first = await a.ask(11, 'concept'); const calls = ai.calls.length;
    const second = await b.ask(11, 'concept');
    assert.deepEqual(second.body.explanation, first.body.explanation);
    assert.equal(ai.calls.length, calls);
    assert.equal(second.body.allowance.used, 1);
  });

  test('an edited question gets a new text, a finished exam keeps its own', async () => {
    const a = student(); await a.ask(13, 'concept');
    const id = paper.questions[12].id;
    sql(`UPDATE questions SET explanation_uz = explanation_uz || ' Yangi izoh.' WHERE id = '${id}';`);
    const b = student(); const calls = ai.calls.length;
    await a.ask(13, 'concept'); assert.equal(ai.calls.length, calls);
    await b.ask(13, 'concept'); assert.equal(ai.calls.length, calls + 1);
    assert.match(ai.calls.at(-1).body.messages[1].content, /Yangi izoh/);
  });

  test('a failure is not charged and can be tried again', async () => {
    const s = student();
    for (const [fault, status, expected] of [['http_500', 503, 'ai_unavailable'], ['http_401', 503, 'ai_unavailable'], ['network', 503, 'ai_unavailable'], ['http_429', 503, 'ai_busy'],
      ['timeout', 504, 'ai_timeout'], ['invalid_json', 502, 'ai_failed'], ['cut_off', 502, 'ai_failed'], ['wrong_answer', 502, 'ai_failed'], ['wrong_language', 502, 'ai_failed'], ['no_steps', 502, 'ai_failed']]) {
      ai.fault = fault;
      const r = await s.ask(20);
      assert.deepEqual(code(r), [status, expected], fault);
      assert.equal(r.body.allowance.used, 0, fault);
      assert.ok(!('explanation' in r.body));
    }
    ai.fault = null;
    assert.equal((await s.ask(20)).body.allowance.used, 1);
    const errors = stack.db.psql(`SELECT DISTINCT error_code FROM ai_explanation_requests WHERE user_id = '${s.user.id}' AND status = 'failed' ORDER BY 1;`);
    assert.deepEqual(errors, ['answer_mismatch', 'invalid_response', 'network', 'provider_down', 'rate_limited', 'refused', 'timeout']);
  });

  test('without a key: 503, nothing is counted, nobody is sent to the price list', async () => {
    const s = student(); delete process.env.GROQ_API_KEY;
    assert.deepEqual(code(await s.ask(30)), [503, 'ai_unavailable']);
    const a = await s.allowance();
    assert.equal(a.available, false); assert.equal(a.used, 0);
  });

  test('the same request several times at once is one provider call and one use', async () => {
    const s = student(); ai.delayMs = 150;
    const all = await Promise.all(Array.from({ length: 4 }, () => s.ask(31)));
    assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 200]);
    assert.equal(ai.calls.length, 1);
    assert.equal((await s.allowance()).used, 1);
  });

  test('two students at once share the call, both are counted', async () => {
    const a = student(); const b = student(); ai.delayMs = 150;
    const [x, y] = await Promise.all([a.ask(33), b.ask(33)]);
    assert.deepEqual([x.status, y.status, ai.calls.length], [200, 200, 1]);
    assert.deepEqual([x.body.allowance.used, y.body.allowance.used], [1, 1]);
  });

  test('different questions at once cannot pass the free limit', async () => {
    const s = student(); ai.delayMs = 100;
    const all = await Promise.all([41, 42, 43, 44, 45, 46].map((i) => s.ask(i)));
    assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 200, 403, 403, 403]);
    assert.equal(ai.calls.length, 3);
  });

  test('premium: a daily limit that is new the next day', async () => {
    const s = student({ premium: true });
    sql(`INSERT INTO ai_explanation_requests (user_id, question_id, cache_key, mode, lang, status, day)
         SELECT '${s.user.id}', '${paper.questions[0].id}', 'k' || i, 'simple', 'uz', 'done', learning_today() FROM generate_series(1, 30) i;`);
    const limited = await s.ask(51);
    assert.deepEqual(code(limited), [403, 'ai_limit']);
    assert.equal(limited.body.allowance.premium, true);
    sql(`UPDATE ai_explanation_requests SET day = day - 1 WHERE user_id = '${s.user.id}';`);
    assert.equal((await s.ask(51)).body.allowance.remaining, 29);
  });

  test('an expired subscription is a free account again', async () => {
    const s = student({ premium: true });
    for (let i = 53; i <= 56; i += 1) assert.equal((await s.ask(i)).status, 200);
    sql(`UPDATE profiles SET subscription_until = now() - interval '1 hour' WHERE id = '${s.user.id}';`);
    const r = await s.ask(57);
    assert.deepEqual(code(r), [403, 'ai_limit']);
    assert.equal(r.body.allowance.limit, 3);
    assert.equal((await s.ask(53)).status, 200);
  });

  test('every answer format', async () => {
    const s = student({ premium: true });
    const sid = takeExam(stack.db, s.user.id, TESTS.types, 1, () => false);
    for (const x of TESTS.types.questions) {
      const r = await s.call('POST', EXPLAIN, { questionId: x.id, sessionId: sid, mode: 'why_wrong', lang: 'ru' });
      assert.equal(r.status, 200, `${x.question_type} ${JSON.stringify(r.body)}`);
    }
  });

  test('a request whose server died does not block for good', async () => {
    const s = student(); ai.fault = 'http_500'; await s.ask(61); ai.fault = null;
    sql(`UPDATE ai_explanation_requests SET status = 'pending', created_at = now() - interval '3 minutes' WHERE user_id = '${s.user.id}';`);
    const r = await s.ask(61);
    assert.equal(r.status, 200); assert.equal(r.body.allowance.used, 1);
  });

  test('explanations and requests cannot be read by students', () => {
    for (const table of ['ai_explanations', 'ai_explanation_requests']) assert.equal(stack.db.tryPsql(`SELECT * FROM ${table};`, { role: 'authenticated', uid: uuid('explain:1') }).ok, false, table);
  });
});
