// Migration 012 on real PostgreSQL: usable keys, stored exam papers, question numbers,
// protected history, complete exams, and grading that agrees with the JavaScript.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';
import { examProblem } from '../../shared/examQuestions.js';
import { questionPoints } from '../../lib/scoring.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const CASES = JSON.parse(fs.readFileSync(new URL('../fixtures/question-keys.json', import.meta.url), 'utf8'));
const uid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const tid = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const qid = (t, n) => `b0000000-0000-4000-8000-${String(t * 1000 + n).padStart(12, '0')}`;
const ADMIN = uid(99); const ADMIN2 = uid(98); const SR = { role: 'service_role' };
const as = (u) => ({ role: 'authenticated', uid: u });
const lit = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);

let db;
const one = (sql, opts) => db.psql(sql, opts)[0];
const json = (sql, opts) => JSON.parse(db.psql(sql, opts).join('\n'));
const numbers = (t) => db.psql(`SELECT coalesce(order_num::text, '-') FROM public.questions WHERE test_id = '${tid(t)}' ORDER BY id`).join(',');
const addTest = (t, { n = 2, declared = n, system = 'milliy_sertifikat', subject = 'Matematika', status = 'published' } = {}) => db.psql(`
  INSERT INTO public.mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count)
    VALUES ('${tid(t)}', 'T${t}', '${subject}', '${system}', false, 60, ${declared ?? 'NULL'});
  INSERT INTO public.questions (id, test_id, order_num, text, status, options, correct_option_index)
    SELECT ('b0000000-0000-4000-8000-' || lpad((${t} * 1000 + g)::text, 12, '0'))::uuid, '${tid(t)}', g, 'q' || g, '${status}', '["1","2","3","4"]', 2
    FROM generate_series(1, ${n}) g;`);
const start = (u, t) => db.tryPsql(`SELECT public.create_exam_session('${tid(t)}')`, as(u));
const started = (u, t) => { const r = start(u, t); assert.equal(r.ok, true, r.err); return r.out[0]; };
const paper = (sid) => json(`SELECT public.exam_session_paper('${sid}')`, SR);
const saveSql = (sid, u, q, answer, seq) => `SELECT public.save_exam_answers('${sid}', '${u}', '[{"question_id":"${q}","answer":${answer},"flagged":false,"time_spent_ms":0,"client_seq":${seq}}]', 10)`;
const finalizeSql = (sid, u, q, seen = 'NULL') => `SELECT public.finalize_exam_session('${sid}', '${u}', 1, 2, 1, 1, 2,
  '[{"question_id":"${q}","user_answer":"2","is_correct":true,"points_earned":1}]', 'manual', 60, ${seen})`;
const finish = (u, t) => { const sid = started(u, t); db.psql(finalizeSql(sid, u, qid(t, 1)), SR); return sid; };

const OLD = { dup: 1, live: 2, done: 3 };
const S_LIVE = 'c0000000-0000-4000-8000-000000000001';
const S_DONE = 'c0000000-0000-4000-8000-000000000002';
const S_LISTED = 'c0000000-0000-4000-8000-000000000003';
const ATTEMPTS = `SELECT md5(string_agg(a::text, ',' ORDER BY id)) FROM public.attempts a`;
let attemptsBefore;

