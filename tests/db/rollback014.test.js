// docs/redesign/prod-backup/rollback_014.sql returns a 014 database to the 013 functions and
// triggers, keeps every student's data out of reach of the API, and applying 014 again takes
// it back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const ROLLBACK = read('docs/redesign/prod-backup/rollback_014.sql');
const FP = read('docs/redesign/prod-backup/schema_fingerprint.sql');
const ACL = `select p.oid::regprocedure::text||'|'||has_function_privilege('anon', p.oid, 'EXECUTE')||','||has_function_privilege('authenticated', p.oid, 'EXECUTE')||','||has_function_privilege('service_role', p.oid, 'EXECUTE')||','||p.prosecdef||','||p.provolatile::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' order by 1`;
const TRG = `select tgrelid::regclass||'.'||tgname from pg_trigger where not tgisinternal order by 1`;
const REL = `select relname||'|'||coalesce(relacl::text,'')||'|'||relrowsecurity||relforcerowsecurity from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v','S') order by 1`;
const snapshot = (d) => [FP, ACL, TRG, REL].flatMap((q) => d.psql(q));
// What the rollback leaves in place on purpose.
const KEPT = [/^col\|test_sessions\.learning_(kind|config)\|/, /^col\|session_questions\.time_spent_ms\|/, /^col\|bookmarks\.note_text\|/, /^con\|test_sessions\.test_sessions_learning_kind_check\|/];
const U = '11111111-1111-4111-8111-111111111111';
const T = 'a0000000-0000-4000-8000-000000000001';
const Q = (n) => `b0000000-0000-4000-8000-00000000000${n}`;
const SR = { role: 'service_role' }; const ME = { role: 'authenticated', uid: U };

let db; let db013;
before(() => {
  if (skip) return;
  db013 = startPostgres(); applyMigrations(db013, (f) => f < '014');
  db = startPostgres(); applyMigrations(db, (f) => f < '015');
});
after(() => { db?.stop(); db013?.stop(); });

test('rollback and reapplication with data', { skip }, () => {
  const fresh = snapshot(db);
  db.psql(`INSERT INTO auth.users (id, email) VALUES ('${U}', 's@example.com');
    INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden, question_count) VALUES ('${T}', 'T', 'Matematika', 'milliy_sertifikat', false, 4);
    INSERT INTO questions (id, test_id, order_num, text, status, options, correct_option_index, topic) SELECT ('b0000000-0000-4000-8000-00000000000' || g)::uuid, '${T}', g, 'q' || g, 'published', '["a","b"]', 1, 'Algebra' FROM generate_series(1, 4) g;`);
  const start = (kind, list) => JSON.parse(db.psql(`SELECT learning_start_session('${U}', '${kind}', ARRAY[${list.map((n) => `'${Q(n)}'`)}]::uuid[], '{}')`, SR)[0]).sessionId;
  const answer = (s, n, a) => db.psql(`SELECT learning_submit_answer('${U}', '${s}', '${Q(n)}', '${a}', 1000)`, SR);
  const done = start('topic', [1, 2]); answer(done, 1, '0'); answer(done, 2, '1');
  const open = start('daily', [1, 2, 3]); answer(open, 2, '1');
  db.psql(`SELECT learning_save_goals('${U}', '{"examSystem":"dtm","subjects":["matematika","fizika"],"status":"completed"}');
    SELECT learning_save_plan('${U}', 0, learning_today(), '[{"day":"2030-01-01","kind":"topic","minutes":10}]', '{}', NULL, 'test');
    SELECT ai_explanation_finish((ai_explanation_claim('${U}', '${Q(1)}', NULL, 'k', 'steps', 'uz')->>'requestId')::uuid, '{"t":1}', 'm', NULL, 1, 1);`, SR);
  db.psql(`UPDATE learning_settings SET value = 25 WHERE key = 'practice_free_daily'`); // changed by an admin
  const TABLES = ['learning_settings', 'learning_goals', 'learning_usage', 'daily_sets', 'review_items', 'review_log', 'study_plans', 'study_plan_tasks', 'ai_explanations', 'ai_explanation_requests'];
  const data = (schema) => TABLES.flatMap((t) => db.psql(`SELECT '${t}' || md5(x::text) FROM ${schema}.${t} x ORDER BY 1`));
  const results = () => db.psql(`SELECT md5(a::text) FROM attempts a UNION ALL SELECT id || coalesce(score::text, '-') FROM test_sessions ORDER BY 1`);
  const [before, resultsBefore] = [data('public'), results()];
  assert.ok(before.length >= 18, String(before.length));

  assert.match(db.tryPsql(read('docs/redesign/prod-backup/rollback_013.sql')).err, /run rollback_014\.sql first/);

  db.psql(ROLLBACK);
  assert.deepEqual(snapshot(db).filter((l) => !KEPT.some((k) => k.test(l))), snapshot(db013));
  assert.deepEqual([data('learning_data_014'), results()], [before, resultsBefore], 'nothing is lost');
  for (const role of ['anon', 'authenticated', 'service_role']) assert.match(db.tryPsql('SELECT * FROM learning_data_014.learning_goals', { role }).err, /permission denied/);
  assert.deepEqual(db.psql(`SELECT id || status FROM test_sessions WHERE learning_kind IS NOT NULL ORDER BY 1`), [`${done}completed`, `${open}abandoned`].sort());

  // The 013 version works: practice without an allowance, an exam, an edited question.
  const legacy = db.psql(`SELECT create_practice_session(ARRAY['${Q(3)}']::uuid[])`, ME)[0];
  assert.equal(JSON.parse(db.psql(`SELECT check_practice_answer('${legacy}', '${Q(3)}', '0')`, ME)[0]).isCorrect, false);
  db.psql(`UPDATE questions SET topic = 'Geometriya' WHERE id = '${Q(4)}'`);
  assert.equal(db.tryPsql(`SELECT create_exam_session('${T}')`, ME).ok, true);
  db.psql(`UPDATE test_sessions SET status = 'abandoned' WHERE session_type = 'exam'`);

  applyMigrationFiles(db, (f) => f >= '014' && f < '015');
  assert.deepEqual(snapshot(db), fresh);
  const again = data('public');
  assert.deepEqual(before.filter((x) => !again.includes(x)), [], 'everything is back');
  assert.deepEqual(db.psql(`SELECT right(question_id::text, 1) || wrong_count FROM review_items ORDER BY 1`), ['11', '31'], 'with the mistake made meanwhile');
  assert.deepEqual(db.psql(`SELECT topic FROM learning_questions WHERE id = '${Q(4)}'`), ['geometriya']);
  assert.deepEqual(db.psql(`SELECT to_regnamespace('learning_data_014') IS NULL`), ['t']);
  assert.equal(JSON.parse(db.psql(`SELECT learning_session('${U}', '${done}')`, SR)[0]).questions[0].result.correctOptionIndex, 1);

  db.psql(ROLLBACK); applyMigrationFiles(db, (f) => f >= '014' && f < '015'); // and once more
  assert.deepEqual([snapshot(db), data('public')], [fresh, again]);
});

test('rolling back an unused 014', { skip }, () => {
  const d = startPostgres();
  try {
    applyMigrations(d, (f) => f < '015'); const fresh = snapshot(d);
    d.psql(ROLLBACK);
    assert.match(d.tryPsql(ROLLBACK).err, /does not exist|already exists/, 'a second rollback is refused');
    applyMigrationFiles(d, (f) => f >= '014' && f < '015');
    assert.deepEqual(snapshot(d), fresh);
  } finally { d.stop(); }
});
