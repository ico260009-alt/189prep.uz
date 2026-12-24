// Database tests for migration 009 (exam engine): autosave, server pause, deadlines,
// timeouts, lifecycle, privileges, RLS and practice checking of the new question types.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const U = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ADMIN = '33333333-3333-4333-8333-333333333333';
const T = 'a0000000-0000-4000-8000-000000000001';
const T2 = 'a0000000-0000-4000-8000-000000000002';
const Q1 = 'b0000000-0000-4000-8000-000000000001';
const Q2 = 'b0000000-0000-4000-8000-000000000002';
const QX = 'b0000000-0000-4000-8000-0000000000ff'; // belongs to T2
const SR = { role: 'service_role' };

let db;
const err = (r) => (r.ok ? '' : r.err.split('\n').find((l) => l.startsWith('ERROR')) || r.err);
const one = (sql, opts) => db.psql(sql, opts)[0];
const json = (sql, opts) => JSON.parse(one(sql, opts));

// A fresh in-progress exam session for U on T, with its stored paper. Expiry/start offsets in seconds from now.
function newSession({ expiresIn = 3600, startedAgo = 60, user = U, test = T } = {}) {
  const id = one(`
    UPDATE public.test_sessions SET status = 'abandoned' WHERE user_id = '${user}' AND status = 'in_progress';
    INSERT INTO public.test_sessions (user_id, test_id, question_ids, status, session_type, started_at, expires_at)
    VALUES ('${user}', '${test}', (SELECT array_agg(id ORDER BY order_num) FROM public.questions WHERE test_id = '${test}'), 'in_progress', 'exam', now() - interval '${startedAgo} seconds',
            now() + interval '${expiresIn} seconds') RETURNING id;`);
  db.psql(`SELECT public.store_exam_paper('${id}', 'start')`);
  return id;
}
const items = (arr) => `'${JSON.stringify(arr)}'::jsonb`;
const save = (sid, arr, uid = U, grace = 10) =>
  db.tryPsql(`SELECT public.save_exam_answers('${sid}', '${uid}', ${items(arr)}, ${grace});`, SR);
const stored = (sid, qid) => one(`SELECT coalesce(answer::text, 'NULL') || '|' || flagged || '|' || client_seq || '|' || time_spent_ms
  FROM public.exam_session_answers WHERE session_id = '${sid}' AND question_id = '${qid}'`);
const finalize = (sid, reason = 'manual', uid = U) => db.tryPsql(`SELECT public.finalize_exam_session('${sid}', '${uid}', 2.5, 4, 1, 2, 2,
  '[{"question_id":"${Q1}","user_answer":"0","is_correct":true,"points_earned":2.5},{"question_id":"${Q2}","user_answer":null,"is_correct":false,"points_earned":0}]'::jsonb,
  '${reason}', 60);`, SR);

