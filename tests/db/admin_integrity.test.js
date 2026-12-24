// Migration 011 on real PostgreSQL: approved questions only and a fixed question list,
// written answers in SQL, updated_at, the last admin, PDF bucket rules, error reports.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const CASES = JSON.parse(fs.readFileSync(new URL('../fixtures/written-answers.json', import.meta.url), 'utf8'));
const ADMIN = '33333333-3333-4333-8333-333333333333';
const ADMIN2 = '44444444-4444-4444-8444-444444444444';
const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';
const T = 'a0000000-0000-4000-8000-000000000001';
const T_OLD = 'a0000000-0000-4000-8000-000000000002';
const S_OLD = 'c0000000-0000-4000-8000-000000000001';
const Q = (n) => `b0000000-0000-4000-8000-00000000000${n}`;
const lit = (s) => `'${s.replace(/'/g, "''")}'`;
const as = (uid) => ({ role: 'authenticated', uid });

let db;
const one = (sql, opts) => db.psql(sql, opts)[0];
const start = (uid, t = T) => db.tryPsql(`SELECT public.create_exam_session('${t}');`, as(uid));
const save = (sid, qid) => db.tryPsql(`SELECT public.save_exam_answers('${sid}', '${U}', '[{"question_id":"${qid}","answer":0,"flagged":false,"time_spent_ms":0,"client_seq":1}]', 10);`, { role: 'service_role' });

