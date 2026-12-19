// The original mathematics mock tests seed (supabase/seed/original_math_mocks.sql)
// against the real migrations: it loads cleanly and idempotently, stays hidden from
// students until an admin publishes a test, and a published test can be sat and graded
// end to end with its stored answer keys.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';
import { SEED_FILE } from '../../content/original-math-mocks/build.js';
import { gradeSubmission } from '../../lib/scoring.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const STUDENT = 'f1111111-1111-4111-8111-111111111111';
const ADMIN = 'f2222222-2222-4222-8222-222222222222';
const TITLE = 'Matematika: 189prep mualliflik varianti %';

let db; let firstTest;
const asStudent = (sql) => db.tryPsql(sql, { role: 'authenticated', uid: STUDENT });

describe('original mathematics mock tests seed', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    db.psql(`INSERT INTO auth.users (id, email) VALUES ('${STUDENT}', 'student@example.test'), ('${ADMIN}', 'admin@example.test');
             UPDATE public.profiles SET role = 'admin' WHERE id = '${ADMIN}';`);
    db.psql(fs.readFileSync(SEED_FILE, 'utf8'));
    firstTest = db.psql(`SELECT id FROM public.mock_tests WHERE title LIKE '${TITLE}' ORDER BY title LIMIT 1;`)[0];
  });
  after(() => db && db.stop());

  test('loads 40 hidden, free Milliy sertifikat mathematics tests with 1200 published questions', () => {
    assert.deepEqual(db.psql(`SELECT count(*), bool_and(is_hidden), bool_or(is_premium), min(exam_system), min(subject), sum(question_count)
                              FROM public.mock_tests WHERE title LIKE '${TITLE}';`), ['40|t|f|milliy_sertifikat|Matematika|1200']);
    assert.deepEqual(db.psql(`SELECT count(*), count(DISTINCT test_id), min(status), max(status), min(question_type), max(question_type)
                              FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id WHERE t.title LIKE '${TITLE}';`),
      ['1200|40|published|published|mcq|mcq']);
  });

  test('every stored key points at one of four options', () => {
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id
                              WHERE t.title LIKE '${TITLE}' AND (jsonb_array_length(q.options) <> 4 OR q.correct_option_index NOT BETWEEN 0 AND 3);`), ['0']);
  });

  test('running the seed again changes nothing', () => {
    db.psql(fs.readFileSync(SEED_FILE, 'utf8'));
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id WHERE t.title LIKE '${TITLE}';`), ['1200']);
  });

  test('hidden tests are invisible to students and cannot be started or practised', () => {
    assert.deepEqual(asStudent(`SELECT count(*) FROM public.mock_tests WHERE title LIKE '${TITLE}';`).out, ['0']);
    assert.match(asStudent(`SELECT public.create_exam_session('${firstTest}');`).err, /Test not found/);
    assert.match(asStudent("SELECT public.generate_random_practice_session('Matematika', NULL, 10);").err, /No matching questions/);
  });

  test('after an admin publishes a test, a student can sit it and the keys grade it correctly', async () => {
    const r = db.tryPsql(`UPDATE public.mock_tests SET is_hidden = false WHERE id = '${firstTest}' RETURNING id;`, { role: 'authenticated', uid: ADMIN });
    assert.equal(r.ok, true, r.err);
    assert.deepEqual(asStudent(`SELECT count(*) FROM public.mock_tests WHERE title LIKE '${TITLE}';`).out, ['1']);
    const s = asStudent(`SELECT public.create_exam_session('${firstTest}');`);
    assert.equal(s.ok, true, s.err);

    // The server grades with the service role; read the rows as it does.
    const rows = db.psql(`SELECT json_agg(q ORDER BY q.order_num) FROM public.questions q WHERE q.test_id = '${firstTest}';`);
    const qs = JSON.parse(rows.join('\n'));
    const perfect = Object.fromEntries(qs.map((q) => [q.id, q.correct_option_index]));
    const allWrong = Object.fromEntries(qs.map((q) => [q.id, (q.correct_option_index + 1) % 4]));
    const best = await gradeSubmission({ questions: qs, answers: perfect, examSystem: 'milliy_sertifikat' });
    const worst = await gradeSubmission({ questions: qs, answers: allWrong, examSystem: 'milliy_sertifikat' });
    assert.deepEqual([best.score, best.maxScore, best.correctCount], [30, 30, 30]);
    assert.deepEqual([worst.score, worst.correctCount], [0, 0]);
  });

  test('published questions are available to practice once the exam is over, answer keys stay server-side', () => {
    // While the student is sitting the exam, its questions are sealed from practice (SEC-01).
    assert.match(asStudent("SELECT public.generate_random_practice_session('Matematika', NULL, 30);").err, /No matching questions/);
    db.psql(`UPDATE public.test_sessions SET status = 'completed', completed_at = now() WHERE user_id = '${STUDENT}' AND status = 'in_progress';`);
    const r = asStudent("SELECT public.generate_random_practice_session('Matematika', NULL, 30);");
    assert.equal(r.ok, true, r.err);
    assert.equal(asStudent('SELECT correct_option_index FROM public.questions LIMIT 1;').out.length, 0);
  });
});
