// Migration 016 on real PostgreSQL: question texts without keys, clearing profile fields,
// participant counts, stored essay grades, and its rollback.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const T = 'a0000000-0000-4000-8000-000000000001';
const HIDDEN = 'a0000000-0000-4000-8000-000000000002';
const Q = (n) => `b0000000-0000-4000-8000-00000000000${n}`;
const as = (uid) => ({ role: 'authenticated', uid });
let db;

describe('student data (migration 016)', { skip }, () => {
  before(() => {
    db = startPostgres(); applyMigrations(db);
    db.psql(`INSERT INTO auth.users (id, email) VALUES ('${A}', 'a@example.com'), ('${B}', 'b@example.com');
      INSERT INTO public.mock_tests (id, title, subject, is_hidden, duration_minutes, question_count) VALUES ('${T}', 'Test', 'M', false, 60, 3), ('${HIDDEN}', 'Hidden', 'M', true, 60, 1);
      INSERT INTO public.questions (id, test_id, order_num, text, topic, status, options, correct_option_index) VALUES
        ('${Q(1)}', '${T}', 1, 'answered', 'topic', 'published', '["a","b"]', 1), ('${Q(2)}', '${T}', 2, 'bookmarked', NULL, 'published', '["a","b"]', 0),
        ('${Q(3)}', '${T}', 3, 'never seen', NULL, 'published', '["a","b"]', 0);
      INSERT INTO public.test_sessions (user_id, test_id, status, completed_at) VALUES ('${A}', '${T}', 'completed', now()), ('${A}', '${T}', 'completed', now()), ('${B}', '${T}', 'completed', now()), ('${B}', '${HIDDEN}', 'completed', now());
      INSERT INTO public.attempts (user_id, test_id, question_id, is_correct) VALUES ('${A}', '${T}', '${Q(1)}', false);
      INSERT INTO public.bookmarks (user_id, question_id) VALUES ('${A}', '${Q(2)}');`);
  });
  after(() => db?.stop());

  const texts = (uid) => db.psql(`SELECT text || '/' || coalesce(topic, '-') || '/' || test_title FROM public.get_my_question_texts(ARRAY['${Q(1)}','${Q(2)}','${Q(3)}']::uuid[]) ORDER BY 1`, as(uid));

  test('question texts: only the caller\'s answered or bookmarked questions, and no key', () => {
    assert.deepEqual(texts(A), ['answered/topic/Test', 'bookmarked/-/Test']);
    assert.deepEqual(texts(B), []);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.questions`, as(A)), ['0'], 'the table itself stays closed');
    const columns = db.psql(`SELECT array_to_string(proargnames, ',') FROM pg_proc WHERE proname = 'get_my_question_texts'`)[0];
    assert.equal(columns, 'p_question_ids,id,text,topic,test_title');
    assert.equal(db.tryPsql(`SELECT * FROM public.get_my_question_texts('{}')`, { role: 'anon' }).ok, false);
  });

  test('question texts of an exam the student is taking now are left out', () => {
    db.psql(`INSERT INTO public.test_sessions (id, user_id, test_id, status, session_type, started_at, expires_at) VALUES ('c0000000-0000-4000-8000-000000000001', '${A}', '${T}', 'in_progress', 'exam', now(), now() + interval '1 hour')`);
    assert.equal(db.psql(`SELECT public.answer_key_locked_for('${A}', '${T}')`)[0], 't', 'the exam is open');
    assert.deepEqual(texts(A), []);
    db.psql(`UPDATE public.test_sessions SET status = 'abandoned' WHERE id = 'c0000000-0000-4000-8000-000000000001'`);
    assert.equal(texts(A).length, 2);
  });

  test('a note on a bookmark: only the owner writes it', () => {
    db.psql(`UPDATE public.bookmarks SET note_text = 'mine'`, as(A));
    db.psql(`UPDATE public.bookmarks SET note_text = 'theirs'`, as(B));
    assert.deepEqual(db.psql(`SELECT note_text FROM public.bookmarks`), ['mine']);
  });

  test('an emptied profile field is cleared; the name, the goal and the plan are not', () => {
    db.psql(`UPDATE public.profiles SET target_score = '180', exam_date = '2027-06-15' WHERE id = '${A}'`);
    const save = (args) => db.tryPsql(`SELECT concat_ws('|', full_name, coalesce(phone, '-'), coalesce(target_university, '-'), target_score, exam_date, subscription_tier, role) FROM public.save_my_profile(${args});`, as(A));
    assert.deepEqual(save(`'Ali', '+998901234567', 'TATU'`).out, ['Ali|+998901234567|TATU|180|2027-06-15|free|user']);
    assert.deepEqual(save(`'', NULL, ''`).out, ['Ali|-|-|180|2027-06-15|free|user']);
    assert.match(save(`'Ali', '12', NULL`).err, /Invalid phone number format/);
    assert.equal(db.tryPsql(`SELECT public.save_my_profile('x', NULL, NULL)`, { role: 'anon' }).ok, false);
  });

  test('participants are counted once each, hidden tests are not listed', () => {
    assert.deepEqual(db.psql(`SELECT test_id || ' ' || unique_users_count FROM public.get_test_participant_counts()`, as(B)), [`${T} 2`]);
  });

  test('stored essay grades are closed to users', () => {
    for (const role of ['anon', 'authenticated']) assert.match(db.tryPsql('SELECT * FROM public.essay_results', { role, uid: A }).err, /permission denied/);
    assert.equal(db.tryPsql(`INSERT INTO public.essay_results (session_id, result) SELECT id, '{"score":"18 / 24"}' FROM public.test_sessions LIMIT 1`, { role: 'service_role' }).ok, true);
  });

  test('rollback_016.sql returns the 015 schema, and 016 applies again', () => {
    const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
    const fresh = db.psql(FP);
    const db015 = startPostgres();
    try {
      applyMigrations(db015, (f) => f < '016');
      db.psql(read('docs/redesign/prod-backup/rollback_016.sql'));
      assert.deepEqual(db.psql(FP), db015.psql(FP));
      applyMigrationFiles(db, (f) => f >= '016');
      assert.deepEqual(db.psql(FP), fresh);
    } finally { db015.stop(); }
  });
});
