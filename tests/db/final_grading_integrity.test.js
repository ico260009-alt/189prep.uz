// Migration 013 on real PostgreSQL (P0.2): one rule for numbers, exact numeric grading,
// content checks, two-part answers in practice, and sessions that are only ever graded from
// their stored paper. The JavaScript side of the same fixtures: tests/unit/grading-parity.test.js.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';
import { gradeQuestion } from '../../lib/scoring.js';
import { answerReadings, sameWrittenAnswer, writtenAnswerOptions, ambiguousAnswerKey, writtenAnswerMatches } from '../../shared/writtenAnswer.js';
import { numberWithin, questionProblem, optionText } from '../../shared/questionKey.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const fixture = (f) => JSON.parse(fs.readFileSync(new URL(`../fixtures/${f}.json`, import.meta.url), 'utf8'));
const { grading, content } = fixture('grading-parity');
const uid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
const tid = (n) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const qid = (t, n) => `b0000000-0000-4000-8000-${String(t * 1000 + n).padStart(12, '0')}`;
const ADMIN = uid(99); const SR = { role: 'service_role' };
const as = (u) => ({ role: 'authenticated', uid: u });
const lit = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const row = (q) => `jsonb_populate_record(NULL::public.questions, ${lit(JSON.stringify(q))}::jsonb)`;
// As the practice API sends an answer: always text.
const asText = (a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : String(a));

let db;
const one = (sql, opts) => db.psql(sql, opts)[0];
const addTest = (t, { n = 2, declared = n, system = 'milliy_sertifikat', status = 'published', pdf = null } = {}) => db.psql(`
  INSERT INTO public.mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count, pdf_url)
    VALUES ('${tid(t)}', 'T${t}', 'Matematika|Fizika', '${system}', false, 60, ${declared}, ${lit(pdf)});
  INSERT INTO public.questions (id, test_id, order_num, text, status, options, correct_option_index)
    SELECT ('b0000000-0000-4000-8000-' || lpad((${t} * 1000 + g)::text, 12, '0'))::uuid, '${tid(t)}', g, 'q' || g, '${status}', '["1","2","3","4"]', 2
    FROM generate_series(1, ${n}) g;`);
const start = (u, t) => db.tryPsql(`SELECT public.create_exam_session('${tid(t)}')`, as(u));
const started = (u, t) => { const r = start(u, t); assert.equal(r.ok, true, r.err); return r.out[0]; };
const paper = (sid) => db.tryPsql(`SELECT public.exam_session_paper('${sid}')`, SR);
const attempt = (q) => ({ question_id: q, user_answer: '2', is_correct: true, points_earned: 1 });
const finalize = (sid, u, attempts, total = attempts.length, seen = 'NULL') => `SELECT public.finalize_exam_session('${sid}', '${u}', 1, 2, 1, 1, ${total}, ${lit(JSON.stringify(attempts))}, 'manual', 60, ${seen})`;
const state = (sid) => one(`SELECT content_state FROM public.test_sessions WHERE id = '${sid}'`);
// What losing a paper would look like (a partial restore, a manual repair): not possible otherwise.
const losePaper = (sid) => db.psql(`ALTER TABLE public.exam_papers DISABLE TRIGGER USER; DELETE FROM public.exam_papers WHERE session_id = '${sid}'; ALTER TABLE public.exam_papers ENABLE TRIGGER USER;`);

const OLD = { live: 'c0000000-0000-4000-8000-000000000001', done: 'c0000000-0000-4000-8000-000000000002', from012: null, practiceOld: 'c0000000-0000-4000-8000-000000000003', practice012: null };

