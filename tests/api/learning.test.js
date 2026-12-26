// The learning API on the real thing: Express, PostgREST and PostgreSQL with every migration,
// and ten students with different histories (tests/support). Needs POSTGREST_BIN.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { canRun, startLocalStack, startApi } from '../support/localStack.mjs';
import { seedBank, seedStudents, STUDENTS, TESTS, answerTo, questionById, uuid } from '../support/learningSeed.mjs';

const skip = canRun ? false : 'PostgreSQL server binaries or POSTGREST_BIN (a PostgREST binary, see tests/support/localStack.mjs) not available';
const L = '/api/learning/';
const NOBODY = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

let stack; let api; let users; const as = {};
const sql = (q) => stack.db.psql(q);
const used = (key) => sql(`SELECT metric || used FROM learning_usage WHERE user_id = '${users[key].id}' ORDER BY 1`);
const ok = (r, status = 200) => { assert.equal(r.status, status, JSON.stringify(r.body)?.slice(0, 300)); return r.body; };
const get = async (key, path) => ok(await as[key]('GET', L + path));
const post = (key, path, body = {}) => as[key]('POST', L + path, body);
// A question whose answer can be worked out: of the seeded papers, or of the original bank.
const keyOf = (q) => { const known = questionById.get(q.id); if (known) return (right) => answerTo(known, right); const [i] = sql(`SELECT correct_option_index FROM questions WHERE id = '${q.id}'`); return (right) => (right ? i : String((Number(i) + 1) % 4)); };
let extra = 0;
function newStudent() { const key = `x${extra += 1}`; users[key] = stack.createUser({ email: `${key}@test.local`, name: key }); as[key] = api.as(users[key]); return key; }