describe('exam engine (migration 009)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    db.psql(`
      INSERT INTO auth.users (id, email) VALUES ('${U}', 'u@example.com'), ('${OTHER}', 'o@example.com'), ('${ADMIN}', 'a@example.com');
      UPDATE public.profiles SET role = 'admin' WHERE id = '${ADMIN}';
      INSERT INTO public.mock_tests (id, title, subject, is_hidden, duration_minutes) VALUES
        ('${T}', 'T', 'Matematika', false, 60), ('${T2}', 'T2', 'Fizika', false, 60);
      INSERT INTO public.questions (id, test_id, order_num, text, status, options, correct_option_index) VALUES
        ('${Q1}', '${T}', 1, 'q1', 'published', '["a","b"]', 0),
        ('${Q2}', '${T}', 2, 'q2', 'published', '["a","b"]', 1),
        ('${QX}', '${T2}', 1, 'qx', 'published', '["a","b"]', 0);`);
  });
  after(() => db && db.stop());

  describe('save_exam_answers', () => {
    test('stores answers, flags and time; returns the session state', () => {
      const sid = newSession();
      const r = save(sid, [{ question_id: Q1, answer: 1, flagged: true, time_spent_ms: 1500, client_seq: 1 }]);
      assert.equal(r.ok, true, r.err);
      const out = JSON.parse(r.out[0]);
      assert.equal(out.saved, 1);
      assert.equal(out.state.status, 'in_progress');
      assert.equal(stored(sid, Q1), '1|true|1|1500');
    });

    test('an older or equal client_seq never overwrites a newer answer', () => {
      const sid = newSession();
      assert.equal(save(sid, [{ question_id: Q1, answer: 1, client_seq: 5 }]).ok, true);
      const r = JSON.parse(save(sid, [{ question_id: Q1, answer: 0, client_seq: 4 }]).out[0]);
      assert.deepEqual([r.saved, r.ignored], [0, 1]);
      save(sid, [{ question_id: Q1, answer: 0, client_seq: 5 }]);
      assert.equal(stored(sid, Q1).split('|')[0], '1');
      save(sid, [{ question_id: Q1, answer: 0, client_seq: 6 }]);
      assert.equal(stored(sid, Q1).split('|')[0], '0');
    });

    test('a batch repeating a question keeps its newest entry; null clears an answer', () => {
      const sid = newSession();
      const r = save(sid, [{ question_id: Q2, answer: 0, client_seq: 2 }, { question_id: Q2, answer: 1, client_seq: 3 }]);
      assert.equal(r.ok, true, r.err);
      assert.equal(stored(sid, Q2).split('|')[0], '1');
      save(sid, [{ question_id: Q2, answer: null, client_seq: 4 }]);
      assert.equal(stored(sid, Q2).split('|')[0], 'NULL');
    });

    test('time spent never decreases and is capped at 24 h', () => {
      const sid = newSession();
      save(sid, [{ question_id: Q1, answer: 1, time_spent_ms: 9000, client_seq: 1 }]);
      save(sid, [{ question_id: Q1, answer: 1, time_spent_ms: 10, client_seq: 2 }]);
      assert.equal(stored(sid, Q1).split('|')[3], '9000');
      save(sid, [{ question_id: Q1, answer: 1, time_spent_ms: 999999999999, client_seq: 3 }]);
      assert.equal(stored(sid, Q1).split('|')[3], '86400000');
    });

    test('another user cannot save into the session', () => {
      const sid = newSession();
      assert.match(err(save(sid, [{ question_id: Q1, answer: 0, client_seq: 1 }], OTHER)), /Invalid session/);
    });

    test('a question from another test is refused and nothing in the batch is stored', () => {
      const sid = newSession();
      const r = save(sid, [{ question_id: Q1, answer: 0, client_seq: 1 }, { question_id: QX, answer: 0, client_seq: 1 }]);
      assert.match(err(r), /Question not in this session/);
      assert.equal(one(`SELECT count(*) FROM public.exam_session_answers WHERE session_id = '${sid}'`), '0');
    });

    test('malformed items and oversized batches are refused', () => {
      const sid = newSession();
      assert.match(err(save(sid, [{ question_id: Q1, answer: 0 }])), /Invalid answers/);
      assert.match(err(save(sid, [{ question_id: Q1, answer: 0, client_seq: -1 }])), /Invalid answers/);
      const many = Array.from({ length: 201 }, (_, i) => ({ question_id: Q1, answer: 0, client_seq: i + 1 }));
      assert.match(err(save(sid, many)), /Too many answers/);
      const huge = 'x'.repeat(41000);
      assert.match(err(save(sid, [{ question_id: Q1, answer: huge, client_seq: 1 }])), /exam_session_answers_size_check/);
    });

    test('after the deadline plus grace, saves are refused; within grace they are accepted', () => {
      const late = newSession({ expiresIn: -30, startedAgo: 4000 });
      assert.match(err(save(late, [{ question_id: Q1, answer: 0, client_seq: 1 }])), /Session expired/);
      const inGrace = newSession({ expiresIn: -5, startedAgo: 4000 });
      assert.equal(save(inGrace, [{ question_id: Q1, answer: 0, client_seq: 1 }]).ok, true);
    });

    test('completed, abandoned and suspended sessions refuse saves', () => {
      const sid = newSession();
      db.psql(`SELECT public.abandon_exam_session('${sid}', '${U}')`, SR);
      assert.match(err(save(sid, [{ question_id: Q1, answer: 0, client_seq: 1 }])), /not in progress/);
      const sid2 = newSession();
      assert.equal(finalize(sid2).ok, true);
      assert.match(err(save(sid2, [{ question_id: Q1, answer: 0, client_seq: 9 }])), /not in progress/);
      const sid3 = newSession();
      db.psql(`UPDATE public.profiles SET is_suspended = true WHERE id = '${U}'`);
      try {
        // The suspension trigger (008) ends the active session; either refusal is correct.
        assert.match(err(save(sid3, [{ question_id: Q1, answer: 0, client_seq: 1 }])), /not in progress|suspended/);
      } finally {
        db.psql(`UPDATE public.profiles SET is_suspended = false WHERE id = '${U}'`);
      }
    });

    test('practice-type sessions accept only questions assigned to them', () => {
      const pid = one(`INSERT INTO public.test_sessions (user_id, status, session_type) VALUES ('${U}', 'in_progress', 'practice') RETURNING id;`);
      db.psql(`INSERT INTO public.session_questions (session_id, question_id) VALUES ('${pid}', '${QX}')`);
      assert.equal(save(pid, [{ question_id: QX, answer: 0, client_seq: 1 }]).ok, true);
      assert.match(err(save(pid, [{ question_id: Q1, answer: 0, client_seq: 1 }])), /Question not in this session/);
    });
  });

  describe('pause and resume', () => {
    test('pause stops saves; resume moves the deadline by the time paused', () => {
      const sid = newSession();
      const before = one(`SELECT expires_at FROM public.test_sessions WHERE id = '${sid}'`);
      const st = json(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR);
      assert.equal(st.paused, true);
      assert.equal(st.pauseCount, 1);
      assert.match(err(save(sid, [{ question_id: Q1, answer: 0, client_seq: 1 }])), /Session is paused/);
      // Pretend the pause started 40 s ago.
      db.psql(`UPDATE public.test_sessions SET paused_at = now() - interval '40 seconds' WHERE id = '${sid}'`);
      const r = json(`SELECT public.resume_exam_session('${sid}', '${U}')`, SR);
      assert.equal(r.paused, false);
      const moved = Number(one(`SELECT round(extract(epoch FROM expires_at - '${before}'::timestamptz)) FROM public.test_sessions WHERE id = '${sid}'`));
      assert.ok(moved >= 40 && moved <= 41, `deadline moved by ${moved}s`);
      assert.ok(r.pausedSeconds >= 40 && r.pausedSeconds <= 41);
      assert.equal(save(sid, [{ question_id: Q1, answer: 0, client_seq: 1 }]).ok, true);
    });

    test('pause and resume are idempotent', () => {
      const sid = newSession();
      db.psql(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR);
      assert.equal(json(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR).pauseCount, 1);
      db.psql(`SELECT public.resume_exam_session('${sid}', '${U}')`, SR);
      assert.equal(json(`SELECT public.resume_exam_session('${sid}', '${U}')`, SR).paused, false);
    });

    test('at most two pauses per session', () => {
      const sid = newSession();
      for (let i = 0; i < 2; i += 1) {
        db.psql(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR);
        db.psql(`SELECT public.resume_exam_session('${sid}', '${U}')`, SR);
      }
      assert.match(err(db.tryPsql(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR)), /Pause limit reached/);
    });

    test('a pause longer than the 300 s allowance ends by itself; the deadline moves by 300 s only', () => {
      const sid = newSession();
      const before = one(`SELECT expires_at FROM public.test_sessions WHERE id = '${sid}'`);
      db.psql(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR);
      db.psql(`UPDATE public.test_sessions SET paused_at = now() - interval '900 seconds' WHERE id = '${sid}'`);
      const st = json(`SELECT public.exam_session_state('${sid}', '${U}')`, SR);
      assert.equal(st.paused, false, 'the pause is over without a resume call');
      assert.equal(st.pausedSeconds, 300);
      // Saving works again, and resuming folds exactly 300 s into the deadline.
      assert.equal(save(sid, [{ question_id: Q1, answer: 0, client_seq: 1 }]).ok, true);
      db.psql(`SELECT public.resume_exam_session('${sid}', '${U}')`, SR);
      assert.equal(one(`SELECT extract(epoch FROM expires_at - '${before}'::timestamptz)::int FROM public.test_sessions WHERE id = '${sid}'`), '300');
      assert.match(err(db.tryPsql(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR)), /Pause limit reached/);
    });

    test('another user cannot pause; sessions without a timer cannot pause', () => {
      const sid = newSession();
      assert.match(err(db.tryPsql(`SELECT public.pause_exam_session('${sid}', '${OTHER}')`, SR)), /Invalid session/);
      const pid = one(`INSERT INTO public.test_sessions (user_id, status, session_type) VALUES ('${U}', 'in_progress', 'practice') RETURNING id;`);
      assert.match(err(db.tryPsql(`SELECT public.pause_exam_session('${pid}', '${U}')`, SR)), /no timer/);
    });
  });

  describe('finalize_exam_session', () => {
    test('manual submit completes the session, stores the summary and links attempts', () => {
      const sid = newSession({ startedAgo: 600 });
      const r = finalize(sid);
      assert.equal(r.ok, true, r.err);
      const out = JSON.parse(r.out[0]);
      assert.equal(out.attempts, 2);
      assert.ok(out.timeSpentSeconds >= 599 && out.timeSpentSeconds <= 602);
      assert.equal(one(`SELECT status||','||score||','||max_score||','||correct_count||','||answered_count||','||question_total||','||submit_reason
        FROM public.test_sessions WHERE id = '${sid}'`), 'completed,2.5,4,1,2,2,manual');
      assert.equal(one(`SELECT count(*) FROM public.attempts WHERE session_id = '${sid}'`), '2');
    });

    test('a second submission is refused and writes nothing', () => {
      const sid = newSession();
      assert.equal(finalize(sid).ok, true);
      const n = one(`SELECT count(*) FROM public.attempts`);
      assert.match(err(finalize(sid)), /already submitted/);
      assert.equal(one(`SELECT count(*) FROM public.attempts`), n);
    });

    test('two concurrent submissions: exactly one wins', async () => {
      const sid = newSession();
      const sql = `SELECT public.finalize_exam_session('${sid}', '${U}', 1, 1, 1, 1, 2, '[]'::jsonb, 'manual', 60);`;
      const [a, b] = await Promise.all([db.psqlAsync(sql, SR), db.psqlAsync(sql, SR)]);
      assert.equal([a.ok, b.ok].filter(Boolean).length, 1);
    });

    test('manual after deadline + grace is refused; timeout is then accepted and stops the clock at the deadline', () => {
      const sid = newSession({ expiresIn: -120, startedAgo: 3720 });
      assert.match(err(finalize(sid, 'manual')), /Session expired/);
      const r = finalize(sid, 'timeout');
      assert.equal(r.ok, true, r.err);
      assert.equal(JSON.parse(r.out[0]).timeSpentSeconds, 3600);
      assert.equal(one(`SELECT submit_reason || ',' || (completed_at = expires_at) FROM public.test_sessions WHERE id = '${sid}'`), 'timeout,true');
    });

    test('timeout before the deadline is refused', () => {
      const sid = newSession();
      assert.match(err(finalize(sid, 'timeout')), /has not expired/);
    });

    test('time spent excludes pauses; a running pause is closed first', () => {
      const sid = newSession({ startedAgo: 1000 });
      db.psql(`UPDATE public.test_sessions SET paused_seconds = 100, pause_count = 1 WHERE id = '${sid}'`);
      db.psql(`SELECT public.pause_exam_session('${sid}', '${U}')`, SR);
      db.psql(`UPDATE public.test_sessions SET paused_at = now() - interval '50 seconds' WHERE id = '${sid}'`);
      const out = JSON.parse(finalize(sid).out[0]);
      assert.ok(out.timeSpentSeconds >= 849 && out.timeSpentSeconds <= 851, String(out.timeSpentSeconds));
    });

    test('another user cannot finalize; an invalid reason is refused', () => {
      const sid = newSession();
      assert.match(err(finalize(sid, 'manual', OTHER)), /already submitted/);
      assert.match(err(finalize(sid, 'hacked')), /Invalid submit reason/);
    });
  });

  describe('expiry and abandonment', () => {
    test('list_expired_exam_sessions returns only sessions past deadline + grace, respecting pauses', () => {
      const live = newSession({ user: OTHER });
      db.psql(`UPDATE public.test_sessions SET expires_at = now() - interval '30 seconds' WHERE id = '${live}'`);
      assert.deepEqual(db.psql(`SELECT * FROM public.list_expired_exam_sessions('${OTHER}', 60)`, SR), []);
      db.psql(`UPDATE public.test_sessions SET expires_at = now() - interval '90 seconds' WHERE id = '${live}'`);
      // Nothing autosaved (e.g. a session left before migration 009): not graded as a 0 timeout.
      assert.deepEqual(db.psql(`SELECT * FROM public.list_expired_exam_sessions('${OTHER}', 60)`, SR), []);
      db.psql(`INSERT INTO public.exam_session_answers (session_id, question_id, user_id, answer, client_seq)
               VALUES ('${live}', '${Q1}', '${OTHER}', '0', 1)`);
      assert.deepEqual(db.psql(`SELECT * FROM public.list_expired_exam_sessions('${OTHER}', 60)`, SR), [live]);
      // A running pause pushes the effective deadline back.
      db.psql(`UPDATE public.test_sessions SET paused_at = now() - interval '200 seconds' WHERE id = '${live}'`);
      assert.deepEqual(db.psql(`SELECT * FROM public.list_expired_exam_sessions('${OTHER}', 60)`, SR), []);
      db.psql(`UPDATE public.test_sessions SET status = 'abandoned' WHERE id = '${live}'`);
    });

    test('abandon is owner-only and idempotent', () => {
      const sid = newSession();
      assert.match(err(db.tryPsql(`SELECT public.abandon_exam_session('${sid}', '${OTHER}')`, SR)), /Invalid session/);
      assert.equal(json(`SELECT public.abandon_exam_session('${sid}', '${U}')`, SR).status, 'abandoned');
      assert.equal(json(`SELECT public.abandon_exam_session('${sid}', '${U}')`, SR).status, 'abandoned');
    });
  });

  describe('lifecycle trigger', () => {
    test('completed and abandoned are terminal', () => {
      const sid = newSession();
      assert.equal(finalize(sid).ok, true);
      assert.match(err(db.tryPsql(`UPDATE public.test_sessions SET status = 'in_progress' WHERE id = '${sid}'`)), /Invalid session transition/);
      const ab = newSession();
      db.psql(`UPDATE public.test_sessions SET status = 'abandoned' WHERE id = '${ab}'`);
      assert.match(err(db.tryPsql(`UPDATE public.test_sessions SET status = 'completed' WHERE id = '${ab}'`)), /Invalid session transition/);
    });

    test('an admin through the API cannot change a completed score; the service role can', () => {
      const sid = newSession();
      assert.equal(finalize(sid).ok, true);
      const r = db.tryPsql(`UPDATE public.test_sessions SET score = 999 WHERE id = '${sid}'`, { role: 'authenticated', uid: ADMIN });
      assert.match(err(r), /cannot be changed/);
      assert.equal(db.tryPsql(`UPDATE public.test_sessions SET score = 3 WHERE id = '${sid}'`, SR).ok, true);
      // Other columns (e.g. essay grading timestamp) remain writable.
      assert.equal(db.tryPsql(`UPDATE public.test_sessions SET essay_graded_at = now() WHERE id = '${sid}'`, { role: 'authenticated', uid: ADMIN }).ok, true);
    });
  });

  describe('privileges and RLS', () => {
    const FNS = [
      'save_exam_answers(uuid,uuid,jsonb,integer)', 'pause_exam_session(uuid,uuid)', 'resume_exam_session(uuid,uuid)',
      'abandon_exam_session(uuid,uuid)', 'exam_session_state(uuid,uuid)', 'list_expired_exam_sessions(uuid,integer)',
      'finalize_exam_session(uuid,uuid,numeric,numeric,integer,integer,integer,jsonb,text,integer,text)', 'exam_close_pause(uuid)',
    ];
    test('every exam-engine function has a fixed search_path (Supabase advisor 0011)', () => {
      const mutable = db.psql(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND (p.proname LIKE 'exam\\_%' OR p.proname IN ('save_exam_answers', 'pause_exam_session',
          'resume_exam_session', 'abandon_exam_session', 'list_expired_exam_sessions', 'finalize_exam_session',
          'enforce_session_lifecycle', 'practice_answer_is_correct'))
          AND NOT coalesce(p.proconfig, '{}') @> ARRAY['search_path=public'] ORDER BY 1`);
      assert.deepEqual(mutable, []);
    });

    test('end-user roles cannot execute the new functions', () => {
      for (const f of FNS) {
        assert.equal(one(`SELECT has_function_privilege('anon', 'public.${f}', 'EXECUTE')`), 'f', f);
        assert.equal(one(`SELECT has_function_privilege('authenticated', 'public.${f}', 'EXECUTE')`), 'f', f);
        assert.equal(one(`SELECT has_function_privilege('service_role', 'public.${f}', 'EXECUTE')`), 't', f);
      }
      const r = db.tryPsql(`SELECT public.save_exam_answers('${newSession()}', '${U}', '[]'::jsonb, 10)`, { role: 'authenticated', uid: U });
      assert.match(err(r), /permission denied/);
    });

    test('students read only their own saved answers and cannot write them', () => {
      const sid = newSession();
      save(sid, [{ question_id: Q1, answer: 1, client_seq: 1 }]);
      const asUser = { role: 'authenticated', uid: U };
      const asOther = { role: 'authenticated', uid: OTHER };
      assert.equal(one(`SELECT count(*) FROM public.exam_session_answers WHERE session_id = '${sid}'`, asUser), '1');
      assert.equal(one(`SELECT count(*) FROM public.exam_session_answers WHERE session_id = '${sid}'`, asOther), '0');
      assert.match(err(db.tryPsql(`UPDATE public.exam_session_answers SET answer = '0' WHERE session_id = '${sid}'`, asUser)), /permission denied/);
      assert.match(err(db.tryPsql(`INSERT INTO public.exam_session_answers (session_id, question_id, user_id, client_seq) VALUES ('${sid}', '${Q2}', '${U}', 99)`, asUser)), /permission denied/);
      assert.match(err(db.tryPsql(`DELETE FROM public.exam_session_answers WHERE session_id = '${sid}'`, asUser)), /permission denied/);
      assert.match(err(db.tryPsql(`SELECT count(*) FROM public.exam_session_answers`, { role: 'anon' })), /permission denied/);
      assert.equal(one(`SELECT count(*) > 0 FROM public.exam_session_answers`, { role: 'authenticated', uid: ADMIN }), 't');
    });
  });

  describe('question types and scoring configuration', () => {
    test('new types are accepted; negative tolerance and bad scoring_config are refused', () => {
      for (const t of ['true_false', 'numeric', 'multi_select']) {
        assert.equal(db.tryPsql(`INSERT INTO public.questions (test_id, text, question_type) VALUES ('${T2}', 'x', '${t}')`).ok, true, t);
      }
      assert.match(err(db.tryPsql(`INSERT INTO public.questions (test_id, text, question_type) VALUES ('${T2}', 'x', 'bogus')`)), /questions_question_type_check/);
      assert.match(err(db.tryPsql(`INSERT INTO public.questions (test_id, text, answer_tolerance) VALUES ('${T2}', 'x', -1)`)), /answer_tolerance_check/);
      assert.equal(db.tryPsql(`UPDATE public.mock_tests SET scoring_config = '{"multiSelect":"strict","negativeMarking":0.25}' WHERE id = '${T2}'`).ok, true);
      for (const bad of ['{"multiSelect":"lenient"}', '{"negativeMarking":2}', '{"negativeMarking":"0.5"}', '[]']) {
        assert.match(err(db.tryPsql(`UPDATE public.mock_tests SET scoring_config = '${bad}' WHERE id = '${T2}'`)), /scoring_config_check/, bad);
      }
    });

    test('practice checking grades numeric, multi_select and true_false', () => {
      const QN = 'c0000000-0000-4000-8000-000000000001';
      const QM = 'c0000000-0000-4000-8000-000000000002';
      const QT = 'c0000000-0000-4000-8000-000000000003';
      db.psql(`INSERT INTO public.questions (id, test_id, text, status, question_type, correct_answer_text, answer_tolerance, options, correct_option_index) VALUES
        ('${QN}', '${T2}', 'n', 'published', 'numeric', '2.5', 0.05, NULL, NULL),
        ('${QM}', '${T2}', 'm', 'published', 'multi_select', '[0,2]', NULL, '["a","b","c"]', NULL),
        ('${QT}', '${T2}', 't', 'published', 'true_false', NULL, NULL, '["To''g''ri","Noto''g''ri"]', 1);`);
      const check = (sid, q, a) => db.tryPsql(`SELECT (public.check_practice_answer('${sid}', '${q}', '${a}'))->>'isCorrect'`, { role: 'authenticated', uid: OTHER });
      const fresh = () => {
        db.psql(`UPDATE public.test_sessions SET status = 'abandoned' WHERE user_id = '${OTHER}' AND status = 'in_progress' AND session_type = 'practice'`);
        const pid = one(`INSERT INTO public.test_sessions (user_id, status, session_type) VALUES ('${OTHER}', 'in_progress', 'practice') RETURNING id;`);
        db.psql(`INSERT INTO public.session_questions (session_id, question_id) VALUES ('${pid}', '${QN}'), ('${pid}', '${QM}'), ('${pid}', '${QT}')`);
        return pid;
      };
      let pid = fresh();
      assert.deepEqual(check(pid, QN, '2,54').out, ['true']);
      assert.deepEqual(check(pid, QM, '2, 0').out, ['true']);
      assert.deepEqual(check(pid, QT, '1').out, ['true']);
      pid = fresh();
      assert.deepEqual(check(pid, QN, '2.6').out, ['false']);
      assert.deepEqual(check(pid, QM, '[0]').out, ['false']);
      assert.deepEqual(check(pid, QT, '0').out, ['false']);
      assert.deepEqual(check(pid, QN, 'abc').out, ['false']);
      assert.equal(one(`SELECT count(*) FROM public.attempts WHERE session_id = '${pid}'`), '4');
    });
  });
});