describe('exam content integrity (migration 012)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db, (f) => f < '012');
    db.psql(`INSERT INTO auth.users (id, email) SELECT ('11111111-1111-4111-8111-' || lpad(g::text, 12, '0'))::uuid, 'u' || g || '@example.com' FROM generate_series(1, 99) g;
      UPDATE public.profiles SET role = 'admin' WHERE id IN ('${ADMIN}', '${ADMIN2}');`);
    for (const t of Object.values(OLD)) addTest(t, { n: 4 });
    // Before 012 nothing stopped repeated, missing and zero numbers.
    db.psql(`UPDATE public.questions SET order_num = 1 WHERE id = '${qid(1, 2)}'; UPDATE public.questions SET order_num = NULL WHERE id = '${qid(1, 1)}';
      UPDATE public.questions SET order_num = 0 WHERE id = '${qid(1, 4)}';
      UPDATE public.questions SET correct_option_index = NULL WHERE id = '${qid(3, 4)}';
      INSERT INTO public.test_sessions (id, user_id, test_id, status, session_type, expires_at, question_ids) VALUES
        ('${S_LIVE}', '${uid(1)}', '${tid(2)}', 'in_progress', 'exam', now() + interval '1 hour', ARRAY['${qid(2, 1)}', '${qid(2, 2)}']::uuid[]);
      INSERT INTO public.test_sessions (id, user_id, test_id, status, session_type, completed_at, score, question_ids) VALUES
        ('${S_DONE}', '${uid(2)}', '${tid(3)}', 'completed', 'exam', now(), 1, NULL),
        ('${S_LISTED}', '${uid(3)}', '${tid(3)}', 'completed', 'exam', now(), 1, ARRAY['${qid(3, 1)}']::uuid[]);
      INSERT INTO public.attempts (user_id, test_id, question_id, session_id, user_answer, is_correct, points_earned)
        VALUES ('${uid(2)}', '${tid(3)}', '${qid(3, 1)}', '${S_DONE}', '2', true, 1);`);
    attemptsBefore = one(ATTEMPTS);
    applyMigrationFiles(db, (f) => f.startsWith('012'));
  });
  after(() => db && db.stop());

  describe('applying it to existing data', () => {
    test('a test with repeated or missing numbers is renumbered in its present order; others are untouched', () => {
      assert.equal(numbers(1), '4,2,3,1'); // was NULL,1,3,0: shown as q4,q2,q3,q1
      assert.equal(numbers(2), '1,2,3,4');
    });
    test('results stay; no content is invented for finished exams; running ones are marked', () => {
      assert.equal(one(ATTEMPTS), attemptsBefore);
      for (const s of [S_DONE, S_LISTED]) assert.equal(one(`SELECT public.exam_session_paper('${s}') IS NULL`, SR), 't');
      assert.equal(paper(S_LIVE).captured, 'in_progress');
      assert.equal(one(`SELECT count(*) FROM public.exam_papers`), '1');
    });
    test('an approved question without a key is not approved or repaired for the admin, only not counted', () => {
      assert.equal(one(`SELECT status || '|' || (correct_option_index IS NULL) FROM public.questions WHERE id = '${qid(3, 4)}'`), 'published|true');
      assert.equal(one(`SELECT ready || '|' || problem FROM public.exam_question_set('${tid(3)}')`, SR), 'false|count');
    });
    test('it can be applied twice', () => {
      const FP = fs.readFileSync(new URL('../../docs/redesign/prod-backup/schema_fingerprint.sql', import.meta.url), 'utf8');
      const a = db.psql(FP);
      applyMigrationFiles(db, (f) => f.startsWith('012'));
      assert.deepEqual(db.psql(FP), a);
      assert.equal(paper(S_LIVE).captured, 'in_progress');
    });
  });

  describe('answer keys (issues 1 and 2)', () => {
    test('SQL and JavaScript agree on every key case', () => {
      const row = (q) => `jsonb_populate_record(NULL::public.questions, ${lit(JSON.stringify(q))}::jsonb)`;
      const got = db.psql(CASES.map((c) => `SELECT coalesce(public.question_key_problem(${row(c.q)}), '-') || '|' || coalesce(public.question_correct_index(${row(c.q)})::text, '-');`).join('\n'));
      CASES.forEach((c, i) => {
        const [problem, index] = got[i].split('|');
        assert.equal(problem, c.problem ?? '-', c.name);
        if ('index' in c) assert.equal(index, String(c.index ?? '-'), c.name);
      });
      const checks = CASES.flatMap((c) => [...(c.right === undefined ? [] : [[c, c.right, 't']]), ...(c.wrong || []).map((w) => [c, w, 'f'])]);
      const graded = db.psql(checks.map(([c, a]) => `SELECT coalesce(public.practice_answer_is_correct(${row(c.q)}, ${lit(a)}), false);`).join('\n'));
      checks.forEach(([c, a, want], i) => assert.equal(graded[i], want, `${c.name}: ${JSON.stringify(a)}`));
    });

    test('a type change from any writer clears the old key', () => {
      addTest(10, { n: 1, status: 'pending_review' });
      const id = qid(10, 1);
      const state = () => one(`SELECT question_type || '|' || coalesce(correct_option_index::text, '-') || '|' || coalesce(correct_answer_text, '-') || '|' || key_type FROM public.questions WHERE id = '${id}'`);
      db.psql(`UPDATE public.questions SET question_type = 'written', correct_answer_text = '3', key_type = 'written' WHERE id = '${id}'`, as(ADMIN));
      assert.equal(state(), 'written|-|3|written');
      db.psql(`UPDATE public.questions SET question_type = 'mcq' WHERE id = '${id}'`, as(ADMIN));
      assert.equal(state(), 'mcq|-|-|mcq');
      // An older admin page sends the stale key along but no key_type.
      db.psql(`UPDATE public.questions SET question_type = 'true_false', options = '["a","b"]', correct_option_index = 1 WHERE id = '${id}'`, as(ADMIN));
      assert.equal(state(), 'true_false|-|-|true_false');
    });

    test('a question without a usable key cannot be approved, nor lose its key while approved', () => {
      addTest(11, { n: 2, status: 'pending_review' });
      const upd = (set, n = 1) => db.tryPsql(`UPDATE public.questions SET ${set} WHERE id = '${qid(11, n)}'`, as(ADMIN));
      assert.match(upd(`correct_option_index = NULL, status = 'published'`).err, /answer key is not usable/);
      assert.equal(upd(`status = 'published'`).ok, true);
      assert.match(upd(`correct_option_index = 9`).err, /answer key is not usable/);
      assert.match(upd(`question_type = 'numeric'`).err, /answer key is not usable/);
      assert.equal(upd(`question_type = 'numeric', key_type = 'numeric', correct_answer_text = '2,5', correct_option_index = NULL`).ok, true);
    });
  });

  describe('stored papers (issue 3)', () => {
    test('nothing an admin changes afterwards reaches a session, before or after it is finished', () => {
      addTest(20, { n: 2 });
      const sid = started(uid(20), 20);
      const first = paper(sid);
      assert.deepEqual(first.questions.map((q) => [q.text, q.correct_option_index, q.options.length]), [['q1', 2, 4], ['q2', 2, 4]]);
      db.psql(`UPDATE public.questions SET text = 'new', correct_option_index = 0, options = '["x","y"]', points = 9 WHERE test_id = '${tid(20)}';
        SELECT public.admin_set_question_order('${tid(20)}', '${qid(20, 2)}', 1);
        UPDATE public.mock_tests SET title = 'R', scoring_config = '{"negativeMarking":1}', exam_system = 'dtm', question_count = 5 WHERE id = '${tid(20)}';`, as(ADMIN));
      assert.deepEqual(paper(sid), first);
      db.psql(finalizeSql(sid, uid(20), qid(20, 1)), SR);
      db.psql(`UPDATE public.questions SET status = 'archived' WHERE test_id = '${tid(20)}'`, as(ADMIN));
      assert.deepEqual(paper(sid), first);
    });

    test('nobody can change or remove a stored paper, and students cannot read it', () => {
      for (const sql of [`UPDATE public.question_versions SET content = '{}'`, `DELETE FROM public.question_versions`, `UPDATE public.exam_papers SET points = '{}'`,
        `DELETE FROM public.exam_papers`, `TRUNCATE public.question_versions CASCADE`]) {
        for (const o of [undefined, SR, as(ADMIN)]) assert.equal(db.tryPsql(sql, o).ok, false, `${sql} as ${o?.role || 'owner'}`);
      }
      const visible = (t) => { const r = db.tryPsql(`SELECT count(*) FROM public.${t}`, as(uid(20))); return r.ok ? r.out[0] : '0'; };
      assert.deepEqual([visible('question_versions'), visible('exam_papers')], ['0', '0']);
      assert.match(db.tryPsql(`SELECT public.exam_session_paper('${S_LIVE}')`, as(uid(1))).err, /permission denied/);
    });

    test('identical content is stored once', () => {
      addTest(21, { n: 2 });
      started(uid(21), 21); started(uid(22), 21);
      assert.equal(one(`SELECT count(*) FROM public.question_versions WHERE question_id IN ('${qid(21, 1)}', '${qid(21, 2)}')`), '2');
    });

    test('points agree with JavaScript for every DTM position', () => {
      const got = db.psql(`SELECT public.exam_question_points('dtm', g, 1) FROM generate_series(1, 90) g`).map(Number);
      got.forEach((p, i) => assert.equal(p, questionPoints({ points: 1 }, i, 'dtm'), `position ${i}`));
    });

    test('practice sessions are checked against the question as it was given', () => {
      addTest(22, { n: 1 });
      const sid = one(`INSERT INTO public.test_sessions (user_id, status, session_type) VALUES ('${uid(23)}', 'in_progress', 'practice') RETURNING id`);
      db.psql(`INSERT INTO public.session_questions (session_id, question_id) VALUES ('${sid}', '${qid(22, 1)}');
        UPDATE public.questions SET correct_option_index = 0, text = 'new' WHERE id = '${qid(22, 1)}'`);
      assert.equal(one(`SELECT text FROM public.get_practice_questions('${sid}')`, as(uid(23))), 'q1');
      assert.equal(one(`SELECT (public.check_practice_answer('${sid}', '${qid(22, 1)}', '2'))->>'isCorrect'`, as(uid(23))), 'true');
    });
  });

  describe('question numbers (issue 5)', () => {
    test('repeated, zero and missing numbers cannot be stored', () => {
      addTest(30, { n: 3 });
      const upd = (set) => db.tryPsql(`UPDATE public.questions SET ${set} WHERE id = '${qid(30, 1)}'`, as(ADMIN)).err;
      assert.match(upd('order_num = 2'), /questions_test_order_key/);
      assert.match(upd('order_num = 0'), /questions_order_check/);
      db.psql(`UPDATE public.questions SET order_num = NULL WHERE id = '${qid(30, 1)}'`);
      assert.equal(numbers(30), '4,2,3', 'no number means the next free one');
    });

    test('moving and closing gaps', () => {
      addTest(31, { n: 4 });
      const move = (n, p) => db.psql(`SELECT public.admin_set_question_order('${tid(31)}', ${n ? `'${qid(31, n)}'` : 'NULL'}, ${p ?? 'NULL'})`, as(ADMIN));
      move(4, 1); assert.equal(numbers(31), '2,3,4,1');
      move(4, 99); assert.equal(numbers(31), '1,2,3,4');
      db.psql(`DELETE FROM public.questions WHERE id = '${qid(31, 2)}'`, as(ADMIN));
      assert.equal(numbers(31), '1,3,4');
      move(null); assert.equal(numbers(31), '1,2,3');
      assert.match(db.tryPsql(`SELECT public.admin_set_question_order('${tid(31)}')`, as(uid(5))).err, /Admin only/);
    });

    test('two admins adding, moving, editing and approving at once: 1..N, no failures', async () => {
      addTest(32, { n: 6 });
      const insert = (a, k) => db.psqlAsync(`INSERT INTO public.questions (test_id, text, options, correct_option_index) SELECT '${tid(32)}', 'n${k}-' || g, '["a","b"]', 0 FROM generate_series(1, 5) g`, as(a));
      const jobs = [];
      for (let k = 0; k < 6; k += 1) {
        jobs.push(insert(k % 2 ? ADMIN : ADMIN2, k));
        jobs.push(db.psqlAsync(`SELECT public.admin_set_question_order('${tid(32)}', '${qid(32, k + 1)}', ${6 - k})`, as(k % 2 ? ADMIN2 : ADMIN)));
        jobs.push(db.psqlAsync(`UPDATE public.questions SET text = 'e${k}', status = 'approved', correct_option_index = 1 WHERE id = '${qid(32, k + 1)}'`, as(ADMIN)));
        jobs.push(db.psqlAsync(`UPDATE public.questions SET topic = 't${k}' WHERE test_id = '${tid(32)}'`, as(ADMIN2)));
      }
      for (const r of await Promise.all(jobs)) assert.equal(r.ok, true, r.err);
      assert.equal(one(`SELECT count(*) || '|' || count(DISTINCT order_num) || '|' || min(order_num) || '|' || max(order_num) FROM public.questions WHERE test_id = '${tid(32)}'`), '36|36|1|36');
    });
  });

  describe('history (issue 6)', () => {
    test('used questions and tests cannot be deleted by anyone; nothing is lost in the attempt', () => {
      addTest(40, { n: 2 });
      finish(uid(40), 40);
      const count = () => one(`SELECT count(*) FROM public.attempts WHERE test_id = '${tid(40)}'`);
      for (const o of [undefined, SR, as(ADMIN)]) {
        for (const sql of [`DELETE FROM public.questions WHERE id = '${qid(40, 1)}'`, `DELETE FROM public.questions WHERE id = '${qid(40, 2)}'`, `DELETE FROM public.mock_tests WHERE id = '${tid(40)}'`,
          `DELETE FROM public.attempts WHERE test_id = '${tid(40)}'`, `DELETE FROM public.test_sessions WHERE test_id = '${tid(40)}'`]) {
          const r = db.tryPsql(sql, o);
          if (r.ok) assert.equal(o?.uid, ADMIN, `${sql}: only row security may make it a no-op`);
          assert.equal(count(), '1', sql);
        }
      }
      assert.equal(one(`SELECT count(*) FROM public.questions WHERE test_id = '${tid(40)}'`), '2');
      assert.equal(one(`SELECT count(*) FROM public.test_sessions WHERE test_id = '${tid(40)}'`), '1');
    });

    test('results from before 012 are protected too', () => {
      assert.match(db.tryPsql(`DELETE FROM public.questions WHERE id = '${qid(3, 1)}'`, as(ADMIN)).err, /violates foreign key|cannot be deleted/);
      assert.match(db.tryPsql(`DELETE FROM public.mock_tests WHERE id = '${tid(3)}'`, as(ADMIN)).err, /violates foreign key|cannot be deleted/);
    });

    test('archiving removes a question from new exams only', () => {
      addTest(41, { n: 3, declared: 2 });
      const sid = finish(uid(41), 41);
      const before = paper(sid);
      db.psql(`UPDATE public.questions SET status = 'archived' WHERE id = '${qid(41, 1)}'`, as(ADMIN));
      assert.equal(numbers(41), '-,2,3');
      assert.deepEqual(paper(started(uid(42), 41)).questions.map((q) => q.id), [qid(41, 2), qid(41, 3)]);
      assert.deepEqual(paper(sid), before);
      db.psql(`UPDATE public.questions SET status = 'pending_review' WHERE id = '${qid(41, 1)}'`, as(ADMIN));
      assert.equal(numbers(41), '4,2,3', 'restored at the end, unapproved');
    });

    test('unused content can be deleted, and so can an account with its own data', () => {
      addTest(42, { n: 2 });
      db.psql(`DELETE FROM public.mock_tests WHERE id = '${tid(42)}'`, as(ADMIN));
      assert.equal(one(`SELECT count(*) FROM public.questions WHERE test_id = '${tid(42)}'`), '0');
      addTest(43, { n: 2 });
      const sid = finish(uid(43), 43);
      db.psql(`DELETE FROM auth.users WHERE id = '${uid(43)}'`);
      assert.equal(one(`SELECT (SELECT count(*) FROM public.test_sessions WHERE id = '${sid}') + (SELECT count(*) FROM public.exam_papers WHERE session_id = '${sid}') + (SELECT count(*) FROM public.attempts WHERE user_id = '${uid(43)}')`), '0');
    });
  });

  describe('complete exams only (issue 7)', () => {
    const problem = (t) => one(`SELECT coalesce(problem, '-') FROM public.exam_question_set('${tid(t)}')`, SR);
    const jsProblem = (t) => examProblem(json(`SELECT coalesce(json_agg(q), '[]') FROM public.questions q WHERE test_id = '${tid(t)}'`), json(`SELECT to_json(m) FROM public.mock_tests m WHERE id = '${tid(t)}'`)) ?? '-';
    const DTM = { system: 'dtm', subject: 'Matematika|Fizika' };

    test('a 90-question DTM exam starts only when complete; SQL and JavaScript give the same reason', () => {
      let t = 50; let u = 50;
      const check = (want, opts, sql = '') => {
        t += 1; u += 1;
        addTest(t, { ...DTM, ...opts });
        if (sql) db.psql(sql.replaceAll('$T', tid(t)).replaceAll('$Q90', qid(t, 90)).replaceAll('$Q1', qid(t, 1)));
        assert.equal(problem(t), want, JSON.stringify([opts, sql]));
        assert.equal(jsProblem(t), want, JSON.stringify([opts, sql]));
        const r = start(uid(u), t);
        assert.equal(r.ok, want === '-');
        if (want !== '-') { assert.match(r.err, /Test is not ready/); assert.equal(one(`SELECT count(*) FROM public.test_sessions WHERE test_id = '${tid(t)}'`), '0'); }
        assert.equal(one(`SELECT coalesce(question_count::text, '-') FROM public.mock_tests WHERE id = '${tid(t)}'`), String(opts.declared === null ? '-' : opts.declared ?? opts.n), 'declared count unchanged');
      };
      check('-', { n: 90 });
      check('count', { n: 89, declared: 90 });
      check('count', { n: 91, declared: 90 });
      check('count', { n: 1, declared: 90 });
      check('count', { n: 90 }, `UPDATE public.questions SET status = 'pending_review' WHERE id = '$Q90'`);
      check('count', { n: 90 }, `UPDATE public.questions SET status = 'archived' WHERE id = '$Q1'`);
      check('order', { n: 90 }, `UPDATE public.questions SET order_num = 95 WHERE id = '$Q90'`);
      check('sections', { n: 90, subject: 'Matematika' });
      check('sections', { n: 90, subject: 'Fizika| fizika' });
      check('sections', { n: 95 });
      check('no_declared_count', { n: 90, declared: null });
      check('empty', { n: 0, declared: 90 });
      check('-', { n: 10, subject: 'Matematika' });
      check('count', { n: 9, declared: 10 });
      check('-', { n: 50, declared: 45, system: 'milliy_sertifikat' });
      check('count', { n: 44, declared: 45, system: 'milliy_sertifikat' });
      check('-', { n: 3, declared: 3, system: 'alevel' });
    });
  });

  describe('at the same time', () => {
    test('exams starting while an admin edits, moves and archives: every paper is whole and consistent', async () => {
      addTest(80, { n: 12, declared: 10 });
      const jobs = [];
      for (let k = 0; k < 12; k += 1) {
        jobs.push(db.psqlAsync(`SELECT public.create_exam_session('${tid(80)}')`, as(uid(70 + k))));
        // Text, options and key always change together: "vK", key K % 4.
        jobs.push(db.psqlAsync(`UPDATE public.questions SET text = 'v${k}', options = '["v${k}","x","y","z"]', correct_option_index = ${k % 4} WHERE id = '${qid(80, (k % 3) + 1)}'`, as(ADMIN)));
        if (k % 3 === 0) jobs.push(db.psqlAsync(`SELECT public.admin_set_question_order('${tid(80)}', '${qid(80, 1 + k)}', 5)`, as(ADMIN2)));
        if (k === 5 || k === 9) jobs.push(db.psqlAsync(`UPDATE public.questions SET status = 'archived' WHERE id = '${qid(80, k)}'`, as(ADMIN2)));
      }
      for (const r of await Promise.all(jobs)) assert.equal(r.ok, true, r.err);
      const sids = db.psql(`SELECT id FROM public.test_sessions WHERE test_id = '${tid(80)}'`);
      assert.equal(sids.length, 12);
      for (const sid of sids) {
        const { questions } = paper(sid);
        assert.ok(questions.length >= 10 && questions.length <= 12);
        assert.equal(one(`SELECT question_ids FROM public.test_sessions WHERE id = '${sid}'`), `{${questions.map((q) => q.id).join(',')}}`);
        for (const q of questions.filter((x) => x.text.startsWith('v'))) {
          assert.equal(q.options[0], q.text);
          assert.equal(q.correct_option_index, Number(q.text.slice(1)) % 4);
        }
      }
    });

    test('the same student starting five times at once gets one session', async () => {
      addTest(81, { n: 2 });
      const r = await Promise.all(Array.from({ length: 5 }, () => db.psqlAsync(`SELECT public.create_exam_session('${tid(81)}')`, as(uid(85)))));
      for (const x of r) assert.equal(x.ok, true, x.err);
      assert.equal(new Set(r.map((x) => x.out[0])).size, 1);
    });

    test('six submissions at once: one result, one set of attempts', async () => {
      addTest(82, { n: 2 });
      const sid = started(uid(86), 82);
      const r = await Promise.all(Array.from({ length: 6 }, () => db.psqlAsync(finalizeSql(sid, uid(86), qid(82, 1)), SR)));
      assert.equal(r.filter((x) => x.ok).length, 1);
      for (const x of r.filter((y) => !y.ok)) assert.match(x.err, /already submitted/);
      assert.equal(one(`SELECT count(*) FROM public.attempts WHERE session_id = '${sid}'`), '1');
    });

    test('an answer saved after the API read the answers stops the outdated result', () => {
      addTest(83, { n: 2 });
      const sid = started(uid(87), 83);
      db.psql(saveSql(sid, uid(87), qid(83, 1), 0, 5), SR);
      db.psql(saveSql(sid, uid(87), qid(83, 1), 2, 6), SR);
      assert.match(db.tryPsql(finalizeSql(sid, uid(87), qid(83, 1), `'1:5'`), SR).err, /Answers changed during grading/);
      assert.equal(one(`SELECT status FROM public.test_sessions WHERE id = '${sid}'`), 'in_progress');
      assert.equal(db.tryPsql(finalizeSql(sid, uid(87), qid(83, 1), `'1:6'`), SR).ok, true);
      assert.match(db.tryPsql(saveSql(sid, uid(87), qid(83, 1), 1, 7), SR).err, /not in progress/);
    });

    test('an expired exam with answers is not abandoned by starting another', () => {
      addTest(84, { n: 2 }); addTest(85, { n: 2 });
      const sid = started(uid(88), 84);
      db.psql(saveSql(sid, uid(88), qid(84, 1), 2, 1), SR);
      db.psql(`UPDATE public.test_sessions SET expires_at = now() - interval '5 minutes' WHERE id = '${sid}'`);
      assert.match(start(uid(88), 85).err, /still being graded/);
      assert.equal(one(`SELECT status FROM public.test_sessions WHERE id = '${sid}'`), 'in_progress');
    });
  });
});

test('the preflight report runs on an 011 database, writes nothing and finds the problems', { skip }, () => {
  const old = startPostgres();
  try {
    applyMigrations(old, (f) => f < '012');
    old.psql(`INSERT INTO public.mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count) VALUES ('${tid(1)}', 'Short DTM', 'A|B', 'dtm', false, 60, 90);
      INSERT INTO public.questions (test_id, order_num, text, status, options, correct_option_index, correct_answer_text) VALUES
        ('${tid(1)}', 1, 'x', 'published', '["1","2","3"]', 0, '3'), ('${tid(1)}', 1, 'y', 'published', '["1","2","3"]', NULL, '3');`);
    const out = old.psql(fs.readFileSync(new URL('../../docs/redesign/tools/preflight_012.sql', import.meta.url), 'utf8'));
    assert.deepEqual(out, ['renumbered|Short DTM|dtm|2|1', 'approved without a valid option number|Short DTM|1|1', 'index and text key disagree|Short DTM|1', 'visible DTM test will not start|Short DTM|90|2|2']);
  } finally { old.stop(); }
});