describe('learning API', { skip }, () => {
  before(async () => {
    stack = await startLocalStack();
    seedBank(stack); users = seedStudents(stack);
    api = await startApi(stack);
    for (const key of STUDENTS) as[key] = api.as(users[key]);
  });
  after(async () => { await api?.stop(); await stack?.stop(); });

  test('nothing without signing in, or for a suspended account', async () => {
    const paths = [['GET', 'summary'], ['GET', 'options'], ['GET', 'goals'], ['GET', 'weak-topics'], ['GET', 'reviews'], ['GET', 'bookmarks'], ['GET', 'history'], ['GET', `session/${NOBODY}`],
      ['POST', 'goals'], ['POST', 'daily/start'], ['POST', 'practice/start'], ['POST', 'review/start'], ['POST', 'retry/start'], ['POST', `session/${NOBODY}/answer`], ['POST', `session/${NOBODY}/finish`]];
    const key = newStudent(); sql(`UPDATE profiles SET is_suspended = true WHERE id = '${users[key].id}'`);
    for (const [method, path] of paths) {
      assert.equal((await fetch(api.url + L + path, { method })).status, 401, path);
      assert.equal((await fetch(api.url + L + path, { method, headers: { Authorization: 'Bearer a.b.c' } })).status, 401, path);
      assert.equal((await as[key](method, L + path, method === 'POST' ? {} : undefined)).status, 403, path);
    }
  });

  describe('the summary of each student', () => {
    const at = {};
    test('is answered for all of them', async () => {
      for (const key of STUDENTS) {
        const s = at[key] = await get(key, 'summary');
        assert.equal(s.premium, ['premium', 'substantial', 'tomorrow', 'nodate'].includes(key), key);
        assert.deepEqual([s.usage.practice.limit, s.usage.review.limit], s.premium ? [null, null] : [20, 10], key);
        assert.equal(s.daily.status, 'not_started', key); assert.equal(s.daily.available, true, key);
        assert.doesNotMatch(JSON.stringify(s), /correctOptionIndex|correctAnswer|explanation/, key);
        assert.ok(s.weak.topics.length <= 3 && s.weak.topics.every((t) => t.category !== 'strong' && t.accuracy !== null), key);
        assert.ok(s.nextAction.kind, key);
      }
    });
    test('without answers: no figures; with answers: the topics this student is weak in', () => {
      for (const key of ['new', 'nohistory']) assert.deepEqual([at[key].weak.status, at[key].weak.topics, at[key].reviews.total, at[key].lastExam], ['insufficient', [], 0, null], key);
      assert.equal(at.new.nextAction.kind, 'daily');
      for (const key of ['returning', 'premium', 'substantial']) {
        assert.equal(at[key].weak.status, 'ready', key);
        assert.ok(at[key].reviews.due > 0 && at[key].lastExam.score > 0, key);
      }
      // Trigonometriya, Geometriya and Optika are answered worst in the seed.
      assert.ok(at.substantial.weak.topics.some((t) => ['geometriya', 'trigonometriya', 'optika'].includes(t.topic)), JSON.stringify(at.substantial.weak.topics.map((t) => t.topic)));
    });
    test('a question bank without topics gives no weak topics, and never a made-up one', () => {
      assert.deepEqual([at.untagged.weak.topics, at.untagged.weak.status, at.untagged.scope.examSystem], [[], 'untagged', 'milliy_sertifikat']);
      assert.ok(at.untagged.reviews.due > 0);
    });
    test('goals, used-up allowance, ended premium', () => {
      assert.deepEqual([at.exhausted.usage.practice.remaining, at.exhausted.usage.review.remaining], [0, 0]);
      assert.deepEqual([at.tomorrow.goal.daysLeft, at.nodate.goal.daysLeft, at.nodate.goal.examDateKind, at.nohistory.goal.examDateKind], [1, null, 'unknown', 'approximate']);
      assert.deepEqual([at.expired.premium, at.expired.reviews.total > 0, at.expired.lastExam.maxScore], [false, true, 189]);
      assert.deepEqual(at.premium.scope.subjects.sort(), ['fizika', 'matematika', 'ona_tili', 'tarix']);
    });
    test('takes less than 300 ms once warm', async () => {
      const ms = [];
      for (let i = 0; i < 6; i++) { const t = performance.now(); await get('substantial', 'summary'); ms.push(performance.now() - t); }
      ms.sort((a, b) => a - b);
      assert.ok(ms[2] < 300, ms.map(Math.round).join());
    });
  });

  test('options: only exams and topics that have questions', async () => {
    const [free, pro] = [await get('new', 'options'), await get('premium', 'options')];
    assert.deepEqual(free.exams.map((e) => e.system).sort(), ['dtm', 'milliy_sertifikat']);
    const dtm = free.exams.find((e) => e.system === 'dtm');
    assert.deepEqual([dtm.subjects, dtm.pairs.map((p) => p.join()).sort()], [['fizika', 'ingliz_tili', 'matematika', 'ona_tili', 'tarix'], ['matematika,fizika', 'matematika,ingliz_tili']]);
    const n = (o) => o.topics.filter((t) => t.examSystem === 'dtm').reduce((a, t) => a + t.count, 0);
    assert.equal(n(pro) - n(free), 90, 'the premium paper');
    assert.deepEqual([free.premium, pro.premium, free.settings.practice_free_daily], [false, true, 20]);
  });

  test('goals: checked, saved, and used at once', async () => {
    const key = newStudent();
    assert.equal((await get(key, 'goals')).status, 'pending');
    const bad = await post(key, 'goals', { examSystem: 'dtm', subjects: ['matematika'], targetScore: 500, examDateKind: 'exact', examDate: '2020-01-01' });
    assert.deepEqual([bad.status, bad.body.code, bad.body.fields], [400, 'invalid_goal', { subjects: 'pair', targetScore: 'score_range', examDate: 'past' }]);
    assert.equal((await get(key, 'goals')).status, 'pending', 'nothing was saved');
    const saved = ok(await post(key, 'goals', { examSystem: 'dtm', subjects: ['matematika', 'ingliz_tili'], targetScore: '150,5', studyDays: [1, 3], minutesPerDay: 30, status: 'completed' }));
    assert.deepEqual([saved.status, saved.targetScore, saved.subjects, saved.studyDays], ['completed', 150.5, ['matematika', 'ingliz_tili'], [1, 3]]);
    assert.equal(ok(await post(key, 'goals', { status: 'skipped' })).status, 'completed');
    const s = await get(key, 'summary');
    assert.deepEqual([s.scope.main, s.mock.id], [['matematika', 'ingliz_tili'], TESTS.dtmEng.id], 'the paper with this pair of subjects');
    assert.equal(ok(await post(key, 'goals', [])).status, 'completed');
  });

  describe('starting a set', () => {
    const bad = [
      [{}, 400], [{ count: 0 }, 400], [{ count: 51 }, 400], [{ count: 2.5 }, 400], [{ count: '10; drop' }, 400], [{ count: 5, examSystem: 'toefl' }, 400], [{ count: 5, subject: '' }, 400], [{ count: 5, subject: 7 }, 400],
      [{ count: 5, difficulties: ['x'] }, 400], [{ count: 5, difficulties: 'easy' }, 400], [{ count: 5, topics: 'algebra' }, 400], [{ count: 5, topics: ['algebra'] }, 400], [{ count: 5, topics: [null] }, 400], [{ count: 5, subject: 'matematika', topics: [{ topic: 'algebra' }] }, 400],
      [{ count: 5, focus: 'strong' }, 400], [{ count: 5, subject: 'astronomiya' }, 404],
    ];
    test('invalid requests are refused', async () => {
      const key = newStudent();
      for (const [body, status] of bad) assert.equal((await post(key, 'practice/start', body)).status, status, JSON.stringify(body));
      for (const body of [{}, { questionIds: [] }, { questionIds: ['x'] }, { questionIds: 'x' }, { questionIds: Array(201).fill(NOBODY) }, { sessionId: 'x' }]) assert.equal((await post(key, 'retry/start', body)).status, 400, JSON.stringify(body).slice(0, 60));
      assert.equal((await post(key, 'retry/start', { questionIds: [NOBODY] })).status, 404);
      assert.equal((await post(key, 'retry/start', { sessionId: NOBODY })).body.code, 'no_questions');
      assert.equal((await post(key, 'review/start', { subject: 5 })).status, 400);
      assert.deepEqual([(await post(key, 'review/start')).status, (await post(key, 'review/start')).body.code], [404, 'nothing_due']);
      assert.equal(sql(`SELECT count(*) FROM test_sessions WHERE user_id = '${users[key].id}'`)[0], '0');
    });
    test('premium features are refused for a free account, by the server', async () => {
      const two = [{ subject: 'matematika', topic: 'algebra' }, { subject: 'fizika', topic: 'optika' }];
      for (const body of [{ count: 30 }, { count: 50 }, { count: 21 }, { count: 5, topics: two }, { count: 5, focus: 'weak' }]) {
        for (const key of ['returning', 'expired']) { const r = await post(key, 'practice/start', body); assert.deepEqual([r.status, r.body.code], [403, 'subscription_required'], JSON.stringify(body)); }
      }
      assert.equal(ok(await post('premium', 'practice/start', { count: 50 })).count, 50);
      const mixed = ok(await post('premium', 'practice/start', { count: 10, examSystem: 'dtm', topics: two }));
      const s = await get('premium', `session/${mixed.sessionId}`);
      assert.deepEqual([...new Set(s.questions.map((q) => `${q.subject}|${q.topic}`))].sort(), ['fizika|optika', 'matematika|algebra']);
      const weak = ok(await post('substantial', 'practice/start', { count: 10, focus: 'weak' }));
      const topics = (await get('substantial', 'weak-topics')).all.filter((t) => ['weak', 'medium'].includes(t.category)).slice(0, 5).map((t) => t.topic);
      assert.ok((await get('substantial', `session/${weak.sessionId}`)).questions.every((q) => topics.includes(q.topic)));
      const free = await get('returning', 'weak-topics');
      assert.equal('all' in free, false); assert.ok(free.topics.length <= 3);
    });
    test('the set fits what is left of the allowance and of the bank', async () => {
      const key = newStudent();
      sql(`INSERT INTO learning_usage VALUES ('${users[key].id}', learning_today(), 'practice', 17)`);
      const r = ok(await post(key, 'practice/start', { count: 10, examSystem: 'dtm', subject: 'matematika', topics: ['algebra'], difficulties: ['easy'] }));
      assert.deepEqual([r.count, r.requested, r.limitedBy], [3, 10, 'allowance']);
      const s = await get(key, `session/${r.sessionId}`);
      assert.ok(s.questions.every((q) => q.subject === 'matematika' && q.topic === 'algebra' && q.difficulty === 'easy'));
      const small = ok(await post('premium', 'practice/start', { count: 50, examSystem: 'milliy_sertifikat', subject: 'fizika' }));
      assert.deepEqual([small.count, small.limitedBy], [30, 'bank']);
      const none = await post('exhausted', 'practice/start', { count: 5 });
      assert.deepEqual([none.status, none.body.code, none.body.usage.practice.remaining], [403, 'practice_limit', 0]);
      const reviews = await post('exhausted', 'review/start');
      assert.deepEqual([reviews.status, reviews.body.code], [403, 'review_limit']);
    });
  });

  test('the daily set: one per day, 5 reviews, 3 weak, 2 mixed; free, also with nothing left', async () => {
    const all = (await Promise.all([1, 2, 3, 4].map(() => post('returning', 'daily/start')))).map((r) => ok(r));
    assert.equal(new Set(all.map((r) => r.sessionId)).size, 1);
    const s = await get('returning', `session/${all[0].sessionId}`);
    assert.deepEqual([s.kind, s.questions.length, s.config.composition], ['daily', 10, { review: 5, weak: 3, mixed: 2, target: 10 }]);
    let last; for (const q of s.questions) last = ok(await post('returning', `session/${s.id}/answer`, { questionId: q.id, answer: keyOf(q)(true), timeMs: 5000 }));
    assert.deepEqual([last.status, last.isCorrect, last.progress, last.usage.practice.used, last.usage.review.used], ['completed', true, { answered: 10, total: 10, correct: 10 }, 0, 5]);
    const after = await get('returning', 'summary');
    assert.deepEqual([after.daily.status, after.daily.correct, after.daily.sessionId], ['completed', 10, s.id]);
    assert.notEqual(after.nextAction.kind, 'daily');
    assert.equal(ok(await post('returning', 'daily/start')).sessionId, s.id);

    const d = ok(await post('exhausted', 'daily/start'));
    const e = await get('exhausted', `session/${d.sessionId}`);
    assert.deepEqual([e.questions.length, e.config.composition.review], [10, 0], 'no reviews left today: other questions instead');
    ok(await post('exhausted', `session/${e.id}/answer`, { questionId: e.questions[0].id, answer: keyOf(e.questions[0])(false) }));
    assert.deepEqual(used('exhausted'), ['practice20', 'review10']);
    assert.deepEqual((await get('exhausted', 'summary')).nextAction, { kind: 'continue_daily', sessionId: e.id, answered: 1, total: 10 });
  });

  test('a new student\'s first set', async () => {
    const r = ok(await post('new', 'daily/start'));
    const s = await get('new', `session/${r.sessionId}`);
    assert.deepEqual([s.questions.length, new Set(s.questions.map((q) => q.id)).size], [10, 10]);
    assert.doesNotMatch(JSON.stringify(s.questions), /correct|explanation/i);
  });

  test('answering: checked, kept, repeated and finished', async () => {
    const key = newStudent();
    const ids = TESTS.types.questions.map((q) => q.id);
    sql(`INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct) SELECT '${users[key].id}', '${TESTS.types.id}', q, 'x', true FROM unnest(ARRAY['${ids.join("','")}']::uuid[]) q`);
    const { sessionId } = ok(await post(key, 'retry/start', { questionIds: ids }));
    const send = (body, who = key) => post(who, `session/${sessionId}/answer`, body);
    for (const body of [{}, { questionId: 'x', answer: '1' }, { questionId: ids[0] }, { questionId: ids[0], answer: '' }, { questionId: ids[0], answer: -1 }, { questionId: ids[0], answer: 'x'.repeat(2001) }]) assert.equal((await send(body)).status, 400, JSON.stringify(body).slice(0, 80));
    assert.deepEqual([(await send({ questionId: NOBODY, answer: '1' })).status, (await post(key, 'session/x/answer', {})).status, (await as[key]('GET', `${L}session/x`)).status], [404, 400, 400]);
    // Each type as the page sends it: an index, text, a list, a two-part object as text.
    for (const q of TESTS.types.questions) {
      const text = answerTo(q);
      const answer = q.question_type === 'multi_select' ? JSON.parse(text) : q.correct_option_index !== null ? q.correct_option_index : text;
      if (q.order_num === 8) break;
      const r = ok(await send({ questionId: q.id, answer, timeMs: 1500 }));
      assert.deepEqual([r.isCorrect, r.repeated, r.status], [true, false, 'in_progress'], q.question_type);
      assert.match(r.explanationUz, /qo'shamiz/);
    }
    const again = ok(await send({ questionId: ids[0], answer: answerTo(TESTS.types.questions[0], false) }));
    assert.deepEqual([again.isCorrect, again.repeated, again.progress.answered], [true, true, 7]);
    const open = await get(key, 'history');
    assert.deepEqual([open.unfinished.map((x) => x.id), open.unfinished[0].answered], [[sessionId], 7]);
    assert.equal((await get(key, 'summary')).unfinishedPractice.id, sessionId);

    // Nobody else's.
    const other = newStudent();
    assert.deepEqual([(await as[other]('GET', `${L}session/${sessionId}`)).status, (await send({ questionId: ids[7], answer: '1' }, other)).status, (await post(other, `session/${sessionId}/finish`)).status], [404, 404, 404]);

    // Finished with one question open: its key stays closed, by every route.
    assert.deepEqual(ok(await post(key, `session/${sessionId}/finish`)), { status: 'completed' });
    const s = await get(key, `session/${sessionId}`);
    assert.deepEqual([s.status, s.summary.answered, s.summary.correct, s.summary.seconds, s.questions[7].result], ['completed', 7, 7, 11, null]);
    const late = await send({ questionId: ids[7], answer: '1' });
    assert.deepEqual([late.status, late.body.code], [409, 'session_closed']);
    assert.deepEqual(used(key), []);
    assert.equal((await get(key, 'history')).completed[0].id, sessionId);
  });

  test('exam routes refuse a learning session and give nothing away', async () => {
    for (const finished of [false, true]) {
      const key = newStudent();
      const { sessionId } = ok(await post(key, 'practice/start', { count: 5, examSystem: 'dtm', subject: 'fizika' }));
      const questionId = (await get(key, `session/${sessionId}`)).questions[0].id;
      if (finished) { ok(await post(key, `session/${sessionId}/answer`, { questionId, answer: '0' })); ok(await post(key, `session/${sessionId}/finish`)); }
      const before = sql(`SELECT status || coalesce(score::text, '-') FROM test_sessions WHERE id = '${sessionId}'`);
      for (const path of ['submit-exam', 'exam/review', 'exam/state', 'exam/save', 'exam/pause', 'exam/resume', 'exam/pdf', 'get-exam-questions', 'grade-answer', 'check-answer']) {
        const r = await as[key]('POST', `/api/${path}`, { sessionId, questionId, answers: { [questionId]: 0 }, userAnswer: '0', testId: TESTS.dtm1.id, items: [], reason: 'manual' });
        assert.ok(r.status >= 400 && r.status < 500, `${path}: ${r.status} ${JSON.stringify(r.body)?.slice(0, 200)}`);
        assert.doesNotMatch(JSON.stringify(r.body), /explanation|correctOption|correct_option|qo'shamiz/i, path);
      }
      assert.deepEqual(sql(`SELECT status || coalesce(score::text, '-') FROM test_sessions WHERE id = '${sessionId}'`), before);
    }
  });

  test('an exam from start to result still works, and its mistakes are due tomorrow', async () => {
    const key = newStudent(); const t = TESTS.types;
    const started = ok(await as[key]('POST', '/api/start-exam', { testId: t.id }));
    const sessionId = started.sessionId || started.session?.id;
    const locked = await post(key, 'retry/start', { questionIds: [t.questions[0].id] });
    assert.equal(locked.status, 404, 'its questions cannot be practised meanwhile');
    assert.equal((await get(key, 'summary')).nextAction.kind, 'continue_exam');
    const answers = Object.fromEntries(t.questions.map((q) => [q.id, q.correct_option_index !== null ? Number(answerTo(q, q.order_num !== 1)) : answerTo(q)]));
    ok(await as[key]('POST', '/api/submit-exam', { sessionId, answers }));
    const s = await get(key, 'summary');
    assert.deepEqual([s.lastExam.score, s.lastExam.maxScore, s.reviews.upcoming, s.reviews.due], [7, 8, 1, 0]);
    assert.deepEqual(used(key), []);
  });

  test('the revision list: filters, pages, and ten a day for a free account', async () => {
    const r = await get('expired', 'reviews?status=due&limit=3');
    assert.deepEqual([r.items.length, r.items.every((i) => i.state === 'due')], [3, true]);
    assert.doesNotMatch(JSON.stringify(r), /correctOption|correctAnswer|explanation/);
    const next = await get('expired', 'reviews?status=due&limit=3&offset=3');
    assert.equal(new Set([...r.items, ...next.items].map((i) => i.questionId)).size, 6);
    const { subject, topic } = r.topics[0];
    assert.ok((await get('expired', `reviews?subject=${subject}&topic=${encodeURIComponent(topic)}`)).items.every((i) => i.subject === subject && i.topic === topic));
    for (const q of ['status=x', `subject=${'x'.repeat(201)}`, 'subject=a&subject=b']) assert.equal((await as.expired('GET', `${L}reviews?${q}`)).status, 400, q);

    const started = ok(await post('expired', 'review/start', { count: 50 }));
    assert.equal(started.count, 10);
    const s = await get('expired', `session/${started.sessionId}`);
    for (const q of s.questions) assert.equal(ok(await post('expired', `session/${s.id}/answer`, { questionId: q.id, answer: keyOf(q)(true) })).review.result, 'advanced');
    assert.deepEqual([used('expired'), (await get('expired', 'reviews')).reviewedToday, (await post('expired', 'review/start')).body.code], [['review10'], 10, 'review_limit']);
    // Premium has no such limit.
    const pro = ok(await post('substantial', 'review/start', { count: 50 }));
    assert.ok(pro.count > 10, String(pro.count));
  });

  test('the mistakes of a set again, and bookmarks', async () => {
    const key = newStudent();
    const { sessionId } = ok(await post(key, 'practice/start', { count: 5, examSystem: 'dtm', subject: 'tarix' }));
    const { questions } = await get(key, `session/${sessionId}`);
    for (const [i, q] of questions.entries()) ok(await post(key, `session/${sessionId}/answer`, { questionId: q.id, answer: keyOf(q)(i > 1) }));
    const again = ok(await post(key, 'retry/start', { sessionId }));
    const s = await get(key, `session/${again.sessionId}`);
    assert.deepEqual(s.questions.map((q) => q.id).sort(), questions.slice(0, 2).map((q) => q.id).sort());
    const fixed = ok(await post(key, `session/${s.id}/answer`, { questionId: s.questions[0].id, answer: keyOf(s.questions[0])(true) }));
    assert.deepEqual([fixed.review.result, fixed.usage.practice.used], ['unchanged', 5]);
    assert.equal((await get(key, `session/${s.id}`)).summary.recovered, 1);
    const other = newStudent();
    assert.equal((await post(other, 'retry/start', { sessionId })).status, 404);
    sql(`INSERT INTO bookmarks (user_id, question_id, note_text) VALUES ('${users[key].id}', '${questions[0].id}', 'qayta')`);
    const { items } = await get(key, 'bookmarks');
    assert.deepEqual([items.length, items[0].questionId, items[0].note, items[0].available], [1, questions[0].id, 'qayta', true]);
    assert.doesNotMatch(JSON.stringify(items), /correct|explanation/i);
    assert.equal((await get(other, 'bookmarks')).items.length, 0);
  });

  test('a paid paper is not practised without premium', async () => {
    const pro = TESTS.dtmPro.questions[0].id; const key = newStudent();
    assert.equal((await post(key, 'retry/start', { questionIds: [pro] })).status, 404);
    // A retry is of questions the student was given; premium finds new ones in topic practice.
    const payer = newStudent(); sql(`UPDATE profiles SET subscription_tier = 'pro', subscription_until = now() + interval '1 day' WHERE id = '${users[payer].id}'`);
    assert.equal((await post(payer, 'retry/start', { questionIds: [pro] })).status, 404);
    for (const k of [key, payer]) sql(`INSERT INTO bookmarks (user_id, question_id) VALUES ('${users[k].id}', '${pro}')`);
    assert.equal(ok(await post(payer, 'retry/start', { questionIds: [pro] })).count, 1);
    assert.ok(uuid('dtmPro') === TESTS.dtmPro.id);
  });

  test('text the database cannot store is refused before it gets there', async () => {
    const key = newStudent();
    for (const text of ['a\0b', '\ud800']) {
      for (const [path, body] of [['practice/start', { count: 5, subject: text }], ['practice/start', { count: 5, subject: 'matematika', topics: [text] }], [`session/${NOBODY}/answer`, { questionId: NOBODY, answer: text }], ['goals', { subjects: [text] }]]) {
        const r = await post(key, path, body);
        assert.deepEqual([r.status, r.body.code], [400, 'invalid_request'], `${path} ${JSON.stringify(body)}`);
      }
    }
    assert.equal((await as[key]('GET', `${L}reviews?subject=%00`)).status, 400);
    assert.equal((await post(key, 'practice/start', { count: 5, examSystem: 'dtm', source: { a: 1 } })).status, 200, 'not text: the default is stored');
    assert.equal(sql(`SELECT learning_config->>'source' FROM test_sessions WHERE user_id = '${users[key].id}'`)[0], 'practice');
  });

  test('the short diagnostic lets two topics be judged', async () => {
    const key = newStudent(); ok(await post(key, 'goals', { examSystem: 'dtm', subjects: ['matematika', 'fizika'] }));
    const { sessionId, count } = ok(await post(key, 'practice/start', { count: 10, source: 'diagnostic' })); assert.equal(count, 10);
    const { questions } = await get(key, `session/${sessionId}`);
    for (const q of questions) ok(await post(key, `session/${sessionId}/answer`, { questionId: q.id, answer: keyOf(q)(false) }));
    const weak = await get(key, 'weak-topics');
    assert.deepEqual([weak.status, weak.topics.length, weak.topics.every((t) => t.total === 5 && t.available > 0)], ['ready', 2, true], JSON.stringify(weak));
    // One of them is finished today: the next step is the other one.
    const done = ok(await post(key, 'practice/start', { count: 5, examSystem: 'dtm', subject: weak.topics[0].subject, topics: [weak.topics[0].topic] }));
    for (const q of (await get(key, `session/${done.sessionId}`)).questions) ok(await post(key, `session/${done.sessionId}/answer`, { questionId: q.id, answer: keyOf(q)(false) }));
    const daily = ok(await post(key, 'daily/start'));
    for (const q of (await get(key, `session/${daily.sessionId}`)).questions) ok(await post(key, `session/${daily.sessionId}/answer`, { questionId: q.id, answer: keyOf(q)(true) }));
    const s = await get(key, 'summary');
    const first = s.weak.topics.find((t) => !t.doneToday);
    assert.deepEqual([s.nextAction.kind, s.nextAction.topic.topic], ['weak_topic', first.topic]);
    assert.ok(s.weak.topics.some((t) => t.doneToday && t.topic === weak.topics[0].topic) || !s.weak.topics.some((t) => t.topic === weak.topics[0].topic));
    const plan = await get(key, 'plan');
    assert.deepEqual([plan.today[0].kind, plan.today[0].topic], ['topic', first.topic], 'the free plan says the same');
  });

  test('unfinished sets: only with an answer in them; yesterday\'s daily set too', async () => {
    const key = newStudent(); const id = users[key].id;
    ok(await post(key, 'practice/start', { count: 5, examSystem: 'dtm', subject: 'fizika' }));
    assert.deepEqual([(await get(key, 'history')).unfinished, (await get(key, 'summary')).unfinishedPractice], [[], null], 'only opened');
    const { sessionId } = ok(await post(key, 'daily/start'));
    const [q] = (await get(key, `session/${sessionId}`)).questions;
    ok(await post(key, `session/${sessionId}/answer`, { questionId: q.id, answer: keyOf(q)(true) }));
    assert.deepEqual([(await get(key, 'history')).unfinished, (await get(key, 'summary')).nextAction.kind], [[], 'continue_daily'], 'today\'s has its own card');
    sql(`UPDATE daily_sets SET day = day - 1 WHERE user_id = '${id}'`);
    const s = await get(key, 'summary');
    assert.deepEqual([s.daily.status, s.unfinishedPractice.id, s.nextAction.kind, s.nextAction.practiceKind], ['not_started', sessionId, 'continue_practice', 'daily']);
    sql(`UPDATE daily_sets SET day = day - 1 WHERE user_id = '${id}'`);
    assert.equal((await get(key, 'summary')).unfinishedPractice, null, 'older ones are over');
  });

  test('daily reviews are of the student\'s exam, however many others are waiting', async () => {
    const key = newStudent(); const id = users[key].id;
    ok(await post(key, 'goals', { examSystem: 'dtm', subjects: ['matematika', 'fizika'] }));
    const due = (ids, days) => sql(`INSERT INTO review_items (user_id, question_id, due_on, first_wrong_on, last_wrong_on) SELECT '${id}', q, learning_today() - ${days}, learning_today() - 9, learning_today() - 9 FROM unnest(ARRAY['${ids.join("','")}']::uuid[]) q`);
    due([...TESTS.types.questions, ...TESTS.untagged.questions].map((x) => x.id), 5);
    const mine = TESTS.dtm1.questions.slice(40, 43).map((x) => x.id); due(mine, 0);
    const { sessionId } = ok(await post(key, 'daily/start'));
    const ids = (await get(key, `session/${sessionId}`)).questions.map((x) => x.id);
    assert.deepEqual(ids.slice(0, 3).sort(), [...mine].sort());
    assert.equal(sql(`SELECT count(*) FROM learning_questions WHERE id = ANY(ARRAY['${ids.join("','")}']::uuid[]) AND exam_system = 'dtm'`)[0], '10');
  });

  test('a paper with the main subjects the other way round is the second choice', async () => {
    const key = newStudent(); ok(await post(key, 'goals', { examSystem: 'dtm', subjects: ['ingliz_tili', 'matematika'] }));
    assert.equal((await get(key, 'summary')).mock.id, TESTS.dtmEng.id, 'the only one there is');
    const mock = (id, subject) => `INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count, created_at) VALUES ('${id}', 'T', '${subject}', 'dtm', false, 180, 1, now() - interval '300 days');
      INSERT INTO questions (test_id, order_num, text, status, options, correct_option_index) VALUES ('${id}', 1, 'q', 'published', '["1","2"]', 0);`;
    const right = 'eeeeeeee-0000-4000-8000-000000000001';
    sql(mock(right, 'Ingliz tili|Matematika'));
    const fresh = newStudent(); ok(await post(fresh, 'goals', { examSystem: 'dtm', subjects: ['ingliz_tili', 'matematika'] }));
    const got = sql(`SELECT m->>'id' FROM jsonb_array_elements(learning_catalog(false)->'mocks') m WHERE m->'subjects' = '["ingliz_tili", "matematika"]'`);
    assert.deepEqual(got, [right]);
    sql(`UPDATE mock_tests SET is_hidden = true WHERE id = '${right}'`);
  });
});
