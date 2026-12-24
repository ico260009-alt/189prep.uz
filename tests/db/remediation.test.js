// Security regression tests for migration 008 (docs/security-remediation/). Each test
// names the security property, exercises the real SQL functions/policies/triggers on a
// throwaway PostgreSQL with every migration applied, and pairs the refused case with the
// legitimate one. Skipped automatically when no PostgreSQL binaries are installed.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';

const U = {
  s1: 'c1000000-0000-4000-8000-000000000001',   // sits exams
  s2: 'c1000000-0000-4000-8000-000000000002',   // never sits the exam
  s3: 'c1000000-0000-4000-8000-000000000003',   // concurrency
  pro: 'c1000000-0000-4000-8000-000000000004',
  admin: 'c1000000-0000-4000-8000-000000000005',
  susp: 'c1000000-0000-4000-8000-000000000006', // suspended during the tests
  essay: 'c1000000-0000-4000-8000-000000000007',
};
const T = {
  open: 'd1000000-0000-4000-8000-000000000001',    // unscheduled, free
  live: 'd1000000-0000-4000-8000-000000000002',    // scheduled, window open now
  future: 'd1000000-0000-4000-8000-000000000003',  // opens in 2 days
  closed: 'd1000000-0000-4000-8000-000000000004',  // window closed yesterday
  resched: 'd1000000-0000-4000-8000-000000000005', // scheduled during the test
  race: 'd1000000-0000-4000-8000-000000000006',
  prem: 'd1000000-0000-4000-8000-000000000007',
};
const Q = {
  open1: 'e1000000-0000-4000-8000-000000000001',
  open2: 'e1000000-0000-4000-8000-000000000002',
  live: 'e1000000-0000-4000-8000-000000000003',
  future: 'e1000000-0000-4000-8000-000000000004',
  closed: 'e1000000-0000-4000-8000-000000000005',
  resched: 'e1000000-0000-4000-8000-000000000006',
  race: 'e1000000-0000-4000-8000-000000000007',
  prem: 'e1000000-0000-4000-8000-000000000008',
  essay: 'e1000000-0000-4000-8000-000000000009',
};

let db;
const as = (uid, sql) => db.tryPsql(sql, { role: 'authenticated', uid });
const asService = (sql) => db.tryPsql(sql, { role: 'service_role' });
const one = (sql) => db.psql(sql)[0];

function seed() {
  const users = Object.entries(U).map(([k, id]) => `('${id}', '${k}@example.com')`).join(',');
  db.psql(`
    INSERT INTO auth.users (id, email) VALUES ${users};
    UPDATE public.profiles SET subscription_tier = 'pro', subscription_until = now() + interval '30 days' WHERE id = '${U.pro}';
    UPDATE public.profiles SET role = 'admin' WHERE id = '${U.admin}';

    INSERT INTO public.mock_tests (id, title, subject, exam_system, duration_minutes, is_premium, is_hidden, available_from, available_until, question_count) VALUES
      ('${T.open}',    'Open',    'OpenSubj',    'dtm', 60, false, false, NULL, NULL, 3),
      ('${T.live}',    'Live',    'LiveSubj',    'dtm', 60, false, false, now() - interval '1 hour', now() + interval '1 day', 1),
      ('${T.future}',  'Future',  'FutureSubj',  'dtm', 60, false, false, now() + interval '2 days', NULL, 1),
      ('${T.closed}',  'Closed',  'ClosedSubj',  'dtm', 60, false, false, now() - interval '3 days', now() - interval '1 day', 1),
      ('${T.resched}', 'Resched', 'ReschedSubj', 'dtm', 60, false, false, NULL, NULL, 1),
      ('${T.race}',    'Race',    'RaceSubj',    'dtm', 60, false, false, NULL, NULL, 1),
      ('${T.prem}',    'Prem',    'PremSubj',    'dtm', 60, true,  false, NULL, NULL, 1);

    INSERT INTO public.questions (id, test_id, order_num, text, options, correct_option_index, correct_answer_text, question_type, explanation_uz, status) VALUES
      ('${Q.open1}',   '${T.open}',    1, 'o1', '["a","b","c","d"]', 2, NULL, 'mcq', 'izoh', 'published'),
      ('${Q.open2}',   '${T.open}',    2, 'o2', NULL, NULL, '42', 'written', NULL, 'published'),
      ('${Q.live}',    '${T.live}',    1, 'l1', '["a","b","c"]', 1, NULL, 'mcq', NULL, 'published'),
      ('${Q.future}',  '${T.future}',  1, 'f1', '["a","b","c"]', 2, NULL, 'mcq', NULL, 'published'),
      ('${Q.closed}',  '${T.closed}',  1, 'c1', '["a","b","c"]', 0, NULL, 'mcq', NULL, 'published'),
      ('${Q.resched}', '${T.resched}', 1, 'r1', '["a","b","c"]', 1, NULL, 'mcq', NULL, 'published'),
      ('${Q.race}',    '${T.race}',    1, 'x1', '["a","b","c","d"]', 3, NULL, 'mcq', NULL, 'published'),
      ('${Q.prem}',    '${T.prem}',    1, 'p1', '["a","b"]', 1, NULL, 'mcq', NULL, 'published'),
      ('${Q.essay}',   '${T.open}',    3, 'Esse yozing', NULL, NULL, NULL, 'essay', NULL, 'published');
  `);
}