describe('final grading integrity (migration 013)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db, (f) => f < '012');
    db.psql(`INSERT INTO auth.users (id, email) SELECT ('11111111-1111-4111-8111-' || lpad(g::text, 12, '0'))::uuid, 'u' || g || '@example.com' FROM generate_series(1, 99) g;
      UPDATE public.profiles SET role = 'admin' WHERE id = '${ADMIN}';`);
    addTest(1);
    db.psql(`INSERT INTO public.test_sessions (id, user_id, test_id, status, session_type, expires_at, question_ids) VALUES
        ('${OLD.live}', '${uid(1)}', '${tid(1)}', 'in_progress', 'exam', now() + interval '1 hour', ARRAY['${qid(1, 1)}', '${qid(1, 2)}']::uuid[]);
      INSERT INTO public.test_sessions (id, user_id, test_id, status, session_type, completed_at, score) VALUES ('${OLD.done}', '${uid(2)}', '${tid(1)}', 'completed', 'exam', now(), 1);
      INSERT INTO public.test_sessions (id, user_id, status, session_type) VALUES ('${OLD.practiceOld}', '${uid(2)}', 'in_progress', 'practice');
      INSERT INTO public.session_questions (session_id, question_id) VALUES ('${OLD.practiceOld}', '${qid(1, 1)}');`);
    applyMigrationFiles(db, (f) => f.startsWith('012'));
    OLD.from012 = started(uid(3), 1);
    OLD.practice012 = one(`SELECT public.create_practice_session(ARRAY['${qid(1, 1)}']::uuid[])`, as(uid(4)));
    applyMigrationFiles(db, (f) => f >= '013');
  });
  after(() => db && db.stop());

  describe('SQL and JavaScript give the same answer (issues 1, 2, 4 and 5)', () => {
    test('every question type', () => {
      const checks = grading.flatMap((c) => [...c.right.map((a) => [c, a, 't']), ...(c.half || []).map((a) => [c, a, 'f']), ...c.wrong.map((a) => [c, a, 'f'])]);
      const got = db.psql(checks.map(([c, a]) => `SELECT coalesce(public.practice_answer_is_correct(${row(c.q)}, ${lit(asText(a))}), false);`).join('\n'));
      checks.forEach(([c, a, want], i) => assert.equal(got[i], want, `${c.name}: ${JSON.stringify(a)}`));
    });
    test('every key and content problem', () => {
      const got = db.psql(content.map((c) => `SELECT coalesce(public.question_problem(${row(c.q)}, ${!!c.pdf}), '-');`).join('\n'));
      content.forEach((c, i) => assert.equal(got[i], c.problem ?? '-', c.name));
    });
    test('the table of written answers', () => {
      const cases = fixture('written-answers');
      const got = db.psql(cases.map(([k, a]) => `SELECT public.written_answer_matches(${lit(k)}, ${lit(a)});`).join('\n'));
      cases.forEach(([k, a, want, why], i) => assert.equal(got[i], want ? 't' : 'f', `key ${k}, answer ${a}: ${why}`));
    });
    test('3000 generated answers and options', () => {
      let seed = 20260;
      const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
      const pick = (list) => list[rnd(list.length)];
      const atom = () => pick(['0', '1', '5', '12', '250', '1,250', '1,251', '0,250', '1.250', '1250', '1,25', '1,000,000', '100,200,300', '1/2', '2/4', '-', '+', ',', ', ', ' ,', '.', ' ', '\u00a0', '−', '(', ')', '[', '{', 'x', 'X', '=', '²', '^', '$', '\\', '\\(', '\\)', ';', 'e', 'E3', "o‘", "o'", '/', '<', 'ё', 'Ш', '\t']);
      const make = () => Array.from({ length: 1 + rnd(5) }, atom).join('');
      const pairs = Array.from({ length: 3000 }, () => { const a = make(); return [a, rnd(3) ? make() : a.replaceAll(',', '.')]; });
      const js = pairs.map(([k, a]) => JSON.stringify([answerReadings(k), sameWrittenAnswer(k, a), writtenAnswerOptions(k), ambiguousAnswerKey(k), writtenAnswerMatches(k, a), numberWithin(a, k, 0.25), optionText(k)]));
      const E = (s) => lit(s);
      const values = pairs.map(([k, a], i) => `(${i}, ${E(k)}, ${E(a)})`).join(',');
      const sql = db.psql(`SELECT jsonb_build_array(to_jsonb(public.answer_readings(k)), public.same_written_answer(k, a), to_jsonb(public.written_answer_options(k)), public.ambiguous_answer_key(k), public.written_answer_matches(k, a),
        EXISTS (SELECT 1 FROM unnest(public.answer_numbers(a)) x, unnest(public.answer_numbers(k)) y WHERE abs(x - y) <= 0.25), public.option_text(k)) FROM (VALUES ${values}) v(i, k, a) ORDER BY i`);
      const differ = pairs.flatMap((p, i) => (JSON.stringify(JSON.parse(sql[i])) === js[i] ? [] : [{ p, js: js[i], sql: sql[i] }]));
      assert.deepEqual(differ.slice(0, 5), [], `${differ.length} differ`);
    });
  });

  describe('approval (issue 4)', () => {
    test('incomplete content or an ambiguous key cannot be approved, whoever writes it', () => {
      addTest(10, { n: 1, status: 'pending_review' });
      const upd = (set, opts = as(ADMIN)) => db.tryPsql(`UPDATE public.questions SET ${set} WHERE id = '${qid(10, 1)}'`, opts);
      for (const [set, why] of [
        [`options = '["1","2","","4"]'`, 'empty_correct'], [`options = '["1","2","3",""]'`, 'empty_option'], [`options = '["1","2","3","3"]'`, 'duplicate_options'], [`text = ' '`, 'no_text'],
        [`question_type = 'numeric', key_type = 'numeric', correct_answer_text = '1,250', correct_option_index = NULL`, 'ambiguous_key']]) {
        for (const opts of [as(ADMIN), SR]) assert.match(upd(`${set}, status = 'published'`, opts).err, new RegExp(why));
        assert.equal(db.tryPsql(`BEGIN; UPDATE public.questions SET ${set} WHERE id = '${qid(10, 1)}'; ROLLBACK;`, as(ADMIN)).ok, true, 'a draft may be incomplete');
      }
      assert.equal(upd(`status = 'published'`).ok, true);
      assert.match(upd(`options = '["1","2","3","1"]'`).err, /duplicate_options/, 'nor made incomplete while approved');
      assert.match(upd(`text = ''`).err, /no_text/);
      assert.equal(upd(`text = '', image_url = 'https://x.test/1.png'`).ok, true);
    });
    test('an answer sheet for a PDF paper may be blank; without the PDF its exam does not start', () => {
      addTest(11, { n: 2, status: 'pending_review', pdf: 'exam-pdfs/tests/x/1.pdf' });
      db.psql(`UPDATE public.questions SET text = '', options = '["","","",""]', status = 'published' WHERE test_id = '${tid(11)}'`, as(ADMIN));
      assert.equal(start(uid(11), 11).ok, true);
      db.psql(`UPDATE public.mock_tests SET pdf_url = NULL WHERE id = '${tid(11)}'`, as(ADMIN));
      assert.match(start(uid(12), 11).err, /Test is not ready/);
    });
    test('questions approved earlier keep their status and can be archived, but do not count', () => {
      addTest(12, { n: 90, system: 'dtm' });
      for (const [q, set] of [[41, `options = '["1","2","","4"]'`], [42, `options = '["1","1","3","4"]'`]]) {
        db.psql(`ALTER TABLE public.questions DISABLE TRIGGER USER; UPDATE public.questions SET ${set} WHERE id = '${qid(12, q)}'; ALTER TABLE public.questions ENABLE TRIGGER USER;`);
        assert.equal(one(`SELECT problem || held_back FROM public.exam_question_set('${tid(12)}')`, SR), 'count1');
        assert.match(start(uid(13), 12).err, /Test is not ready/);
        assert.equal(db.tryPsql(`UPDATE public.questions SET topic = 'x' WHERE id = '${qid(12, q)}'`, as(ADMIN)).ok, true, 'other fields can be edited');
        db.psql(`UPDATE public.questions SET options = '["1","2","3","4"]' WHERE id = '${qid(12, q)}'`, as(ADMIN));
      }
      assert.equal(start(uid(13), 12).ok, true, 'and it starts once they are corrected');
    });
  });

  describe('practice (issue 5)', () => {
    const add = (t, n, q) => db.psql(`UPDATE public.questions SET question_type = '${q.question_type}', key_type = '${q.question_type}', options = ${lit(q.options ? JSON.stringify(q.options) : null)}, correct_option_index = NULL, correct_answer_text = ${lit(q.correct_answer_text)} WHERE id = '${qid(t, n)}'`, as(ADMIN));
    test('a two-part question is drawn and checked; an essay is neither drawn at random nor checked', () => {
      addTest(20, { n: 3 });
      db.psql(`UPDATE public.mock_tests SET subject = 'Yakka' WHERE id = '${tid(20)}'`);
      add(20, 1, { question_type: 'multipart_ab', correct_answer_text: '{"a":0,"b":2}' });
      add(20, 2, { question_type: 'essay' });
      const check = (sid, q, a) => db.tryPsql(`SELECT public.check_practice_answer('${sid}', '${q}', ${lit(a)})`, as(uid(20)));
      const sid = one(`SELECT public.generate_random_practice_session('Yakka', NULL, 10)`, as(uid(20)));
      assert.deepEqual(db.psql(`SELECT question_id FROM public.session_questions WHERE session_id = '${sid}' ORDER BY 1`), [qid(20, 1), qid(20, 3)]);
      assert.match(check(sid, qid(20, 1), '{"a":"0","b":"2"}').out[0], /"isCorrect": true/);
      const own = one(`SELECT public.create_practice_session(ARRAY['${qid(20, 2)}']::uuid[])`, as(uid(20)));
      assert.match(check(own, qid(20, 2), 'matn').err, /cannot be checked in practice/, 'an essay can be in a custom test, which is submitted as a whole');
    });
    test('incomplete questions are not given in practice', () => {
      addTest(21, { n: 2 });
      db.psql(`ALTER TABLE public.questions DISABLE TRIGGER USER; UPDATE public.questions SET options = '["1","2","","4"]' WHERE id = '${qid(21, 1)}'; ALTER TABLE public.questions ENABLE TRIGGER USER;`);
      const sid = one(`SELECT public.create_practice_session(ARRAY['${qid(21, 1)}', '${qid(21, 2)}']::uuid[])`, as(uid(21)));
      assert.deepEqual(db.psql(`SELECT question_id FROM public.session_questions WHERE session_id = '${sid}'`), [qid(21, 2)]);
      assert.deepEqual(db.psql(`SELECT count(*) FROM public.get_question_metadata(ARRAY['${tid(21)}']::uuid[])`, as(uid(21))), ['1']);
    });
  });

  describe('which sessions must have a paper (issue 3)', () => {
    test('existing sessions are told apart by what was stored for them', () => {
      assert.deepEqual([OLD.live, OLD.done, OLD.from012, OLD.practiceOld, OLD.practice012].map(state), ['stored_late', 'legacy', 'stored', 'legacy', 'stored']);
      assert.equal(state(started(uid(30), 1)), 'stored', 'a new one');
    });
    test('nobody can change it afterwards', () => {
      for (const opts of [as(uid(3)), as(ADMIN), SR]) {
        const r = db.tryPsql(`UPDATE public.test_sessions SET content_state = 'legacy' WHERE id = '${OLD.from012}'`, opts);
        assert.equal(state(OLD.from012), 'stored', r.err);
      }
    });
    test('a paper that is missing, incomplete or another session’s is an error, not "no paper"', () => {
      addTest(31); addTest(32);
      const sid = started(uid(31), 31);
      assert.equal(paper(sid).ok, true);
      const tamper = (sql) => db.psql(`ALTER TABLE public.exam_papers DISABLE TRIGGER USER; ${sql}; ALTER TABLE public.exam_papers ENABLE TRIGGER USER;`);
      const versions = one(`SELECT version_ids FROM public.exam_papers WHERE session_id = '${sid}'`);
      const other = one(`SELECT version_ids FROM public.exam_papers WHERE session_id = '${started(uid(31), 32)}'`);
      const again = started(uid(32), 31);
      for (const bad of [`version_ids = version_ids[1:1], points = points[1:1]`, `version_ids = '${other}'`, `version_ids = ARRAY[version_ids[2], version_ids[1]]`, `version_ids = ARRAY[version_ids[1], 999999]`, `captured = 'in_progress'`]) {
        tamper(`UPDATE public.exam_papers SET ${bad} WHERE session_id = '${again}'`);
        assert.match(paper(again).err, /missing or incomplete/, bad);
        tamper(`UPDATE public.exam_papers SET version_ids = '${versions}', points = '{1,1}', captured = 'start' WHERE session_id = '${again}'`);
      }
      assert.equal(paper(again).ok, true);
      losePaper(again);
      assert.match(paper(again).err, /missing or incomplete/);
      assert.equal(paper(OLD.done).out.length, 0, 'NULL only for a legacy session');
    });
    test('it cannot be finished without its paper, nor with other questions, a wrong size or a repeated question', () => {
      addTest(33);
      const sid = started(uid(33), 33);
      const good = [attempt(qid(33, 1)), attempt(qid(33, 2))];
      for (const sql of [finalize(sid, uid(33), good, 1), finalize(sid, uid(33), [good[0], attempt(qid(1, 1))]), finalize(sid, uid(33), [good[0], good[0]]), finalize(sid, uid(33), [good[0], attempt(null)])]) {
        assert.match(db.tryPsql(sql, SR).err, /does not match the stored exam paper/);
      }
      losePaper(sid);
      assert.match(db.tryPsql(finalize(sid, uid(33), good), SR).err, /missing or incomplete/);
      assert.equal(one(`SELECT status || '|' || (score IS NULL) || '|' || (SELECT count(*) FROM public.attempts WHERE session_id = '${sid}') FROM public.test_sessions WHERE id = '${sid}'`), 'in_progress|true|0');
    });
    test('running and legacy sessions can still be finished', () => {
      assert.equal(db.tryPsql(finalize(OLD.live, uid(1), [attempt(qid(1, 1)), attempt(qid(1, 2))]), SR).ok, true);
      const legacy = one(`INSERT INTO public.test_sessions (user_id, test_id, status, session_type, expires_at, content_state) VALUES ('${uid(34)}', '${tid(1)}', 'in_progress', 'exam', now() + interval '1 hour', 'legacy') RETURNING id`);
      assert.equal(db.tryPsql(finalize(legacy, uid(34), [attempt(qid(1, 1))]), SR).ok, true);
    });
    test('saves and submissions at once: one result, no deadlock', async () => {
      addTest(35);
      for (let round = 0; round < 5; round += 1) {
        const u = uid(40 + round);
        const sid = started(u, 35);
        const save = (seq) => db.psqlAsync(`SELECT public.save_exam_answers('${sid}', '${u}', '[{"question_id":"${qid(35, 1)}","answer":${seq % 4},"flagged":false,"time_spent_ms":0,"client_seq":${seq}}]', 10)`, SR);
        const good = [attempt(qid(35, 1)), attempt(qid(35, 2))];
        const submit = () => db.psqlAsync(finalize(sid, u, good, 2), SR);
        const results = await Promise.all([save(1), submit(), save(2), submit(), save(3), submit()]);
        assert.equal([results[1], results[3], results[5]].filter((r) => r.ok).length, 1);
        assert.equal(one(`SELECT count(*) FROM public.attempts WHERE session_id = '${sid}'`), '2');
        for (const r of [results[0], results[2], results[4]]) if (!r.ok) assert.doesNotMatch(r.err, /deadlock/);
      }
    });
  });

  test('applying 013 twice changes nothing', () => {
    const FP = fs.readFileSync(new URL('../../docs/redesign/prod-backup/schema_fingerprint.sql', import.meta.url), 'utf8');
    const snap = () => [...db.psql(FP), ...db.psql(`SELECT id || content_state FROM public.test_sessions ORDER BY id`)];
    const a = snap();
    applyMigrationFiles(db, (f) => f >= '013');
    assert.deepEqual(snap(), a);
  });

  test('students cannot call the rules or read a paper', () => {
    for (const f of [`question_problem(NULL::public.questions, false)`, `answer_readings('1')`, `exam_session_paper('${OLD.live}')`, `exam_question_set('${tid(1)}')`]) {
      for (const opts of [as(uid(1)), { role: 'anon' }]) assert.match(db.tryPsql(`SELECT public.${f}`, opts).err, /permission denied/, f);
    }
  });

  test('gradeQuestion is what practice shows as right or wrong', () => { // the fixture is not empty
    assert.ok(grading.length > 20 && content.length > 50);
    assert.equal(questionProblem(content[0].q), null);
    assert.equal(gradeQuestion(grading[0].q, grading[0].right[0]).isCorrect, true);
  });
});
