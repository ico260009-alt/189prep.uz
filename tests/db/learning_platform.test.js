// Migration 014 on a real PostgreSQL: who may call what, allowances (also under simultaneous
// requests), the daily set, spaced repetition, answer keys, goals, plan, AI allowance, the
// question index, and that exams and the older practice work as before.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';
import { gradeQuestion } from '../../lib/scoring.js';
import { DEFAULT_SETTINGS } from '../../lib/learning/topics.js';
import { REVIEW_STAGE_DAYS } from '../../shared/learning.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const { grading } = JSON.parse(fs.readFileSync(new URL('../fixtures/grading-parity.json', import.meta.url), 'utf8'));
const pad = (n) => String(n).padStart(12, '0');
const uid = (n) => `11111111-1111-4111-8111-${pad(n)}`;
const tid = (n) => `a0000000-0000-4000-8000-${pad(n)}`;
const qid = (t, n) => `b0000000-0000-4000-8000-${pad(t * 1000 + n)}`;
const SR = { role: 'service_role' };
const as = (u) => ({ role: 'authenticated', uid: u });
const lit = (v) => (v === null || v === undefined ? 'NULL' : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`);
const ids = (list) => `ARRAY[${list.map((x) => `'${x}'`).join(',')}]::uuid[]`;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

let db;
const one = (sql, opts) => db.psql(sql, opts)[0];
const json = (sql, opts) => JSON.parse(one(sql, opts));
const err = (r) => (r.ok ? '' : r.err.split('\n').find((l) => l.startsWith('ERROR')) || r.err);

// A new student each time, so that tests do not share an allowance.
let lastUser = 1000;
function student({ pro = null, role = null, tier = 'pro' } = {}) {
  const u = uid(lastUser += 1);
  db.psql(`INSERT INTO auth.users (id, email) VALUES ('${u}', 'u${lastUser}@example.com');
    ${pro ? `UPDATE public.profiles SET subscription_tier = '${tier}', subscription_until = now() + interval '${pro}' WHERE id = '${u}';` : ''}
    ${role ? `UPDATE public.profiles SET role = '${role}' WHERE id = '${u}';` : ''}`);
  return u;
}
// day: what "today" is for this call (learning_today() reads it, see before()).
const on = (day, sql) => (day ? `SET test.day = '${day}'; ${sql}` : sql);
const startSql = (u, kind, list, cfg = {}) => `SELECT learning_start_session('${u}', '${kind}', ${ids(list)}, ${lit(cfg)}::jsonb)`;
const start = (u, kind, list, { cfg, day } = {}) => json(on(day, startSql(u, kind, list, cfg)), SR).sessionId;
const answerSql = (u, s, q, a, ms = 'NULL') => `SELECT learning_submit_answer('${u}', '${s}', '${q}', ${lit(a)}, ${ms})`;
const tryAnswer = (u, s, q, a, { day, ms } = {}) => db.tryPsql(on(day, answerSql(u, s, q, a, ms)), SR);
function answer(u, s, q, a, opts) { const r = tryAnswer(u, s, q, a, opts); assert.equal(r.ok, true, r.err); return JSON.parse(r.out[0]); }
const session = (u, s) => json(`SELECT learning_session('${u}', '${s}')`, SR);
const usage = (u, day) => { const x = json(on(day, `SELECT learning_usage_json('${u}')`), SR); return [x.practice.used, x.review.used]; };
const item = (u, q) => one(`SELECT status || '|' || stage || '|' || coalesce(due_on::text, '-') || '|' || wrong_count || '|' || review_count FROM review_items WHERE user_id = '${u}' AND question_id = '${q}'`);
const attempts = (u) => Number(one(`SELECT count(*) FROM attempts WHERE user_id = '${u}'`));
const makeDue = (u, list, day = 'learning_today()') => db.psql(`INSERT INTO review_items (user_id, question_id, due_on, first_wrong_on, last_wrong_on) SELECT '${u}', q, ${day}, ${day} - 1, ${day} - 1 FROM unnest(${ids(list)}) q`);
const definition = (f) => db.psql(`SELECT pg_get_functiondef('${f}'::regprocedure)`).join('\n');
const RIGHT = '2'; const WRONG = '0';

// Tests: 1 free, 2 premium, 3 hidden, 4 scheduled and open, 5 not open yet, 6 scheduled and over,
// 7 DTM, 8 free (for exams), 9 for the grading fixture, 10 for index changes.
const OPEN = 1; const PREMIUM = 2; const HIDDEN = 3; const LIVE = 4; const FUTURE = 5; const PAST = 6; const DTM = 7; const EXAM = 8;
const addTest = (t, { n = 10, system = 'milliy_sertifikat', subject = 'Matematika', cols = '', vals = '' } = {}) => `
  INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count${cols}) VALUES ('${tid(t)}', 'Test ${t}', '${subject}', '${system}', false, 60, ${n}${vals});
  INSERT INTO questions (id, test_id, order_num, text, status, options, correct_option_index, topic, difficulty, explanation_uz)
    SELECT ('b0000000-0000-4000-8000-' || lpad((${t} * 1000 + g)::text, 12, '0'))::uuid, '${tid(t)}', g, 'q' || g, 'published', '["1","2","3","4"]', 2,
           (ARRAY['Algebra', 'Geometriya', 'Umumiy'])[1 + g % 3], (ARRAY['easy', 'medium', 'hard'])[1 + g % 3], 'KEY-EXPLAINED' FROM generate_series(1, ${n}) g;`;

const ACL = `SELECT p.oid::regprocedure::text || '|' || has_function_privilege('anon', p.oid, 'EXECUTE') || '|' || has_function_privilege('authenticated', p.oid, 'EXECUTE') || '|' || has_function_privilege('service_role', p.oid, 'EXECUTE')
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace ORDER BY 1`;
const ACCESS = `SELECT 'rel|' || c.relname || '|' || coalesce(c.relacl::text, '') || '|' || c.relrowsecurity || c.relforcerowsecurity FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'S')
  UNION ALL SELECT 'pol|' || tablename || '|' || policyname || '|' || cmd || '|' || replace(coalesce(qual, ''), E'\\n', ' ') || '|' || coalesce(with_check, '') FROM pg_policies WHERE schemaname = 'public' ORDER BY 1`;
const acl = {}; const OLD = uid(1);

describe('learning platform (migration 014)', { skip }, () => {
  before(() => {
    db = startPostgres();
    // Hosted Supabase gives anon and authenticated everything on new objects.
    db.psql(['TABLES', 'FUNCTIONS', 'SEQUENCES'].map((x) => `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ${x} TO PUBLIC;`).join('\n')
      + 'DO $$ BEGIN CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; END $$;'
      + ['TABLES', 'FUNCTIONS', 'SEQUENCES'].map((x) => `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ${x} TO anon, authenticated, service_role;`).join('\n'));
    applyMigrations(db, (f) => f < '014');
    db.psql(addTest(OPEN, { n: 90 }) + addTest(PREMIUM, { cols: ', is_premium', vals: ', true' }) + addTest(HIDDEN)
      + addTest(LIVE, { cols: ', available_from, available_until', vals: ", now() - interval '1 hour', now() + interval '1 day'" })
      + addTest(FUTURE, { cols: ', available_from', vals: ", now() + interval '1 day'" })
      + addTest(PAST, { cols: ', available_from, available_until', vals: ", now() - interval '2 days', now() - interval '1 day'" })
      + addTest(DTM, { n: 90, system: 'dtm', subject: 'Matematika|Fizika' }) + addTest(EXAM, { n: 4 })
      + `UPDATE mock_tests SET is_hidden = true WHERE id = '${tid(HIDDEN)}';
         INSERT INTO questions (id, test_id, order_num, text, status, question_type) VALUES ('${qid(HIDDEN, 99)}', '${tid(HIDDEN)}', 99, 'essay', 'published', 'essay');`);
    // Answers from before the migration (days ago).
    const past = (q, days, given, ok) => `('${OLD}', '${tid(OPEN)}', '${q}', ${lit(given)}, ${ok}, now() - interval '${days} days')`;
    db.psql(`INSERT INTO auth.users (id, email) VALUES ('${OLD}', 'old@example.com');
      INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct, created_at) VALUES ${[
    past(qid(OPEN, 1), 100, '0', false), past(qid(OPEN, 1), 99, '2', true), past(qid(OPEN, 1), 98, '2', true), past(qid(OPEN, 1), 50, '0', false),
    past(qid(OPEN, 2), 60, '0', false), past(qid(OPEN, 2), 59, '2', true), past(qid(OPEN, 2), 56, '2', true), past(qid(OPEN, 2), 49, '2', true), past(qid(OPEN, 2), 28, '2', true),
    past(qid(OPEN, 3), 40, '2', true), past(qid(OPEN, 4), 40, null, false), past(qid(OPEN, 5), 40, '  ', false), past(qid(HIDDEN, 99), 40, 'text', false),
  ].join(',')};`);
    acl.before = db.psql(ACL); acl.accessBefore = db.psql(ACCESS);
    applyMigrationFiles(db, (f) => f >= '014' && f < '016');
    acl.after = db.psql(ACL); acl.accessAfter = db.psql(ACCESS);
    acl.today = one("SELECT prosrc FROM pg_proc WHERE proname = 'learning_today'");
    // From here on a test can say what day it is.
    db.psql(`CREATE OR REPLACE FUNCTION public.learning_today() RETURNS date LANGUAGE sql STABLE SET search_path = public AS $$
      SELECT coalesce(nullif(current_setting('test.day', true), '')::date, (now() AT TIME ZONE 'Asia/Tashkent')::date) $$;`);
  });
  after(() => db?.stop());

  describe('permissions', () => {
    const added = () => { const old = new Set(acl.before.map((l) => l.split('|')[0])); return acl.after.filter((l) => !old.has(l.split('|')[0])).map((l) => l.split('|')); };

    test('no new function can be called by a browser; the API gets only what it calls', () => {
      assert.ok(added().length >= 28);
      assert.deepEqual(added().filter(([, anon, auth]) => anon !== 'false' || auth !== 'false'), []);
      const api = added().filter((x) => x[3] === 'true').map((x) => x[0].split('(')[0]).sort();
      for (const internal of ['learning_charge', 'learning_apply_review', 'learning_index_questions', 'learning_mark_tests', 'learning_close_session', 'attempts_to_reviews']) assert.equal(api.includes(internal), false, internal);
      assert.match(db.tryPsql(startSql(OLD, 'topic', [qid(OPEN, 1)]), as(OLD)).err, /permission denied/);
    });
    test('existing functions, tables and policies keep their access', () => {
      const names = new Set(acl.before.map((l) => l.split('|')[0]));
      assert.deepEqual(acl.after.filter((l) => names.has(l.split('|')[0])), acl.before);
      const key = (l) => l.split('|').slice(0, l.startsWith('pol') ? 3 : 2).join('|');
      const kept = new Set(acl.accessBefore.map(key));
      const dropped = (l) => l.startsWith('pol|questions|Users view bookmarked questions'); // by 015, tests/db/question_key_access.test.js
      assert.equal(acl.accessBefore.filter(dropped).length, 1);
      assert.deepEqual(acl.accessAfter.filter((l) => kept.has(key(l))), acl.accessBefore.filter((l) => !dropped(l)));
    });
    test('new tables: RLS forced, closed to browsers, read-only for the API', () => {
      const old = new Set(acl.accessBefore.map((l) => l.split('|').slice(0, 2).join('|')));
      const names = acl.accessAfter.filter((l) => l.startsWith('rel|') && !old.has(l.split('|').slice(0, 2).join('|'))).map((l) => l.split('|')[1]);
      assert.equal(names.length, 13, names.join()); // 12 tables and the sequence of review_log
      for (const n of names) {
        const seq = n.endsWith('_seq');
        for (const role of ['anon', 'authenticated']) {
          const has = one(`SELECT ${(seq ? ['USAGE', 'SELECT', 'UPDATE'] : ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']).map((p) => `has_${seq ? 'sequence' : 'table'}_privilege('${role}', 'public.${n}', '${p}')`).join(' OR ')}`);
          assert.equal(has, 'f', `${role} on ${n}`);
        }
        if (seq) continue;
        assert.equal(one(`SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = 'public.${n}'::regclass`), 't', n);
        assert.equal(one(`SELECT has_table_privilege('service_role', 'public.${n}', 'SELECT')::text || has_table_privilege('service_role', 'public.${n}', 'INSERT') || has_table_privilege('service_role', 'public.${n}', 'DELETE') || has_table_privilege('service_role', 'public.${n}', 'UPDATE')`),
          `truefalsefalse${n === 'study_plan_tasks'}`, n);
      }
    });
    test('every new function has a search_path and the right owner', () => {
      const list = added().map((x) => `'${x[0]}'`).join(',');
      assert.deepEqual(db.psql(`SELECT oid::regprocedure FROM pg_proc WHERE oid::regprocedure::text IN (${list}) AND (NOT coalesce(proconfig::text, '') LIKE '%search_path=public%' OR proowner <> 'postgres'::regrole)`), []);
    });
    test('today is the calendar day in Tashkent: it changes at 19:00 UTC', () => {
      const at = (t) => one(acl.today.replace('now()', `'${t}'::timestamptz`));
      assert.deepEqual([at('2027-03-01T18:59:59Z'), at('2027-03-01T19:00:00Z')], ['2027-03-01', '2027-03-02']);
      const u = student();
      assert.equal(Date.parse(json(on('2027-03-01', `SELECT learning_usage_json('${u}')`), SR).resetAt), Date.parse('2027-03-01T19:00:00Z'));
    });
  });

  describe('practice allowance', () => {
    test('charged on the first submission only; a repeat returns the first verdict', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1), qid(OPEN, 2), qid(OPEN, 3)]);
      const first = answer(u, s, qid(OPEN, 1), WRONG, { ms: 4000 });
      assert.deepEqual([first.isCorrect, first.repeated, first.correctOptionIndex, first.usage.practice.used, first.usage.practice.remaining], [false, false, 2, 1, 19]);
      const again = answer(u, s, qid(OPEN, 1), RIGHT);
      assert.deepEqual([again.isCorrect, again.repeated, again.usage.practice.used], [false, true, 1]);
      session(u, s);
      assert.equal(one(`SELECT learning_finish_session('${u}', '${s}')`, SR), 'completed');
      assert.equal(one(`SELECT learning_finish_session('${u}', '${s}')`, SR), 'completed');
      assert.deepEqual([usage(u), attempts(u)], [[1, 0], 1]);
      assert.equal(one(`SELECT score || '|' || max_score || '|' || answered_count || '|' || time_spent_seconds FROM test_sessions WHERE id = '${s}'`), '0|3|1|4');
    });
    test('the same answer sent several times at once is one answer', async () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1), qid(OPEN, 2)]);
      const all = await Promise.all(range(1, 6).map(() => db.psqlAsync(answerSql(u, s, qid(OPEN, 1), RIGHT), SR)));
      assert.deepEqual(all.filter((r) => !r.ok), []);
      assert.equal(all.filter((r) => !JSON.parse(r.out[0]).repeated).length, 1);
      assert.deepEqual([usage(u), attempts(u)], [[1, 0], 1]);
    });
    test('answers from two sessions at the same time never pass 20; a refused one leaves nothing', async () => {
      const u = student(); const a = range(1, 14).map((n) => qid(OPEN, n)); const b = range(21, 34).map((n) => qid(OPEN, n));
      const [s1, s2] = [start(u, 'topic', a), start(u, 'topic', b)];
      const all = await Promise.all([...a.map((q) => [s1, q]), ...b.map((q) => [s2, q])].map(([s, q]) => db.psqlAsync(answerSql(u, s, q, WRONG), SR)));
      assert.equal(all.filter((r) => r.ok).length, 20);
      for (const r of all.filter((x) => !x.ok)) assert.match(r.err, /practice_limit/);
      assert.deepEqual([usage(u), attempts(u)], [[20, 0], 20]);
      assert.equal(one(`SELECT count(*) || '|' || count(*) FILTER (WHERE is_answered) FROM session_questions WHERE session_id IN ('${s1}', '${s2}')`), '28|20');
      assert.equal(one(`SELECT count(*) FROM review_items WHERE user_id = '${u}'`), '20');
      const open = session(u, s1).questions.find((q) => !q.answered) || session(u, s2).questions.find((q) => !q.answered);
      assert.equal(open.result, null);
    });
    test('premium, admin and the older plus tier have no allowance; it returns when premium ends', () => {
      const list = range(1, 22).map((n) => qid(OPEN, n));
      for (const who of [{ pro: '1 day' }, { role: 'admin' }, { pro: '1 day', tier: 'plus' }]) {
        const u = student(who); const s = start(u, 'topic', list);
        db.psql(list.map((q) => answerSql(u, s, q, WRONG)).join(';\n'), SR);
        assert.deepEqual([attempts(u), usage(u)], [22, [0, 0]]);
        assert.equal(json(`SELECT learning_usage_json('${u}')`, SR).practice.limit, null);
        if (!who.pro) continue;
        db.psql(`UPDATE profiles SET subscription_until = now() - interval '1 second' WHERE id = '${u}'`);
        const s2 = start(u, 'topic', range(41, 62).map((n) => qid(OPEN, n)));
        const r = range(41, 61).map((n) => tryAnswer(u, s2, qid(OPEN, n), WRONG).ok);
        assert.deepEqual([r.filter(Boolean).length, r[20]], [20, false]);
        assert.deepEqual([attempts(u), one(`SELECT count(*) FROM review_items WHERE user_id = '${u}'`)], [42, '42'], 'history stays');
      }
    });
    test('a suspended student cannot start or answer', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1)]);
      db.psql(`UPDATE profiles SET is_suspended = true WHERE id = '${u}'`);
      assert.match(err(tryAnswer(u, s, qid(OPEN, 1), RIGHT)), /Account suspended/);
      assert.match(err(db.tryPsql(startSql(u, 'topic', [qid(OPEN, 1)]), SR)), /Account suspended/);
    });
    test('the allowance is of the day of the answer', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1), qid(OPEN, 2)], { day: '2027-05-01' });
      answer(u, s, qid(OPEN, 1), RIGHT, { day: '2027-05-01' }); answer(u, s, qid(OPEN, 2), RIGHT, { day: '2027-05-02' });
      assert.deepEqual([usage(u, '2027-05-01'), usage(u, '2027-05-02'), usage(u, '2027-05-03')], [[1, 0], [1, 0], [0, 0]]);
    });
  });

  describe('daily set', () => {
    const list = range(1, 10).map((n) => qid(OPEN, n));
    test('one a day, also when it is opened on several devices at once', async () => {
      const u = student();
      const all = await Promise.all(range(1, 8).map((i) => db.psqlAsync(startSql(u, 'daily', range(i, i + 9).map((n) => qid(OPEN, n))), SR)));
      assert.deepEqual(all.filter((r) => !r.ok), []);
      const got = all.map((r) => JSON.parse(r.out[0]));
      assert.equal(new Set(got.map((x) => x.sessionId)).size, 1);
      assert.equal(got.filter((x) => x.created).length, 1);
      assert.equal(one(`SELECT count(*) FROM test_sessions WHERE user_id = '${u}'`), '1');
      const again = json(startSql(u, 'daily', [qid(OPEN, 80)]), SR);
      assert.deepEqual([again.sessionId, again.created, again.count], [got[0].sessionId, false, 10], 'the same all day');
    });
    test('free of the practice allowance, even with none left', () => {
      const u = student();
      db.psql(`INSERT INTO learning_usage VALUES ('${u}', learning_today(), 'practice', 20), ('${u}', learning_today(), 'review', 10)`);
      makeDue(u, list.slice(0, 1));
      const s = start(u, 'daily', list);
      let last; for (const q of list) last = answer(u, s, q, RIGHT);
      assert.deepEqual([last.status, last.progress, usage(u)], ['completed', { answered: 10, total: 10, correct: 10 }, [20, 11]]);
      assert.equal(json(`SELECT learning_usage_json('${u}')`, SR).review.remaining, 0);
      assert.equal(item(u, list[0]).split('|')[1], '1', 'its scheduled review counts as done');
    });
    test('its scheduled reviews use the review allowance, its other questions do not', () => {
      const u = student(); makeDue(u, list.slice(0, 2));
      const s = start(u, 'daily', list);
      answer(u, s, list[0], RIGHT); answer(u, s, list[1], WRONG); answer(u, s, list[2], RIGHT); answer(u, s, list[2], RIGHT);
      assert.deepEqual(usage(u), [0, 2]);
    });
    test('over midnight: the set can be finished the next day, on that day\'s account; not later', () => {
      const u = student(); const [d1, d2, d3] = ['2027-06-01', '2027-06-02', '2027-06-03'];
      db.psql(`INSERT INTO study_plan_tasks (user_id, day, kind, minutes) VALUES ('${u}', '${d1}', 'daily', 10), ('${u}', '${d2}', 'daily', 10)`);
      makeDue(u, [list[1]], `'${d2}'::date`);
      const s = start(u, 'daily', list, { day: d1 });
      answer(u, s, list[0], WRONG, { day: d1 });
      const next = start(u, 'daily', list, { day: d2 });
      assert.notEqual(next, s, 'a new day has its own set');
      answer(u, s, list[1], RIGHT, { day: d2 }); // due since midnight
      answer(u, s, list[2], WRONG, { day: d2 });
      assert.deepEqual([usage(u, d1), usage(u, d2)], [[0, 0], [0, 1]]);
      assert.deepEqual([item(u, list[0]).split('|')[2], item(u, list[2]).split('|')[2]], ['2027-06-02', '2027-06-03']);
      assert.match(err(tryAnswer(u, s, list[3], RIGHT, { day: d3 })), /Session closed/);
      assert.equal(session(u, s).day, d1);
      assert.equal(one(on(d2, `SELECT learning_finish_session('${u}', '${s}')`), SR), 'completed');
      assert.deepEqual(db.psql(`SELECT status FROM study_plan_tasks WHERE user_id = '${u}' ORDER BY day`), ['completed', 'pending'], 'the task of the day of the set');
    });
  });

  describe('spaced repetition', () => {
    const q = qid(OPEN, 1);
    const review = (u, day, a, kind = 'review') => answer(u, start(u, kind, [q], { day }), q, a, { day }).review;

    test('1, 3, 7 and 21 days, then mastered; a later mistake brings it back', () => {
      const u = student({ pro: '1 day' });
      assert.deepEqual(review(u, '2027-01-01', WRONG, 'topic'), { result: 'added', stage: 0, status: 'active', dueOn: '2027-01-02', wrongCount: 1 });
      assert.equal(review(u, '2027-01-01', RIGHT, 'retry').result, 'unchanged', 'not due before tomorrow');
      const step = (day) => { const r = review(u, day, RIGHT); return [r.result, r.stage, r.dueOn]; };
      assert.deepEqual(step('2027-01-02'), ['advanced', 1, '2027-01-05']);
      assert.deepEqual(step('2027-01-02'), ['unchanged', 1, '2027-01-05'], 'never two stages in a day');
      assert.deepEqual(step('2027-01-04'), ['unchanged', 1, '2027-01-05']);
      assert.deepEqual(step('2027-01-06'), ['advanced', 2, '2027-01-13'], 'counted from the day it was done');
      assert.deepEqual(step('2027-01-13'), ['advanced', 3, '2027-02-03']);
      assert.deepEqual(step('2027-02-03'), ['mastered', 3, null]);
      assert.deepEqual(step('2027-02-04'), ['unchanged', 3, null]);
      assert.deepEqual(review(u, '2027-03-01', WRONG), { result: 'reset', stage: 0, status: 'active', dueOn: '2027-03-02', wrongCount: 2 });
      assert.deepEqual(db.psql(`SELECT result FROM review_log WHERE user_id = '${u}' ORDER BY id`), ['added', 'advanced', 'advanced', 'advanced', 'mastered', 'reset']);
      assert.equal(one(`SELECT count(*) FROM review_items WHERE user_id = '${u}'`), '1');
    });
    test('a wrong answer at any stage starts it again and is counted', () => {
      const u = student({ pro: '1 day' });
      review(u, '2027-01-01', WRONG, 'topic'); review(u, '2027-01-02', RIGHT);
      assert.deepEqual([review(u, '2027-01-03', WRONG, 'retry').dueOn, item(u, q)], ['2027-01-04', 'active|0|2027-01-04|2|1'], 'early: a mistake, not a review');
      review(u, '2027-01-04', WRONG);
      assert.equal(item(u, q), 'active|0|2027-01-05|3|2');
      const r = json(on('2027-01-05', `SELECT learning_reviews('${u}', '{"status":"due"}')`), SR);
      assert.deepEqual([r.counts.due, r.counts.repeated, r.counts.total, r.items[0].wrongCount, r.items[0].history.map((h) => h.result)], [1, 1, 1, 3, ['added', 'advanced', 'reset', 'reset']]);
    });
    test('ten reviews a day; the eleventh is refused and stays due', () => {
      const u = student(); const list = range(1, 12).map((n) => qid(OPEN, n)); makeDue(u, list);
      const s = start(u, 'review', list);
      const ok = list.map((x, i) => tryAnswer(u, s, x, i % 2 ? RIGHT : WRONG)).map((r) => (r.ok ? 'ok' : /review_limit/.test(r.err) ? 'limit' : r.err));
      assert.deepEqual(ok, [...Array(10).fill('ok'), 'limit', 'limit']);
      assert.deepEqual([usage(u), attempts(u), item(u, list[10]).split('|')[1]], [[0, 10], 10, '0']);
      // Retrying it is free and graded, but the schedule does not move.
      const r = answer(u, start(u, 'retry', [list[10]]), list[10], RIGHT);
      assert.deepEqual([r.isCorrect, r.review.result, usage(u)], [true, 'unchanged', [0, 10]]);
      assert.equal(answer(u, start(u, 'retry', [list[11]]), list[11], WRONG).review.result, 'reset', 'a mistake is always recorded');
    });
    test('the same due question in two sessions at once is one review', async () => {
      const u = student(); makeDue(u, [q]);
      const [a, b] = [start(u, 'review', [q]), start(u, 'review', [q])];
      const slow = db.psqlAsync(`BEGIN; ${answerSql(u, a, q, RIGHT)}; SELECT pg_sleep(0.6); COMMIT;`, SR);
      await new Promise((r) => { setTimeout(r, 250); });
      const [x, y] = await Promise.all([slow, db.psqlAsync(answerSql(u, b, q, RIGHT), SR)]);
      assert.deepEqual([x.ok, y.ok], [true, true], x.err + y.err);
      assert.deepEqual([item(u, q).split('|')[1], usage(u)], ['1', [0, 1]]);
    });
    test('retry sets do not move questions that are not due, and cost nothing for known questions', () => {
      const u = student(); db.psql(`INSERT INTO review_items (user_id, question_id, stage, due_on, first_wrong_on, last_wrong_on) VALUES ('${u}', '${q}', 1, learning_today() + 2, learning_today() - 1, learning_today() - 1);
        INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct) VALUES ('${u}', '${tid(OPEN)}', '${q}', '2', true), ('${u}', '${tid(OPEN)}', '${qid(OPEN, 2)}', '2', true)`);
      const before = item(u, q);
      assert.match(db.tryPsql(startSql(u, 'retry', [qid(OPEN, 3)]), SR).err, /No accessible questions/, 'never given to this student');
      // Left blank in an exam: may be retried, but it has not been answered.
      db.psql(`INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct) VALUES ('${u}', '${tid(OPEN)}', '${qid(OPEN, 3)}', NULL, false)`);
      const s = start(u, 'retry', [q, qid(OPEN, 2), qid(OPEN, 3)]);
      answer(u, s, q, RIGHT); answer(u, s, qid(OPEN, 2), RIGHT);
      assert.deepEqual([item(u, q), usage(u)], [before, [0, 0]]);
      answer(u, s, qid(OPEN, 3), RIGHT);
      assert.deepEqual(usage(u), [1, 0], 'a question never answered before is practice');
    });
    test('answers from before the migration: replayed in order, and only once', () => {
      const day = (n) => one(`SELECT ((now() - interval '${n} days') AT TIME ZONE 'Asia/Tashkent')::date`);
      const rows = () => db.psql(`SELECT right(question_id::text, 4) || '|' || status || '|' || stage || '|' || coalesce(due_on::text, mastered_on::text) || '|' || wrong_count FROM review_items WHERE user_id = '${OLD}' ORDER BY question_id`);
      const expected = [`1001|active|0|${day(49)}|2`, `1002|mastered|3|${day(28)}|1`];
      assert.deepEqual(rows(), expected);
      const log = one(`SELECT count(*) FROM review_log WHERE user_id = '${OLD}'`);
      const today = definition('learning_today()');
      applyMigrationFiles(db, (f) => f >= '014' && f < '016'); // a second run changes nothing
      db.psql(today);
      assert.deepEqual([rows(), one(`SELECT count(*) FROM review_log WHERE user_id = '${OLD}'`)], [expected, log]);
      // Answers given while the migration was rolled back (no trigger): the wrong one resets the
      // mastered question, the right one of a scheduled question changes nothing.
      db.psql(`ALTER TABLE attempts DISABLE TRIGGER trg_attempts_to_reviews;
        INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct) VALUES ('${OLD}', '${tid(OPEN)}', '${qid(OPEN, 1)}', '2', true), ('${OLD}', '${tid(OPEN)}', '${qid(OPEN, 2)}', '0', false);
        ALTER TABLE attempts ENABLE TRIGGER trg_attempts_to_reviews;`);
      applyMigrationFiles(db, (f) => f >= '014' && f < '016'); db.psql(today);
      assert.deepEqual(rows(), [expected[0], `1002|active|0|${day(-1)}|2`]);
      assert.deepEqual([db.psql(ACL).length, db.psql(ACCESS)], [acl.after.length, acl.accessAfter]);
    });
  });

  describe('exams and the older practice', () => {
    const list = range(1, 4).map((n) => qid(EXAM, n));
    const finalize = (s, u, given) => `SELECT finalize_exam_session('${s}', '${u}', 1, 4, 1, 3, 4, ${lit(list.map((q, i) => ({ question_id: q, user_answer: given[i], is_correct: given[i] === RIGHT, points_earned: 0 })))}::jsonb, 'manual', 60)`;

    test('an exam works as before; its mistakes join the schedule, unanswered questions do not', () => {
      const u = student(); makeDue(u, [list[0]]);
      const s = one(`SELECT create_exam_session('${tid(EXAM)}')`, as(u));
      assert.match(err(db.tryPsql(startSql(u, 'topic', list), SR)), /No accessible questions/, 'sealed while the exam runs');
      const saved = json(`SELECT save_exam_answers('${s}', '${u}', '[{"question_id":"${list[0]}","answer":2,"client_seq":1}]', 10)`, SR);
      assert.equal(saved.saved, 1);
      assert.equal(json(finalize(s, u, [RIGHT, WRONG, null, WRONG]), SR).attempts, 4);
      assert.deepEqual(list.map((q) => item(u, q)?.split('|').slice(0, 2).join()), ['active,1', 'active,0', undefined, 'active,0']);
      assert.deepEqual([usage(u), one(`SELECT learning_kind IS NULL AND status = 'completed' FROM test_sessions WHERE id = '${s}'`)], [[0, 0], 't']);
    });
    test('a failing schedule never costs an exam result', () => {
      const u = student(); const s = one(`SELECT create_exam_session('${tid(EXAM)}')`, as(u));
      const good = definition('learning_apply_review(uuid,uuid,uuid,boolean,date,boolean)');
      db.psql(good.replace(/AS \$function\$[\s\S]*/, "AS $function$ BEGIN RAISE EXCEPTION 'broken'; END $function$"));
      try { assert.equal(json(finalize(s, u, [RIGHT, WRONG, WRONG, null]), SR).attempts, 4); }
      finally { db.psql(good); }
      assert.deepEqual([one(`SELECT status FROM test_sessions WHERE id = '${s}'`), attempts(u), item(u, list[1])], ['completed', 4, undefined]);
    });
    test('the older practice function does not take a learning session (the exam routes: tests/api/learning.test.js)', () => {
      const u = student(); const s = start(u, 'topic', list);
      assert.match(err(db.tryPsql(`SELECT check_practice_answer('${s}', '${list[0]}', '2')`, as(u))), /Invalid or expired or unauthorized session/);
      assert.equal(attempts(u), 0);
    });
    test('check_practice_answer: three tries, a new question is practice, retries stay free', () => {
      const u = student(); const practice = () => one(`SELECT create_practice_session(${ids([qid(OPEN, 1), qid(OPEN, 2)])})`, as(u));
      const check = (s, q, a) => db.tryPsql(`SELECT check_practice_answer('${s}', '${q}', '${a}')`, as(u));
      const s = practice();
      assert.deepEqual(JSON.parse(check(s, qid(OPEN, 1), WRONG).out[0]), { isCorrect: false, correctOptionIndex: 2, correctAnswer: null, explanation_uz: 'KEY-EXPLAINED', explanation_ru: null, attemptsLeft: 2 });
      assert.equal(JSON.parse(check(s, qid(OPEN, 1), RIGHT).out[0]).isCorrect, true);
      assert.match(err(check(s, qid(OPEN, 1), RIGHT)), /already answered/);
      assert.deepEqual([usage(u), item(u, qid(OPEN, 1)).split('|').slice(0, 2)], [[1, 0], ['active', '0']]);
      db.psql(`UPDATE learning_usage SET used = 20 WHERE user_id = '${u}'`);
      const s2 = practice();
      assert.equal(check(s2, qid(OPEN, 1), RIGHT).ok, true, 'answered before: free');
      assert.match(err(check(s2, qid(OPEN, 2), RIGHT)), /practice_limit/);
      assert.deepEqual([attempts(u), one(`SELECT attempt_count FROM session_questions WHERE session_id = '${s2}' AND question_id = '${qid(OPEN, 2)}'`)], [3, '0']);
    });
    test('the older practice cannot be used to pass the review allowance', () => {
      const u = student();
      db.psql(`INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct) SELECT '${u}', '${tid(OPEN)}', x, '2', true FROM unnest(${ids(range(1, 3).map((n) => qid(OPEN, n)))}) x;
        INSERT INTO learning_usage VALUES ('${u}', learning_today(), 'review', 9)`);
      makeDue(u, [qid(OPEN, 1), qid(OPEN, 2), qid(OPEN, 3)]);
      const s = one(`SELECT create_practice_session(${ids(range(1, 3).map((n) => qid(OPEN, n)))})`, as(u));
      for (const n of [1, 2]) assert.equal(json(`SELECT check_practice_answer('${s}', '${qid(OPEN, n)}', '2')`, as(u)).isCorrect, true);
      assert.deepEqual([item(u, qid(OPEN, 1)).split('|')[1], item(u, qid(OPEN, 2)).split('|')[1], usage(u)], ['1', '0', [0, 10]]);
      json(`SELECT check_practice_answer('${s}', '${qid(OPEN, 3)}', '0')`, as(u));
      assert.equal(item(u, qid(OPEN, 3)).split('|')[3], '2', 'a mistake is still recorded');
    });
  });

  describe('access and answer keys', () => {
    test('nobody else\'s session', () => {
      const [u, other] = [student(), student()]; const s = start(u, 'topic', [qid(OPEN, 1)]);
      assert.equal(one(`SELECT learning_session('${other}', '${s}') IS NULL`, SR), 't');
      assert.match(err(tryAnswer(other, s, qid(OPEN, 1), RIGHT)), /Invalid session/);
      assert.match(err(db.tryPsql(`SELECT learning_finish_session('${other}', '${s}')`, SR)), /Invalid session/);
      assert.deepEqual([attempts(other), attempts(u)], [0, 0]);
    });
    test('the key comes with the answer, and only for that question, also after the end', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1), qid(OPEN, 2)]);
      assert.doesNotMatch(JSON.stringify(session(u, s)), /correct(Option|Answer)|KEY-EXPLAINED|explanation/i);
      answer(u, s, qid(OPEN, 1), WRONG);
      const check = () => {
        const [a, b] = session(u, s).questions;
        assert.deepEqual([a.result.correctOptionIndex, a.result.explanationUz, a.result.userAnswer, a.result.isCorrect], [2, 'KEY-EXPLAINED', '0', false]);
        assert.deepEqual([b.answered, b.result], [false, null]);
        assert.doesNotMatch(JSON.stringify(b), /KEY-EXPLAINED|correct/i);
      };
      check(); db.psql(`SELECT learning_finish_session('${u}', '${s}')`, SR); check();
      assert.match(err(tryAnswer(u, s, qid(OPEN, 2), RIGHT)), /Session closed/);
      assert.match(err(tryAnswer(u, s, qid(OPEN, 3), RIGHT)), /Question not found in this session/);
      assert.deepEqual([attempts(u), usage(u)], [1, [1, 0]]);
    });
    test('an empty or oversized answer is refused and costs nothing', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1)]);
      for (const a of ['', '   ', null, 'x'.repeat(2001)]) assert.match(err(tryAnswer(u, s, qid(OPEN, 1), a)), /Answer is required/);
      assert.deepEqual([attempts(u), usage(u)], [0, [0, 0]]);
    });
    test('premium and hidden tests: only with premium, or when given before', () => {
      const [free, pro] = [student(), student({ pro: '1 day' })];
      const all = [qid(OPEN, 1), qid(PREMIUM, 1), qid(HIDDEN, 1)];
      const got = (u) => session(u, start(u, 'topic', all)).questions.map((x) => x.id);
      assert.deepEqual([got(free), got(pro)], [[all[0]], all.slice(0, 2)]);
      db.psql(`INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct) VALUES ('${free}', '${tid(PREMIUM)}', '${all[1]}', '0', false)`);
      assert.deepEqual(got(free), all.slice(0, 2), 'their own mistake stays available');
      const pool = (u, f = {}) => json(`SELECT learning_pool('${u}', ${lit({ perTopic: 200, limit: 2000, ...f })}::jsonb)`, SR).map((x) => x.id);
      const tests = (list) => [...new Set(list.map((x) => Math.floor(Number(x.slice(-12)) / 1000)))].sort();
      assert.deepEqual(tests(pool(student())), [OPEN, PAST, DTM, EXAM]);
      assert.deepEqual(tests(pool(pro)), [OPEN, PREMIUM, PAST, DTM, EXAM]);
    });
    test('questions of an exam that is open to others, or that the student is sitting', () => {
      const u = student({ pro: '1 day' });
      for (const t of [LIVE, FUTURE]) assert.match(err(db.tryPsql(startSql(u, 'topic', [qid(t, 1)]), SR)), /No accessible questions/);
      const s = start(u, 'topic', [qid(EXAM, 1), qid(EXAM, 2), qid(OPEN, 1)]);
      answer(u, s, qid(EXAM, 1), WRONG);
      const exam = one(`SELECT create_exam_session('${tid(EXAM)}')`, as(u));
      assert.match(err(tryAnswer(u, s, qid(EXAM, 2), RIGHT)), /locked until its exam is over/);
      assert.match(err(tryAnswer(u, s, qid(EXAM, 1), RIGHT)), /locked until its exam is over/, 'nor a repeat');
      const [a] = session(u, s).questions;
      assert.equal(a.result.locked, true);
      assert.doesNotMatch(JSON.stringify(a), /KEY-EXPLAINED|correctOption/);
      const r = json(`SELECT learning_reviews('${u}', '{}')`, SR).items[0];
      assert.deepEqual([r.locked, r.available, r.text], [true, false, null]);
      assert.equal(answer(u, s, qid(OPEN, 1), RIGHT).isCorrect, true, 'the rest can be answered');
      db.psql(`UPDATE test_sessions SET status = 'abandoned' WHERE id = '${exam}'`);
      assert.equal(session(u, s).questions[0].result.correctOptionIndex, 2);
    });
    test('ending a set does not open its questions to direct reading', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1), qid(OPEN, 2)]);
      db.psql(`INSERT INTO bookmarks (user_id, question_id) VALUES ('${u}', '${qid(OPEN, 1)}')`, as(u));
      const direct = () => ['questions', 'question_versions', 'learning_questions', 'exam_papers'].flatMap((t) => db.tryPsql(`SELECT 'row' FROM ${t}`, as(u)).out || []);
      assert.deepEqual(direct(), []);
      db.psql(`SELECT learning_finish_session('${u}', '${s}')`, SR);
      assert.deepEqual(direct(), []);
    });
    test('mistakes and bookmarks never carry a key', () => {
      const u = student(); const s = start(u, 'topic', [qid(OPEN, 1)]); answer(u, s, qid(OPEN, 1), WRONG);
      db.psql(`INSERT INTO bookmarks (user_id, question_id, note_text) VALUES ('${u}', '${qid(OPEN, 1)}', 'note')`, as(u));
      const all = one(`SELECT learning_reviews('${u}', '{}')::text || learning_bookmarks('${u}')::text`, SR);
      assert.match(all, /"note"/);
      assert.doesNotMatch(all, /KEY-EXPLAINED|correct/i);
    });
  });

  test('every question type is graded as in an exam', () => {
    const u = student({ pro: '1 day' });
    db.psql(`INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden) VALUES ('${tid(9)}', 'G', 'Matematika', 'milliy_sertifikat', false)`);
    // Only what can be approved reaches practice; the rest is refused by the approval trigger.
    db.psql(grading.map((c, i) => `DO $x$ BEGIN INSERT INTO questions (id, test_id, order_num, text, status, question_type, options, correct_option_index, correct_answer_text, answer_tolerance)
      VALUES ('${qid(9, i)}', '${tid(9)}', ${i + 1}, 'q${i}', 'published', '${c.q.question_type}', ${lit(c.q.options)}::jsonb, ${lit(c.q.correct_option_index)}, ${lit(c.q.correct_answer_text)}, ${lit(c.q.answer_tolerance)});
      EXCEPTION WHEN check_violation THEN NULL; END $x$;`).join('\n'));
    const served = new Set(db.psql(`SELECT id FROM learning_questions WHERE test_id = '${tid(9)}' AND served`));
    const cases = grading.flatMap((c, i) => (served.has(qid(9, i)) ? [...c.right, ...(c.half || []), ...c.wrong].map((a) => ({ c, q: qid(9, i), a, sent: typeof a === 'string' ? a.trim() : typeof a === 'object' ? JSON.stringify(a) : String(a) })) : [])).filter((x) => x.a !== null && x.sent !== '');
    assert.deepEqual([...new Set(cases.map((x) => x.c.q.question_type))].sort(), ['matching', 'mcq', 'multi_select', 'multipart_ab', 'numeric', 'true_false', 'written']);
    assert.ok(cases.length > 100, String(cases.length));
    const verdicts = db.psql(cases.map((x) => `SELECT learning_submit_answer('${u}', (learning_start_session('${u}', 'topic', ${ids([x.q])}, '{}')->>'sessionId')::uuid, '${x.q}', ${lit(x.sent)})->>'isCorrect'`).join(';\n'), { role: 'postgres' });
    assert.deepEqual(cases.map((x, i) => `${x.c.name}: ${x.sent} ${verdicts[i]}`), cases.map((x) => `${x.c.name}: ${x.sent} ${gradeQuestion(x.c.q, x.a).isCorrect === true}`));
  });

  describe('goals', () => {
    test('saved in part, skipping never undoes a finished setup', () => {
      const u = student(); const save = (g) => db.psql(`SELECT learning_save_goals('${u}', ${lit(g)}::jsonb)`, SR);
      const row = () => one(`SELECT g.exam_system || '|' || array_to_string(g.subjects, ',') || '|' || coalesce(p.target_score, '-') || '|' || coalesce(p.exam_date::text, '-') || '|' || g.exam_date_kind || '|' || array_to_string(g.study_days, ',') || '|' || g.status || '|' || (g.completed_at IS NOT NULL) FROM learning_goals g JOIN profiles p ON p.id = g.user_id WHERE g.user_id = '${u}'`);
      save({ examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: '160', examDateKind: 'exact', examDate: '2027-07-15', studyDays: [5, 1], status: 'completed' });
      assert.equal(row(), 'dtm|matematika,fizika|160|2027-07-15|exact|1,5|completed|true');
      save({ status: 'skipped' }); save({ minutesPerDay: 30 });
      assert.equal(row(), 'dtm|matematika,fizika|160|2027-07-15|exact|1,5|completed|true');
      save({ examDateKind: 'unknown', examDate: null, targetScore: null });
      assert.equal(row(), 'dtm|matematika,fizika|-|-|unknown|1,5|completed|true');
      assert.equal(db.tryPsql(`SELECT learning_save_goals('${u}', '{"studyDays":[9]}')`, SR).ok, false);
    });
  });

  describe('study plan', () => {
    test('past tasks become missed, finished ones stay, an outdated version changes nothing', async () => {
      const u = student(); const D = (n) => one(`SELECT learning_today() + ${n}`);
      const save = (version, tasks, from = 'learning_today()') => `SELECT coalesce(learning_save_plan('${u}', ${version}, ${from}, ${lit(tasks)}::jsonb, '{}', NULL, 'test')::text, 'conflict')`;
      const task = (n, kind = 'topic') => ({ day: D(n), position: 0, kind, subject: 'matematika', topic: 'algebra', minutes: 15, questionCount: 5 });
      assert.equal(one(save(0, [task(0), task(1), task(2)]), SR), '1');
      db.psql(`UPDATE study_plan_tasks SET day = day - 1 WHERE user_id = '${u}'`); // a night later: yesterday, today, tomorrow
      const [today] = db.psql(`SELECT id FROM study_plan_tasks WHERE user_id = '${u}' AND day = learning_today()`);
      const s = start(u, 'topic', [qid(OPEN, 1)], { cfg: { planTaskId: today } }); answer(u, s, qid(OPEN, 1), RIGHT);
      assert.equal(one(save(0, [task(0)]), SR), 'conflict');
      const rows = () => db.psql(`SELECT (day - learning_today()) || status || (session_id IS NOT NULL) FROM study_plan_tasks WHERE user_id = '${u}' ORDER BY day, status`);
      assert.deepEqual(rows(), ['-1pendingfalse', '0completedtrue', '1pendingfalse']);
      const both = await Promise.all([1, 2].map(() => db.psqlAsync(save(1, [task(1), task(3)]), SR)));
      assert.deepEqual(both.map((r) => r.out[0]).sort(), ['2', 'conflict']);
      assert.deepEqual(rows(), ['-1missedfalse', '0completedtrue', '1pendingfalse', '3pendingfalse']);
    });
    test('a set started before the plan was rebuilt completes the task that took its place', () => {
      const u = student();
      const save = (version, tasks) => one(`SELECT learning_save_plan('${u}', ${version}, learning_today(), ${lit(tasks)}::jsonb, '{}', NULL, 'test')`, SR);
      const task = (topic, kind = 'topic') => ({ day: one('SELECT learning_today()'), position: 0, kind, subject: 'matematika', topic, minutes: 15, questionCount: 5 });
      save(0, [task('algebra')]);
      const cfg = { planTaskId: one(`SELECT id FROM study_plan_tasks WHERE user_id = '${u}'`), subject: 'matematika', topics: [{ subject: 'matematika', topic: 'algebra' }] };
      const s = start(u, 'topic', [qid(OPEN, 1)], { cfg });
      save(1, [task('geometriya'), task('algebra'), task(null, 'mixed')]);
      answer(u, s, qid(OPEN, 1), RIGHT);
      assert.deepEqual(db.psql(`SELECT coalesce(topic, kind) || status FROM study_plan_tasks WHERE user_id = '${u}' ORDER BY 1`), ['algebracompleted', 'geometriyapending', 'mixedpending']);
    });
    test('a daily set finished after midnight completes yesterday\'s task even when it was marked missed', () => {
      const u = student(); const [d1, d2] = ['2031-03-01', '2031-03-02'];
      const s = start(u, 'daily', [qid(OPEN, 1)], { day: d1 });
      db.psql(`INSERT INTO study_plan_tasks (user_id, day, kind, minutes, status) VALUES ('${u}', '${d1}', 'daily', 10, 'missed'), ('${u}', '${d2}', 'daily', 10, 'pending')`);
      answer(u, s, qid(OPEN, 1), RIGHT, { day: d2 });
      assert.deepEqual(db.psql(`SELECT status FROM study_plan_tasks WHERE user_id = '${u}' ORDER BY day`), ['completed', 'pending']);
    });
    test('so does a topic set, but only its own task', () => {
      const u = student();
      db.psql(`INSERT INTO study_plan_tasks (user_id, day, kind, subject, topic, minutes, status) SELECT '${u}', learning_today() - n, 'topic', 'matematika', 'algebra', 10, 'missed' FROM generate_series(1, 2) n`);
      const id = one(`SELECT id FROM study_plan_tasks WHERE user_id = '${u}' AND day = learning_today() - 1`);
      const s = start(u, 'topic', [qid(OPEN, 1)], { cfg: { planTaskId: id, subject: 'matematika', topics: [{ subject: 'matematika', topic: 'algebra' }] } });
      answer(u, s, qid(OPEN, 1), RIGHT);
      assert.deepEqual(db.psql(`SELECT status FROM study_plan_tasks WHERE user_id = '${u}' ORDER BY day`), ['missed', 'completed']);
    });
    test('a daily set too old to be continued is closed when a new one is made', () => {
      const u = student(); const sets = ['2031-04-01', '2031-04-02', '2031-04-03', '2031-04-04'];
      const s = sets.slice(0, 3).map((day, i) => { const x = start(u, 'daily', [qid(OPEN, 1), qid(OPEN, 2)], { day }); if (i === 0) answer(u, x, qid(OPEN, 1), RIGHT, { day }); return x; });
      const status = () => s.map((x) => one(`SELECT status FROM test_sessions WHERE id = '${x}'`));
      start(u, 'daily', [qid(OPEN, 3)], { day: sets[3] });
      assert.deepEqual(status(), ['completed', 'abandoned', 'in_progress'], 'yesterday\'s can still be finished');
    });
    test('another student\'s session or an empty one does not finish a task', () => {
      const [u, other] = [student(), student()];
      const id = one(`INSERT INTO study_plan_tasks (user_id, day, kind, minutes) VALUES ('${u}', learning_today(), 'topic', 10) RETURNING id`);
      const s = start(other, 'topic', [qid(OPEN, 1)], { cfg: { planTaskId: id } }); answer(other, s, qid(OPEN, 1), RIGHT);
      const e = start(u, 'topic', [qid(OPEN, 1)], { cfg: { planTaskId: id } });
      assert.equal(one(`SELECT learning_finish_session('${u}', '${e}')`, SR), 'abandoned');
      assert.equal(one(`SELECT status FROM study_plan_tasks WHERE id = '${id}'`), 'pending');
    });
  });

  describe('AI explanations', () => {
    const claimSql = (u, key) => `SELECT ai_explanation_claim('${u}', '${qid(OPEN, 1)}', NULL, '${key}', 'steps', 'uz')`;
    const claim = (u, key) => json(claimSql(u, key), SR);
    const finish = (id, content, error = null) => one(`SELECT ai_explanation_finish('${id}', ${content ? `${lit(content)}::jsonb` : 'NULL'}, 'm', ${lit(error)}, 1, 1)`, SR);
    const left = (u) => json(`SELECT ai_explanation_allowance('${u}')`, SR).remaining;

    test('three for a free account; a failed one and a repeated one cost nothing', () => {
      const u = student();
      const a = claim(u, 'k1'); assert.equal(a.status, 'claimed'); finish(a.requestId, null, 'timeout');
      assert.equal(left(u), 3);
      for (const k of ['k1', 'k2', 'k3']) { const c = claim(u, k); assert.equal(c.status, 'claimed'); finish(c.requestId, { t: k }); }
      const again = claim(u, 'k1');
      assert.deepEqual([again.status, again.content, again.allowance.remaining, claim(u, 'k4').status], ['ready', { t: 'k1' }, 0, 'limit']);
      // Another student gets the stored text, and it counts for them.
      const v = student(); const c = claim(v, 'k1');
      assert.deepEqual([c.status, c.content, c.allowance.remaining], ['ready', { t: 'k1' }, 2]);
      db.psql(`UPDATE profiles SET subscription_tier = 'pro', subscription_until = now() + interval '1 day' WHERE id = '${u}'`);
      assert.equal(json(`SELECT ai_explanation_allowance('${u}')`, SR).period, 'day');
      assert.equal(claim(u, 'k4').status, 'claimed');
    });
    test('simultaneous requests: one is claimed, and the limit holds', async () => {
      const u = student();
      const same = (await Promise.all(range(1, 5).map(() => db.psqlAsync(claimSql(u, 's'), SR)))).map((r) => JSON.parse(r.out[0]).status);
      assert.deepEqual(same.sort(), ['claimed', 'pending', 'pending', 'pending', 'pending']);
      const other = (await Promise.all(range(1, 5).map((n) => db.psqlAsync(claimSql(u, `s${n}`), SR)))).map((r) => JSON.parse(r.out[0]).status);
      assert.deepEqual(other.sort(), ['claimed', 'claimed', 'limit', 'limit', 'limit']);
    });
    test('a lost request is given back, and its late result is not taken', () => {
      const u = student(); const a = claim(u, 'lost');
      assert.equal(left(u), 2, 'while it runs');
      db.psql(`UPDATE ai_explanation_requests SET created_at = now() - interval '3 minutes' WHERE id = '${a.requestId}'`);
      assert.equal(left(u), 3);
      const b = claim(u, 'lost');
      assert.equal(b.status, 'claimed'); assert.notEqual(b.requestId, a.requestId);
      assert.equal(finish(a.requestId, { t: 'late' }), undefined);
      assert.equal(left(u), 2);
    });
  });

  describe('question index', () => {
    const T = 10; const q = qid(T, 1);
    const row = () => one(`SELECT coalesce(subject, '-') || '|' || coalesce(topic, '-') || '|' || coalesce(topic_label, '-') || '|' || served || '|' || coalesce(points::text, '-') FROM learning_questions WHERE id = '${q}'`);
    test('follows every change of a question or its test', () => {
      db.psql(`INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden) VALUES ('${tid(T)}', 'I', 'математика', 'milliy_sertifikat', false);
        INSERT INTO questions (id, test_id, order_num, text, options, correct_option_index, topic) VALUES ('${q}', '${tid(T)}', 1, 'q', '["1","2"]', 1, ' Geometry ')`);
      assert.equal(row(), 'matematika|geometriya|Geometry|false|1', 'not approved yet');
      const after = (sql) => { db.psql(sql); return row(); };
      assert.equal(after(`UPDATE questions SET status = 'approved' WHERE id = '${q}'`), 'matematika|geometriya|Geometry|true|1');
      assert.equal(after(`UPDATE questions SET topic = 'Umumiy', points = 2 WHERE id = '${q}'`), 'matematika|-|Umumiy|true|2');
      assert.equal(after(`UPDATE questions SET topic = 'Matematika' WHERE id = '${q}'`), 'matematika|-|Matematika|true|2', 'the subject is not a topic');
      assert.equal(after(`UPDATE mock_tests SET subject = 'Physics' WHERE id = '${tid(T)}'`), 'fizika|matematika|Matematika|true|2');
      assert.equal(after(`UPDATE questions SET status = 'pending_review' WHERE id = '${q}'`), 'fizika|matematika|Matematika|false|2');
      db.psql(`DELETE FROM questions WHERE id = '${q}'`);
      assert.equal(row(), undefined);
    });
    test('a mock is offered exactly when an exam can be started on it', () => {
      const M = 11; const t = tid(M); const ready = () => one(`SELECT ready FROM exam_question_set('${t}')`) === 't';
      const offered = () => ['false', 'true'].map((p) => json(`SELECT learning_catalog(${p})`, SR).mocks.some((m) => m.id === t));
      const both = (sql, expected) => { db.psql(sql); assert.deepEqual([ready(), ...offered()], [expected, expected, expected], sql.slice(0, 90)); };
      const add = (n) => `INSERT INTO questions (id, test_id, order_num, text, options, correct_option_index, status) VALUES ('${qid(M, n)}', '${t}', ${n}, 'q', '["1","2"]', 1, 'published')`;
      both(`INSERT INTO mock_tests (id, title, subject, exam_system, is_hidden, question_count) VALUES ('${t}', 'M', 'Matematika', 'milliy_sertifikat', false, 2)`, false);
      both(add(1), false); both(add(2), true);
      both(`UPDATE questions SET status = 'pending_review' WHERE id = '${qid(M, 2)}'`, false);
      both(`UPDATE questions SET status = 'published' WHERE id = '${qid(M, 2)}'`, true);
      both(`UPDATE mock_tests SET question_count = 3 WHERE id = '${t}'`, false); both(`UPDATE mock_tests SET question_count = 2 WHERE id = '${t}'`, true);
      both(`UPDATE questions SET test_id = '${tid(10)}', order_num = 50 WHERE id = '${qid(M, 2)}'`, false);
      both(add(3), true); both(`DELETE FROM questions WHERE id = '${qid(M, 3)}'`, false);
      db.psql(`DELETE FROM questions WHERE test_id = '${t}' OR id = '${qid(M, 2)}'; DELETE FROM mock_tests WHERE id = '${t}'`);
      assert.equal(one(`SELECT count(*) FROM learning_tests WHERE test_id = '${t}'`), '0');
    });
    test('a test that is being saved does not hold up the catalog', async () => {
      const busy = db.psqlAsync(`BEGIN; UPDATE questions SET topic = topic WHERE test_id = '${tid(OPEN)}'; SELECT pg_sleep(1.5); COMMIT;`);
      await new Promise((r) => { setTimeout(r, 500); });
      const t0 = performance.now(); const c = JSON.parse((await db.psqlAsync('SELECT learning_catalog(false)', SR)).out[0]);
      assert.ok(performance.now() - t0 < 900); assert.ok(c.mocks.some((m) => m.id === tid(OPEN)));
      assert.equal((await busy).ok, true);
    });
    test('the numbers written in JavaScript are those of the database', () => {
      assert.deepEqual(Object.fromEntries(db.psql(`SELECT key || '|' || value FROM learning_settings`).map((l) => l.split('|')).map(([k, v]) => [k, Number(v)])), { ...DEFAULT_SETTINGS });
      assert.deepEqual(db.psql('SELECT learning_review_days(n) FROM generate_series(0, 3) n').map(Number), [...REVIEW_STAGE_DAYS]);
    });
    test('a DTM question gets its subject and points from its place in the paper', () => {
      assert.deepEqual(db.psql(`SELECT l.subject || '|' || l.block || '|' || l.points || '|' || min(q.order_num) || '-' || max(q.order_num) FROM learning_questions l JOIN questions q USING (id) WHERE l.test_id = '${tid(DTM)}' GROUP BY l.subject, l.block, l.points ORDER BY min(q.order_num)`),
        ['ona_tili|core|1.1|1-10', 'matematika|core|1.1|11-20', 'tarix|core|1.1|21-30', 'matematika|main1|3.1|31-60', 'fizika|main2|2.1|61-90']);
    });
    test('one key for the spellings of a subject', () => {
      const names = ['Matematika', 'MATH ', 'O‘zbek tili va adabiyoti', 'Oʻzbek tili', "Ona  tili va adabiyot", 'Ingliz tili', 'Informatika', ' '];
      assert.deepEqual(db.psql(names.map((n) => `SELECT coalesce(learning_subject_key(${lit(n)}), '-');`).join('\n')), ['matematika', 'matematika', 'ona_tili', 'ona_tili', 'ona_tili', 'ingliz_tili', 'informatika', '-']);
    });
    test('the catalog counts what this kind of account may practise', () => {
      const cat = (premium) => json(`SELECT learning_catalog(${premium})`, SR);
      const sum = (c, system) => c.topics.filter((t) => t.examSystem === system).reduce((n, t) => n + t.count, 0);
      const [free, pro] = [cat(false), cat(true)];
      const graded = Number(one(`SELECT count(*) FROM learning_questions WHERE test_id = '${tid(9)}' AND served`));
      assert.deepEqual([sum(free, 'milliy_sertifikat') - graded, sum(pro, 'milliy_sertifikat') - graded, sum(free, 'dtm')], [90 + 10 + 4, 90 + 10 + 4 + 10, 90], 'not the hidden, open or future tests');
      const ofDtm = free.topics.find((t) => t.examSystem === 'dtm' && t.subject === 'fizika' && t.topic === 'algebra');
      assert.deepEqual([ofDtm.count, ofDtm.easy, ofDtm.points], [10, 10, 2.1]);
      const mocks = new Map(pro.mocks.map((m) => [m.id, m]));
      assert.deepEqual([mocks.has(tid(HIDDEN)), mocks.has(tid(PAST)), mocks.has(tid(FUTURE)), mocks.get(tid(DTM)).subjects], [false, false, true, ['matematika', 'fizika']]);
    });
    test('the pool: filters, unseen questions first, no text and no key', () => {
      const u = student({ pro: '1 day' });
      const pool = (f) => json(`SELECT learning_pool('${u}', ${lit(f)}::jsonb)`, SR);
      const s = start(u, 'topic', [qid(OPEN, 3), qid(OPEN, 6)]); answer(u, s, qid(OPEN, 3), WRONG); // topic Algebra, easy
      const f = { examSystem: 'milliy_sertifikat', subjects: ['matematika'], topics: [{ subject: 'matematika', topic: 'algebra' }], difficulties: ['easy'], perTopic: 200 };
      const got = pool(f);
      assert.ok(got.length >= 30 && got.every((x) => x.topic === 'algebra' && x.difficulty === 'easy'));
      const seen = got.at(-1);
      assert.deepEqual([seen.id, seen.lastCorrect, seen.review], [qid(OPEN, 3), false, 'active']);
      assert.deepEqual(Object.keys(seen).sort(), ['difficulty', 'dueOn', 'id', 'lastCorrect', 'lastDay', 'points', 'review', 'subject', 'subtopic', 'topic']);
      assert.equal(pool({ ...f, perTopic: 3 }).length, 3);
      assert.deepEqual([...new Set(pool({ examSystem: 'dtm', subjects: ['fizika', 'tarix'] }).map((x) => x.subject))].sort(), ['fizika', 'tarix']);
      assert.ok(pool({ topics: [{ subject: 'fizika', topic: null }] }).every((x) => x.topic === null));
    });
  });

  test('topic statistics use the first answer to each question in the window', () => {
    const u = student(); const row = (n, days, ok, given = 'x') => `('${u}', '${tid(OPEN)}', '${qid(OPEN, n)}', ${lit(given)}, ${ok}, now() - interval '${days} days')`;
    db.psql(`INSERT INTO attempts (user_id, test_id, question_id, user_answer, is_correct, created_at) VALUES ${[row(3, 5, false), row(3, 4, true), row(6, 3, true), row(9, 100, false), row(9, 2, true), row(12, 1, false, null)].join(',')}`);
    const [t] = json(`SELECT learning_topic_stats('${u}', now() - interval '90 days')`, SR);
    assert.deepEqual([t.subject, t.topic, t.total, t.correct], ['matematika', 'algebra', 3, 2]);
    const facts = json(`SELECT learning_facts('${u}', now() - interval '90 days')`, SR);
    assert.deepEqual(facts.map((f) => [Number(f[0].slice(-3)), f[10], f[11], f.length]), [[3, 0, 1, 14], [3, 1, 1, 14], [6, 1, 1, 14], [9, 1, 1, 14], [12, 0, 0, 14]]);
  });
});