const practice = (uid, ids) => as(uid, `SELECT public.create_practice_session(ARRAY[${ids.map((i) => `'${i}'`).join(',')}]::uuid[]);`);
const check = (uid, sid, qid, answer) => as(uid, `SELECT public.check_practice_answer('${sid}', '${qid}', ${answer === null ? 'NULL' : `'${answer}'`});`);
const startExam = (uid, testId) => as(uid, `SELECT public.create_exam_session('${testId}');`);
const finishExam = (uid, sid) => asService(`SELECT public.finalize_exam_submission('${sid}', '${uid}', 0, '[]'::jsonb, 60);`);
const attemptsOf = (uid, qid) => one(`SELECT count(*) FROM public.attempts WHERE user_id = '${uid}' AND question_id = '${qid}';`);

describe('security remediation (migration 008)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    seed();
  });
  after(() => db && db.stop());

  describe('SEC-01: answer keys of a live exam are sealed', () => {
    let earlySession; let examSession;

    test('property: a practice session made BEFORE the exam cannot reveal the key once the exam is in progress', () => {
      const p = practice(U.s1, [Q.open1, Q.open2]);
      assert.equal(p.ok, true, p.err);
      earlySession = p.out[0];
      const e = startExam(U.s1, T.open);
      assert.equal(e.ok, true, e.err);
      examSession = e.out[0];

      for (const [qid, ans] of [[Q.open1, '0'], [Q.open2, 'x']]) {
        const r = check(U.s1, earlySession, qid, ans);
        assert.equal(r.ok, false, `key of ${qid} was returned during the exam: ${r.out}`);
        assert.match(r.err, /locked until its exam is over/);
        assert.equal(attemptsOf(U.s1, qid), '0', 'a sealed check must not even count as an attempt (no correctness oracle)');
      }
    });

    test('property: no new practice session can admit the questions of the exam in progress (both admission branches)', () => {
      // can_access_test (free test) and was_served_question (the user sat it) would both admit it.
      const r = practice(U.s1, [Q.open1]);
      assert.equal(r.ok, false);
      assert.match(r.err, /No accessible questions/);
      const rnd = as(U.s1, `SELECT public.generate_random_practice_session('OpenSubj', NULL, 50);`);
      assert.equal(rnd.ok, false);
      assert.match(rnd.err, /No matching questions/);
    });

    test('legitimate: another student without an exam still practises the same questions and gets the key', () => {
      const p = practice(U.s2, [Q.open1]);
      assert.equal(p.ok, true, p.err);
      const r = check(U.s2, p.out[0], Q.open1, '0');
      assert.equal(r.ok, true, r.err);
      assert.match(r.out[0], /"correctOptionIndex": 2/);
      assert.match(r.out[0], /"isCorrect": false/);
    });

    test('legitimate: after the exam is submitted, the student can review the questions in practice', () => {
      assert.equal(finishExam(U.s1, examSession).ok, true);
      const r = check(U.s1, earlySession, Q.open2, ' 42 ');
      assert.equal(r.ok, true, r.err);
      assert.match(r.out[0], /"isCorrect": true/);
      assert.match(r.out[0], /"correctAnswer": "42"/);
      const p = practice(U.s1, [Q.open1]);
      assert.equal(p.ok, true, p.err);
    });

    test('roles: the answer-key predicates are not callable by users or anon; the caller-scoped one is', () => {
      for (const fn of [`answer_key_locked_for('${U.s1}', '${T.open}')`, `answer_key_locked_tests('${U.s1}', ARRAY['${T.open}']::uuid[])`, `test_schedule_sealed_for('${U.s1}', '${T.open}')`]) {
        const r = as(U.s2, `SELECT public.${fn};`);
        assert.equal(r.ok, false, `${fn} was callable by a user`);
        assert.match(r.err, /permission denied/);
      }
      assert.deepEqual(as(U.s2, `SELECT public.answer_key_locked('${T.open}');`).out, ['f']);
      assert.deepEqual(asService(`SELECT public.answer_key_locked_tests('${U.s2}', ARRAY['${T.open}','${T.future}']::uuid[]);`).out, [T.future]);
    });

    test('practice question lists never contain answer fields', () => {
      const p = practice(U.s2, [Q.open1]);
      const cols = as(U.s2, `SELECT string_agg(column_name, ',') FROM (SELECT (jsonb_each(to_jsonb(q))).key AS column_name FROM public.get_practice_questions('${p.out[0]}') q) x;`);
      assert.equal(cols.ok, true, cols.err);
      assert.doesNotMatch(cols.out[0], /correct|explanation/);
    });

    test('the bookmark read policy does not disclose keys of a test being sat', () => {
      const e = startExam(U.s1, T.race);
      assert.equal(e.ok, true, e.err);
      const b = as(U.s1, `INSERT INTO public.bookmarks (user_id, question_id) VALUES ('${U.s1}', '${Q.race}');`);
      assert.equal(b.ok, true, b.err);   // served: the user is sitting this exam
      assert.deepEqual(as(U.s1, `SELECT count(*) FROM public.questions WHERE id = '${Q.race}';`).out, ['0']);
      // switching to another exam abandons this one; the key must stay unreadable
      assert.equal(startExam(U.s1, T.open).ok, true);
      assert.deepEqual(as(U.s1, `SELECT count(*) FROM public.questions WHERE id = '${Q.race}';`).out, ['0']);
      db.psql(`UPDATE public.test_sessions SET status = 'abandoned' WHERE user_id = '${U.s1}' AND status = 'in_progress';`);
    });
  });

  describe('SEC-01b: scheduled mocks are sealed before they open and while they are live', () => {
    test('property: nothing about a mock that has not opened is reachable through practice', () => {
      assert.deepEqual(as(U.s2, `SELECT count(*) FROM public.get_question_metadata(ARRAY['${T.future}']::uuid[]);`).out, ['0']);
      const p = practice(U.s2, [Q.future]);
      assert.equal(p.ok, false);
      assert.match(p.err, /No accessible questions/);
      const rnd = as(U.s2, `SELECT public.generate_random_practice_session('FutureSubj', NULL, 10);`);
      assert.equal(rnd.ok, false);
      assert.match(startExam(U.s2, T.future).err, /not available/i);
    });

    test('property: a question admitted while its test was unscheduled is sealed once the test is scheduled', () => {
      const p = practice(U.s2, [Q.resched]);
      assert.equal(p.ok, true, p.err);
      db.psql(`UPDATE public.mock_tests SET available_from = now() + interval '1 day' WHERE id = '${T.resched}';`);
      const r = check(U.s2, p.out[0], Q.resched, '0');
      assert.equal(r.ok, false);
      assert.match(r.err, /locked/);
    });

    test('property: a live scheduled mock is sealed for students who have not completed it', () => {
      assert.deepEqual(as(U.s2, `SELECT count(*) FROM public.get_question_metadata(ARRAY['${T.live}']::uuid[]);`).out, ['0']);
      assert.equal(practice(U.s2, [Q.live]).ok, false);
    });

    test('legitimate: a student who completed the live mock may review it; others still may not', () => {
      const e = startExam(U.s1, T.live);
      assert.equal(e.ok, true, e.err);
      assert.equal(finishExam(U.s1, e.out[0]).ok, true);
      const p = practice(U.s1, [Q.live]);
      assert.equal(p.ok, true, p.err);
      const r = check(U.s1, p.out[0], Q.live, '0');
      assert.equal(r.ok, true, r.err);
      assert.match(r.out[0], /"correctOptionIndex": 1/);
      assert.equal(practice(U.s2, [Q.live]).ok, false);
    });

    test('legitimate: after the window closes, the mock becomes normal practice content', () => {
      assert.deepEqual(as(U.s2, `SELECT id FROM public.get_question_metadata(ARRAY['${T.closed}']::uuid[]);`).out, [Q.closed]);
      const p = practice(U.s2, [Q.closed]);
      assert.equal(p.ok, true, p.err);
      assert.match(check(U.s2, p.out[0], Q.closed, '1').out[0], /"correctOptionIndex": 0/);
    });

    test('roles: an admin is never sealed out (content review before opening)', () => {
      const p = practice(U.admin, [Q.future]);
      assert.equal(p.ok, true, p.err);
      assert.match(check(U.admin, p.out[0], Q.future, '2').out[0], /"isCorrect": true/);
    });

    test('roles: premium content stays limited to subscribers (unchanged)', () => {
      assert.equal(practice(U.s2, [Q.prem]).ok, false);
      assert.equal(practice(U.pro, [Q.prem]).ok, true);
    });
  });

  describe('SEC-13: the 3-attempt cap holds under concurrency', () => {
    test('property: two overlapping checks cannot push attempt_count past 3', async () => {
      const sid = practice(U.s3, [Q.race]).out[0];
      assert.equal(check(U.s3, sid, Q.race, '0').ok, true);
      assert.equal(check(U.s3, sid, Q.race, '1').ok, true);   // attempt_count = 2
      const call = `SELECT (public.check_practice_answer('${sid}', '${Q.race}', '0'))->>'attemptsLeft';`;
      const A = db.psqlAsync(`BEGIN; ${call} SELECT pg_sleep(1); COMMIT;`, { role: 'authenticated', uid: U.s3 });
      await new Promise((r) => setTimeout(r, 300));
      const B = db.psqlAsync(call, { role: 'authenticated', uid: U.s3 });
      const [ra, rb] = await Promise.all([A, B]);
      assert.equal(one(`SELECT attempt_count FROM public.session_questions WHERE session_id = '${sid}';`), '3');
      assert.equal(attemptsOf(U.s3, Q.race), '3');
      assert.equal([ra.ok, rb.ok].filter(Boolean).length, 1, `exactly one of the overlapping calls may succeed: A=${ra.ok} B=${rb.ok} ${rb.err}`);
      assert.match(rb.err, /already answered|Maximum attempts/);
    });

    test('legitimate: sequential attempts still get three tries, and a correct answer finishes the question', () => {
      const sid = practice(U.s3, [Q.race]).out[0];
      assert.match(check(U.s3, sid, Q.race, '0').out[0], /"attemptsLeft": 2/);
      assert.match(check(U.s3, sid, Q.race, '3').out[0], /"isCorrect": true/);
      assert.match(check(U.s3, sid, Q.race, '3').err, /already answered/);
    });
  });

  describe('SEC-18: input validation in the practice RPCs', () => {
    test('NULL, empty and over-long answers are refused cleanly and not counted', () => {
      const sid = practice(U.s3, [Q.open1]).out[0];
      for (const a of [null, '', '   ']) {
        const r = check(U.s3, sid, Q.open1, a);
        assert.equal(r.ok, false);
        assert.match(r.err, /Answer is required/);
      }
      assert.match(check(U.s3, sid, Q.open1, 'x'.repeat(2001)).err, /Answer is required/);
      assert.equal(one(`SELECT attempt_count FROM public.session_questions WHERE session_id = '${sid}';`), '0');
      assert.equal(check(U.s3, sid, Q.open1, '2').ok, true);
    });

    test('the existing p_limit cap of 200 is preserved; the id list is capped too', () => {
      assert.match(as(U.s3, `SELECT public.generate_random_practice_session('OpenSubj', NULL, 1000000);`).err, /Invalid question count/);
      assert.equal(as(U.s3, `SELECT public.generate_random_practice_session('ClosedSubj', NULL, 200);`).ok, true);
      const ids = Array.from({ length: 201 }, (_, i) => `'${Q.open1.slice(0, -3)}${String(i).padStart(3, '0')}'`).join(',');
      assert.match(as(U.s3, `SELECT public.create_practice_session(ARRAY[${ids}]::uuid[]);`).err, /Too many questions/);
    });
  });

  describe('SEC-07: suspension is enforced in the database', () => {
    let practiceSid; let examSid;

    test('suspending an account ends its in-progress exam and practice sessions', () => {
      practiceSid = practice(U.susp, [Q.open1]).out[0];
      examSid = startExam(U.susp, T.race).out[0];
      const r = as(U.admin, `UPDATE public.profiles SET is_suspended = true WHERE id = '${U.susp}';`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(db.psql(`SELECT DISTINCT status FROM public.test_sessions WHERE id IN ('${practiceSid}', '${examSid}');`), ['abandoned']);
      assert.equal(finishExam(U.susp, examSid).ok, false, 'an abandoned exam cannot be submitted');
    });

    test('property: a suspended account cannot practise, check answers or list practice questions', () => {
      assert.match(check(U.susp, practiceSid, Q.open1, '0').err, /Account suspended/);
      assert.match(practice(U.susp, [Q.open1]).err, /Account suspended/);
      assert.match(as(U.susp, `SELECT public.generate_random_practice_session('OpenSubj', NULL, 5);`).err, /Account suspended/);
      assert.match(as(U.susp, `SELECT count(*) FROM public.get_practice_questions('${practiceSid}');`).err, /Account suspended/);
      assert.match(startExam(U.susp, T.open).err, /suspended/i);
    });

    test('legitimate: lifting the suspension restores practice, but not the abandoned attempts', () => {
      as(U.admin, `UPDATE public.profiles SET is_suspended = false WHERE id = '${U.susp}';`);
      assert.equal(practice(U.susp, [Q.open1]).ok, true);
      assert.match(check(U.susp, practiceSid, Q.open1, '0').err, /Invalid or expired/);
    });
  });

  describe('SEC-03: one free AI essay grading per user and essay question', () => {
    const claim = (uid, qid = Q.essay) => asService(`SELECT public.claim_free_essay_grading('${uid}', '${qid}', NULL);`);

    test('property: a free grading can be claimed once; a second claim (new session, retry, duplicate) fails', () => {
      assert.deepEqual(claim(U.essay).out, ['t']);
      assert.deepEqual(claim(U.essay).out, ['f']);
    });

    test('a failed AI call releases the claim; a completed grading can never be claimed again', () => {
      asService(`SELECT public.release_free_essay_grading('${U.essay}', '${Q.essay}');`);
      assert.deepEqual(claim(U.essay).out, ['t']);
      asService(`SELECT public.complete_free_essay_grading('${U.essay}', '${Q.essay}');`);
      asService(`SELECT public.release_free_essay_grading('${U.essay}', '${Q.essay}');`);   // no effect after completion
      assert.deepEqual(claim(U.essay).out, ['f']);
    });

    test('a claim abandoned by a crashed request becomes claimable after 10 minutes', () => {
      assert.deepEqual(claim(U.s2).out, ['t']);
      db.psql(`UPDATE public.free_essay_gradings SET claimed_at = now() - interval '11 minutes' WHERE user_id = '${U.s2}';`);
      assert.deepEqual(claim(U.s2).out, ['t']);
    });

    test('property: concurrent claims for the same essay: exactly one wins', async () => {
      const sql = `SELECT public.claim_free_essay_grading('${U.s3}', '${Q.essay}', NULL);`;
      const results = await Promise.all(Array.from({ length: 5 }, () => db.psqlAsync(sql, { role: 'service_role' })));
      assert.equal(results.filter((r) => r.out[0] === 't').length, 1);
    });

    test('roles: users cannot claim, release or forge gradings; they can read only their own', () => {
      for (const fn of [`claim_free_essay_grading('${U.s1}', '${Q.essay}', NULL)`, `release_free_essay_grading('${U.essay}', '${Q.essay}')`, `complete_free_essay_grading('${U.s1}', '${Q.essay}')`]) {
        assert.match(as(U.s1, `SELECT public.${fn};`).err, /permission denied/);
      }
      assert.equal(as(U.s1, `INSERT INTO public.free_essay_gradings (user_id, question_id) VALUES ('${U.s1}', '${Q.essay}');`).ok, false);
      assert.deepEqual(as(U.essay, `SELECT count(*) FROM public.free_essay_gradings;`).out, ['1']);
      assert.deepEqual(as(U.s1, `SELECT count(*) FROM public.free_essay_gradings WHERE user_id <> '${U.s1}';`).out, ['0']);
    });
  });

  describe('SEC-04: Telegram identity ownership', () => {
    const ids = { squat: 'f1000000-0000-4000-8000-000000000001', real: 'f1000000-0000-4000-8000-000000000002', plain: 'f1000000-0000-4000-8000-000000000003' };

    test('property: the leading-zero form does not claim another Telegram id; the real owner then signs up', () => {
      db.psql(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('${ids.squat}', 'tg_0123@t.me', '{"telegram_id":"0123"}');`);
      assert.deepEqual(db.psql(`SELECT coalesce(telegram_id::text, 'null') FROM public.profiles WHERE id = '${ids.squat}';`), ['null']);
      const r = db.tryPsql(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('${ids.real}', 'tg_123@t.me', '{"telegram_id":"123","telegram_username":"real_user"}');`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(db.psql(`SELECT telegram_id || ',' || telegram_username FROM public.profiles WHERE id = '${ids.real}';`), ['123,real_user']);
    });

    test('property: a Telegram id can only sit on its reserved address and only once', () => {
      db.psql(`INSERT INTO auth.users (id, email) VALUES ('${ids.plain}', 'plain@example.com');`);
      const r = db.tryPsql(`UPDATE public.profiles SET telegram_id = 555 WHERE id = '${ids.plain}';`);
      assert.equal(r.ok, false);
      assert.match(r.err, /profiles_telegram_id_reserved_email/);
      const dup = db.tryPsql(`UPDATE public.profiles SET telegram_id = 123 WHERE id = '${ids.squat}';`);
      assert.equal(dup.ok, false);
    });
  });

  describe('SEC-06: SECURITY DEFINER functions are not executable by anon', () => {
    test('property: anon cannot call any definer RPC; is_admin() stays callable for public RLS', () => {
      for (const sql of [
        `SELECT public.check_practice_answer('${Q.open1}', '${Q.open1}', '0')`,
        `SELECT public.create_practice_session(ARRAY['${Q.open1}']::uuid[])`,
        `SELECT public.generate_random_practice_session(NULL, NULL, 5)`,
        `SELECT * FROM public.get_question_metadata(ARRAY['${T.open}']::uuid[])`,
        `SELECT public.answer_key_locked('${T.open}')`,
        `SELECT public.has_active_subscription()`,
        `SELECT public.can_access_test('${T.open}')`,
      ]) {
        const r = db.tryPsql(`${sql};`, { role: 'anon' });
        assert.equal(r.ok, false, `anon could run: ${sql}`);
        assert.match(r.err, /permission denied/);
      }
      assert.deepEqual(db.tryPsql(`SELECT public.is_admin();`, { role: 'anon' }).out, ['f']);
      assert.deepEqual(db.tryPsql(`SELECT count(*) FROM public.mock_tests WHERE id = '${T.open}';`, { role: 'anon' }).out, ['1']);
      const none = db.psql(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef AND has_function_privilege('anon', p.oid, 'EXECUTE') AND p.proname <> 'is_admin';`);
      assert.deepEqual(none, []);
    });
  });

  describe('SEC-08: users may only mark their own notifications read', () => {
    test('property: title/message/owner cannot be changed by the recipient; is_read can', () => {
      const id = one(`INSERT INTO public.notifications (user_id, title, message) VALUES ('${U.s2}', 'Admin', 'Original') RETURNING id;`);
      const forge = as(U.s2, `UPDATE public.notifications SET title = 'forged', message = 'forged' WHERE id = '${id}';`);
      assert.equal(forge.ok, false);
      assert.match(forge.err, /Only is_read can be changed/);
      assert.equal(as(U.s2, `UPDATE public.notifications SET is_read = true WHERE id = '${id}';`).ok, true);
      assert.equal(one(`SELECT title || ',' || is_read FROM public.notifications WHERE id = '${id}';`), 'Admin,true');
    });

    test('property: a column added later is protected too (allow-list, not deny-list)', () => {
      db.psql(`ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS link text;`);
      try {
        const id = one(`INSERT INTO public.notifications (user_id, title, link) VALUES ('${U.s2}', 'Admin', '/workspace') RETURNING id;`);
        const forge = as(U.s2, `UPDATE public.notifications SET link = 'javascript:alert(1)' WHERE id = '${id}';`);
        assert.equal(forge.ok, false);
        assert.equal(one(`SELECT link FROM public.notifications WHERE id = '${id}';`), '/workspace');
        assert.equal(as(U.s2, `UPDATE public.notifications SET is_read = true WHERE id = '${id}';`).ok, true);
      } finally {
        db.psql(`ALTER TABLE public.notifications DROP COLUMN IF EXISTS link;`);
      }
    });

    test('legitimate: an admin can still edit a notification', () => {
      const id = one(`SELECT id FROM public.notifications WHERE user_id = '${U.s2}' LIMIT 1;`);
      assert.equal(as(U.admin, `UPDATE public.notifications SET title = 'Edited' WHERE id = '${id}';`).ok, true);
    });
  });

  describe('SEC-20: admin changes are audited', () => {
    const count = (table) => Number(one(`SELECT count(*) FROM public.admin_audit_logs WHERE table_name = '${table}';`));

    test('property: an admin changing a role/subscription or a question leaves an audit row', () => {
      const p0 = count('profiles'); const q0 = count('questions');
      assert.equal(as(U.admin, `UPDATE public.profiles SET subscription_tier = 'plus', subscription_until = now() + interval '1 day' WHERE id = '${U.s2}';`).ok, true);
      assert.equal(as(U.admin, `UPDATE public.questions SET text = 'edited' WHERE id = '${Q.closed}';`).ok, true);
      assert.equal(count('profiles'), p0 + 1);
      assert.equal(count('questions'), q0 + 1);
      assert.equal(one(`SELECT admin_id FROM public.admin_audit_logs WHERE table_name = 'profiles' ORDER BY created_at DESC LIMIT 1;`), U.admin);
    });

    test('a user editing their own profile is not logged as an admin action', () => {
      const p0 = count('profiles');
      assert.equal(as(U.s3, `SELECT public.update_my_profile('Name', NULL, NULL, NULL, NULL);`).ok, true);
      assert.equal(count('profiles'), p0);
    });
  });
});

describe('migration 008 on an existing (007) database', { skip }, () => {
  let old;
  const ids = {
    evil: 'f2000000-0000-4000-8000-000000000001', zero: 'f2000000-0000-4000-8000-000000000002',
    good: 'f2000000-0000-4000-8000-000000000003', victim: 'f2000000-0000-4000-8000-000000000004',
  };
  before(() => {
    old = startPostgres();
    applyMigrations(old, (f) => f < '008');
    // Legacy squats: a 001-era link on an ordinary address, and the 007 leading-zero form.
    old.psql(`
      INSERT INTO auth.users (id, email) VALUES ('${ids.evil}', 'evil@example.com');
      UPDATE public.profiles SET telegram_id = 555, telegram_username = 'victim' WHERE id = '${ids.evil}';
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('${ids.zero}', 'tg_0777@t.me', '{"telegram_id":"0777"}');
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('${ids.good}', 'tg_888@t.me', '{"telegram_id":"888"}');
    `);
    assert.deepEqual(old.psql(`SELECT telegram_id FROM public.profiles WHERE id = '${ids.zero}';`), ['777']);
    applyMigrationFiles(old, (f) => f >= '008');
  });
  after(() => old && old.stop());

  test('squatted links are quarantined (recoverable) and cleared; legitimate links are kept', () => {
    assert.deepEqual(old.psql(`SELECT telegram_id || ',' || email FROM public.telegram_link_quarantine ORDER BY telegram_id;`), ['555,evil@example.com', '777,tg_0777@t.me']);
    assert.deepEqual(old.psql(`SELECT count(*) FROM public.profiles WHERE telegram_id IN (555, 777);`), ['0']);
    assert.deepEqual(old.psql(`SELECT telegram_id FROM public.profiles WHERE id = '${ids.good}';`), ['888']);
  });

  test('the real owner of a previously squatted Telegram id can now sign up', () => {
    const r = old.tryPsql(`INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('${ids.victim}', 'tg_555@t.me', '{"telegram_id":"555"}');`);
    assert.equal(r.ok, true, r.err);
    assert.deepEqual(old.psql(`SELECT telegram_id FROM public.profiles WHERE id = '${ids.victim}';`), ['555']);
  });

  test('the quarantine table is readable by admins only', () => {
    const r = old.tryPsql(`SELECT count(*) FROM public.telegram_link_quarantine;`, { role: 'authenticated', uid: ids.good });
    assert.deepEqual(r.out, ['0']);
    assert.equal(old.tryPsql(`SELECT count(*) FROM public.telegram_link_quarantine;`, { role: 'anon' }).ok, false);
  });
});