describe('admin content integrity (migration 011)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db, (f) => f < '011');
    db.psql(`
      INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'a@example.com'), ('${ADMIN2}', 'a2@example.com'), ('${U}', 'u@example.com'), ('${V}', 'v@example.com');
      UPDATE public.profiles SET role = 'admin' WHERE id IN ('${ADMIN}', '${ADMIN2}');
      INSERT INTO public.mock_tests (id, title, subject, is_hidden, duration_minutes, question_count) VALUES
        ('${T}', 'T', 'M', false, 60, 2), ('${T_OLD}', 'Old', 'M', false, 60, 2);
      INSERT INTO public.questions (id, test_id, order_num, text, status, options, correct_option_index) VALUES
        ('${Q(1)}', '${T}', 1, 'q1', 'published', '["a","b"]', 0), ('${Q(2)}', '${T}', 2, 'q2', 'approved', '["a","b"]', 0),
        ('${Q(3)}', '${T}', 3, 'q3', 'pending_review', '["a","b"]', 0),
        ('${Q(4)}', '${T_OLD}', 2, 'q4', 'pending_review', '["a","b"]', 0), ('${Q(5)}', '${T_OLD}', 1, 'q5', 'pending_review', '["a","b"]', 0);
      INSERT INTO public.test_sessions (id, user_id, test_id, status, session_type, expires_at) VALUES ('${S_OLD}', '${U}', '${T_OLD}', 'in_progress', 'exam', now() + interval '1 hour');`);
    applyMigrationFiles(db, (f) => f.startsWith('011'));
  });
  after(() => db && db.stop());

  test('an exam under way during the update keeps every question it had, in order', () => {
    assert.equal(one(`SELECT question_ids FROM public.test_sessions WHERE id = '${S_OLD}'`), `{${Q(5)},${Q(4)}}`);
    assert.equal(start(U, T_OLD).out[0], S_OLD, 'and can be resumed');
    assert.equal(save(S_OLD, Q(4)).ok, true);
  });

  test('a new session gets approved questions only; autosave refuses the others', () => {
    const r = start(U);
    assert.equal(r.ok, true, r.err);
    assert.equal(one(`SELECT question_ids FROM public.test_sessions WHERE id = '${r.out[0]}'`), `{${Q(1)},${Q(2)}}`);
    assert.equal(save(r.out[0], Q(1)).ok, true);
    assert.match(save(r.out[0], Q(3)).err, /Question not in this session/);
    db.psql(`UPDATE public.questions SET status = 'published' WHERE id = '${Q(3)}'`);
    assert.match(save(r.out[0], Q(3)).err, /Question not in this session/, 'later approval does not add it');
    db.psql(`UPDATE public.questions SET status = 'pending_review' WHERE id = '${Q(3)}'`);
  });

  test('refused when approval leaves the exam empty or short; no other session is abandoned', () => {
    const before = one(`SELECT count(*) FROM public.test_sessions WHERE status = 'in_progress'`);
    assert.match(start(V, T_OLD).err, /Test is not ready/);
    assert.match(start(ADMIN, T_OLD).err, /Test is not ready/, 'admins too');
    db.psql(`UPDATE public.mock_tests SET question_count = 3 WHERE id = '${T}'`);
    assert.match(start(V).err, /Test is not ready/);
    db.psql(`UPDATE public.mock_tests SET question_count = NULL WHERE id = '${T}'`);
    assert.match(start(V).err, /Test is not ready/, 'no declared size: every question must be approved');
    db.psql(`UPDATE public.mock_tests SET question_count = 2 WHERE id = '${T}'`);
    assert.equal(one(`SELECT count(*) FROM public.test_sessions WHERE status = 'in_progress'`), before);
  });

  test('students cannot change or read the rule: helpers are not callable, the list is read-only', () => {
    assert.match(db.tryPsql(`SELECT * FROM public.exam_question_set('${T}')`, as(U)).err, /permission denied/);
    assert.match(db.tryPsql(`SELECT public.written_answer_matches('a', 'a')`, as(U)).err, /permission denied/);
    assert.deepEqual(db.psql(`UPDATE public.test_sessions SET question_ids = '{}' WHERE user_id = '${U}' RETURNING id`, as(U)), []);
  });

  test('written answers follow the same table as the JavaScript version', () => {
    const got = db.psql(`SELECT ok FROM (VALUES ${CASES.map(([k, a], i) => `(${i}, public.written_answer_matches(${lit(k)}, ${lit(a)}))`).join(', ')}) v(i, ok) ORDER BY i`);
    CASES.forEach(([k, a, expected, why], i) => assert.equal(got[i], expected ? 't' : 'f', `key ${k}, answer ${a}: ${why}`));
  });

  test('practice checking uses them, and numeric answers accept digit groups', () => {
    const check = (type, key, answer) => one(`SELECT public.practice_answer_is_correct(jsonb_populate_record(NULL::public.questions, '${JSON.stringify({ question_type: type, correct_answer_text: key })}'), ${lit(answer)})`);
    assert.equal(check('written', '3,5', '3'), 'f');
    assert.equal(check('written', '3,5', '3.5'), 't');
    assert.equal(check('numeric', '1000', '1 000'), 't');
    assert.equal(check('numeric', '-2,5', '−2.5'), 't');
    assert.equal(check('numeric', '5', 'abc'), 'f');
  });

  test('a conflicting edit is detected through updated_at', () => {
    const v1 = one(`SELECT updated_at FROM public.questions WHERE id = '${Q(1)}'`);
    const write = (text, seen) => db.psql(`UPDATE public.questions SET text = '${text}' WHERE id = '${Q(1)}' AND updated_at = '${seen}' RETURNING updated_at`, as(ADMIN));
    const v2 = write('first', v1);
    assert.equal(v2.length, 1);
    assert.deepEqual(write('second', v1), [], 'the second editor had an old copy');
    assert.equal(write('second', v2[0]).length, 1);
  });

  describe('the last active admin', () => {
    const demote = (id, by) => db.tryPsql(`UPDATE public.profiles SET role = 'user' WHERE id = '${id}'`, as(by));
    test('one of two can be demoted; the last cannot be demoted, blocked or deleted', () => {
      assert.equal(demote(ADMIN2, ADMIN).ok, true);
      assert.match(demote(ADMIN, ADMIN).err, /Last active admin/);
      assert.match(db.tryPsql(`UPDATE public.profiles SET is_suspended = true WHERE id = '${ADMIN}'`).err, /Last active admin/);
      assert.equal(db.tryPsql(`UPDATE public.profiles SET full_name = 'New name' WHERE id = '${ADMIN}'`).ok, true);
      db.psql(`UPDATE public.profiles SET role = 'admin' WHERE id = '${ADMIN2}'`);
    });
    test('two admins demoting each other at the same moment: one stays', async () => {
      const slow = (id, by) => db.psqlAsync(`BEGIN; UPDATE public.profiles SET role = 'user' WHERE id = '${id}'; SELECT pg_sleep(0.5); COMMIT;`, as(by));
      const r = await Promise.all([slow(ADMIN, ADMIN2), slow(ADMIN2, ADMIN)]);
      assert.equal(r.filter((x) => x.ok).length, 1, JSON.stringify(r));
      assert.equal(one(`SELECT count(*) FROM public.profiles WHERE role = 'admin'`), '1');
      db.psql(`UPDATE public.profiles SET role = 'admin' WHERE id IN ('${ADMIN}', '${ADMIN2}')`);
    });
  });

  test('exam PDFs: a private bucket that only admins can read or write', () => {
    db.psql('ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY; GRANT USAGE ON SCHEMA storage TO anon, authenticated; GRANT SELECT, INSERT, UPDATE ON storage.objects TO anon, authenticated; GRANT EXECUTE ON FUNCTION storage.foldername(text) TO anon, authenticated;');
    assert.equal(one(`SELECT public FROM storage.buckets WHERE id = 'exam-pdfs'`), 'f');
    const add = `INSERT INTO storage.objects (bucket_id, name) VALUES ('exam-pdfs', 'x.pdf')`;
    assert.equal(db.tryPsql(add, as(U)).ok, false);
    assert.equal(db.tryPsql(add, { role: 'anon' }).ok, false);
    assert.equal(db.tryPsql(add, as(ADMIN)).ok, true);
    const seen = (o) => one(`SELECT count(*) FROM storage.objects WHERE bucket_id = 'exam-pdfs'`, o);
    assert.equal(seen(as(ADMIN)), '1');
    assert.equal(seen(as(U)), '0');
    assert.equal(seen({ role: 'anon' }), '0');
  });

  test('error reports: a student files their own; only admins read them and set the status', () => {
    const file = (by, uid) => db.tryPsql(`INSERT INTO public.error_reports (test_id, question_id, user_id, message) VALUES ('${T}', '${Q(1)}', '${uid}', 'xato')`, as(by));
    assert.equal(file(U, U).ok, true);
    assert.equal(file(U, V).ok, false);
    const set = (by, s) => db.tryPsql(`UPDATE public.error_reports SET status = '${s}' RETURNING status`, as(by));
    assert.deepEqual(set(U, 'resolved').out, []);
    assert.deepEqual(set(ADMIN, 'resolved').out, ['resolved']);
    assert.equal(set(ADMIN, 'nonsense').ok, false);
    assert.equal(one('SELECT count(*) FROM public.error_reports', as(U)), '0');
  });
});
