// Database regression tests: premium/hidden exam authorization, practice/custom-test
// content access, bookmark-based answer-key access, profile self-escalation, the
// subscription tier constraint and RLS coverage.
//
// Runs every migration in supabase/migrations/ against a throwaway local PostgreSQL
// (see tests/db/pg.js). Skipped automatically when no PostgreSQL binaries are installed.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';

const U = {
  free: '11111111-1111-4111-8111-111111111111',
  pro: '22222222-2222-4222-8222-222222222222',
  plus: '33333333-3333-4333-8333-333333333333',
  expired: '44444444-4444-4444-8444-444444444444',
  suspended: '55555555-5555-4555-8555-555555555555',
  admin: '66666666-6666-4666-8666-666666666666',
  attacker: '77777777-7777-4777-8777-777777777777',
};
const T = {
  free: 'a0000000-0000-4000-8000-000000000001',
  premium: 'a0000000-0000-4000-8000-000000000002',
  hidden: 'a0000000-0000-4000-8000-000000000003',
  future: 'a0000000-0000-4000-8000-000000000004',
  closed: 'a0000000-0000-4000-8000-000000000005',
};
const Q = {
  free: 'b0000000-0000-4000-8000-000000000001',
  premium: 'b0000000-0000-4000-8000-000000000002',
  hidden: 'b0000000-0000-4000-8000-000000000003',
};

let db;

function seed() {
  const users = Object.entries(U).map(([k, id]) => `('${id}', '${k}@example.com')`).join(',');
  db.psql(`
    INSERT INTO auth.users (id, email) VALUES ${users};
    UPDATE public.profiles SET subscription_tier = 'pro', subscription_until = now() + interval '30 days' WHERE id = '${U.pro}';
    UPDATE public.profiles SET subscription_tier = 'pro', subscription_until = now() - interval '1 day' WHERE id = '${U.expired}';
    UPDATE public.profiles SET is_suspended = true, subscription_tier = 'pro', subscription_until = now() + interval '30 days' WHERE id = '${U.suspended}';
    UPDATE public.profiles SET role = 'admin' WHERE id = '${U.admin}';

    INSERT INTO public.mock_tests (id, title, subject, exam_system, duration_minutes, is_premium, is_hidden, available_from, available_until, question_count) VALUES
      ('${T.free}',    'Free',    'Matematika', 'dtm', 60, false, false, NULL, NULL, 1),
      ('${T.premium}', 'Premium', 'Matematika', 'dtm', 60, true,  false, NULL, NULL, 1),
      ('${T.hidden}',  'Hidden',  'Matematika', 'dtm', 60, false, true,  NULL, NULL, 1),
      ('${T.future}',  'Future',  'Matematika', 'dtm', 60, false, false, now() + interval '2 days', NULL, 1),
      ('${T.closed}',  'Closed',  'Matematika', 'dtm', 60, false, false, NULL, now() - interval '2 days', 1);

    INSERT INTO public.questions (id, test_id, order_num, text, options, correct_option_index, status) VALUES
      ('${Q.free}',    '${T.free}',    1, 'free q',    '["a","b"]', 0, 'published'),
      ('${Q.premium}', '${T.premium}', 1, 'premium q', '["a","b"]', 1, 'published'),
      ('${Q.hidden}',  '${T.hidden}',  1, 'hidden q',  '["a","b"]', 1, 'published');
  `);
}

const asUser = (uid, sql) => db.tryPsql(sql, { role: 'authenticated', uid });

describe('database security', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    seed();
  });
  after(() => db && db.stop());

  describe('create_exam_session (premium/hidden/schedule bypass, audit E2)', () => {
    const start = (uid, testId) => asUser(uid, `SELECT public.create_exam_session('${testId}');`);

    test('free user cannot start a premium mock by calling the RPC directly', () => {
      const r = start(U.free, T.premium);
      assert.equal(r.ok, false);
      assert.match(r.err, /Premium subscription required/);
    });

    test('expired subscription cannot start a premium mock', () => {
      const r = start(U.expired, T.premium);
      assert.equal(r.ok, false);
      assert.match(r.err, /Premium subscription required/);
    });

    test('suspended account cannot start any mock', () => {
      const r = start(U.suspended, T.free);
      assert.equal(r.ok, false);
      assert.match(r.err, /suspended/i);
    });

    test('hidden (draft) mock cannot be started by a regular user', () => {
      const r = start(U.pro, T.hidden);
      assert.equal(r.ok, false);
      assert.match(r.err, /Test not found/);
    });

    test('mock outside its availability window cannot be started', () => {
      assert.match(start(U.free, T.future).err, /not available/i);
      assert.match(start(U.free, T.closed).err, /not available/i);
    });

    test('active Pro subscriber can start a premium mock', () => {
      const r = start(U.pro, T.premium);
      assert.equal(r.ok, true, r.err);
    });

    test('free user can still start a free mock, and re-entry resumes the same session', () => {
      const a = start(U.free, T.free);
      const b = start(U.free, T.free);
      assert.equal(a.ok, true, a.err);
      assert.deepEqual(a.out, b.out);
    });

    test('anon cannot call create_exam_session at all', () => {
      const r = db.tryPsql(`SELECT public.create_exam_session('${T.free}');`, { role: 'anon' });
      assert.equal(r.ok, false);
      assert.match(r.err, /permission denied/);
    });
  });

  describe('subscription tiers (audit S2)', () => {
    test("profiles accept the 'plus' tier that the Pricing page sells", () => {
      const r = db.tryPsql(`UPDATE public.profiles SET subscription_tier = 'plus', subscription_until = now() + interval '30 days' WHERE id = '${U.plus}';`);
      assert.equal(r.ok, true, r.err);
    });

    test('unknown tiers are still rejected', () => {
      const r = db.tryPsql(`UPDATE public.profiles SET subscription_tier = 'gold' WHERE id = '${U.plus}';`);
      assert.equal(r.ok, false);
    });

    test('an active Plus subscriber can start a premium mock', () => {
      const r = asUser(U.plus, `SELECT public.create_exam_session('${T.premium}');`);
      assert.equal(r.ok, true, r.err);
    });
  });

  describe('practice / custom test content access (audit B2)', () => {
    test('get_question_metadata does not reveal premium or hidden question ids to free users', () => {
      const r = asUser(U.free, `SELECT id FROM public.get_question_metadata(ARRAY['${T.free}','${T.premium}','${T.hidden}']::uuid[]);`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, [Q.free]);
    });

    test('get_question_metadata includes premium questions for subscribers', () => {
      const r = asUser(U.pro, `SELECT id FROM public.get_question_metadata(ARRAY['${T.free}','${T.premium}']::uuid[]) ORDER BY id;`);
      assert.deepEqual(r.out, [Q.free, Q.premium]);
    });

    test('create_practice_session refuses premium/hidden questions for a free user', () => {
      const r = asUser(U.attacker, `SELECT public.create_practice_session(ARRAY['${Q.premium}','${Q.hidden}']::uuid[]);`);
      assert.equal(r.ok, false);
      assert.match(r.err, /No accessible questions/);
    });

    test('create_practice_session keeps only accessible questions from a mixed list', () => {
      const r = asUser(U.attacker, `
        SELECT public.create_practice_session(ARRAY['${Q.free}','${Q.premium}']::uuid[]) AS sid \\gset
        SELECT array_agg(question_id) FROM public.session_questions WHERE session_id = :'sid';`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, [`{${Q.free}}`]);
    });

    test('generate_random_practice_session never draws premium or hidden questions for free users', () => {
      const r = asUser(U.attacker, `
        SELECT public.generate_random_practice_session('Matematika', NULL, 50) AS sid \\gset
        SELECT array_agg(question_id) FROM public.session_questions WHERE session_id = :'sid';`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, [`{${Q.free}}`]);
    });
  });

  describe('bookmarks cannot be used to read answer keys (audit B2)', () => {
    test('free user cannot bookmark a premium question they were never served', () => {
      const r = asUser(U.attacker, `INSERT INTO public.bookmarks (user_id, question_id) VALUES ('${U.attacker}', '${Q.premium}');`);
      assert.equal(r.ok, false);
      assert.match(r.err, /row-level security/);
    });

    test('a premium answer key stays unreadable for that user', () => {
      const r = asUser(U.attacker, `SELECT count(*) FROM public.questions WHERE id = '${Q.premium}';`);
      assert.deepEqual(r.out, ['0']);
    });

    test('a user can bookmark a question from a test they sat, and read/delete their bookmark', () => {
      // U.pro sat the premium mock above (create_exam_session succeeded).
      const ins = asUser(U.pro, `INSERT INTO public.bookmarks (user_id, question_id) VALUES ('${U.pro}', '${Q.premium}');`);
      assert.equal(ins.ok, true, ins.err);
      assert.deepEqual(asUser(U.pro, `SELECT count(*) FROM public.bookmarks;`).out, ['1']);
      const upd = asUser(U.pro, `UPDATE public.bookmarks SET question_id = '${Q.hidden}' WHERE question_id = '${Q.premium}';`);
      assert.equal(upd.ok, false, 'bookmark was re-pointed at a question the user never saw');
      const del = asUser(U.pro, `DELETE FROM public.bookmarks WHERE question_id = '${Q.premium}';`);
      assert.equal(del.ok, true, del.err);
    });

    test('a user cannot create bookmarks for someone else', () => {
      const r = asUser(U.attacker, `INSERT INTO public.bookmarks (user_id, question_id) VALUES ('${U.free}', '${Q.free}');`);
      assert.equal(r.ok, false);
    });
  });

  describe('profiles cannot be self-escalated', () => {
    test('a user cannot insert a profile row granting admin or a subscription', () => {
      db.psql(`DELETE FROM public.profiles WHERE id = '${U.attacker}';`);
      const r = asUser(U.attacker, `INSERT INTO public.profiles (id, role, subscription_tier, subscription_until) VALUES ('${U.attacker}', 'admin', 'pro', now() + interval '1 year');`);
      assert.equal(r.ok, false);
      assert.match(r.err, /row-level security/);
    });

    test('the fallback self-insert of a plain free profile still works', () => {
      const r = asUser(U.attacker, `INSERT INTO public.profiles (id, email) VALUES ('${U.attacker}', 'attacker@example.com');`);
      assert.equal(r.ok, true, r.err);
    });

    test('a user cannot update their own role/tier directly', () => {
      asUser(U.free, `UPDATE public.profiles SET role = 'admin', subscription_tier = 'pro' WHERE id = '${U.free}';`);
      assert.deepEqual(db.psql(`SELECT role || ',' || subscription_tier FROM public.profiles WHERE id = '${U.free}';`), ['user,free']);
    });

    test('update_my_profile still saves the whitelisted fields', () => {
      const r = asUser(U.free, `SELECT full_name FROM public.update_my_profile('New Name', '+998901234567', 'TATU', '180', '2027-06-01');`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, ['New Name']);
    });
  });

  describe('row-level security coverage', () => {
    test('RLS is enabled and forced on every public table', () => {
      const rows = db.psql(`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity);`);
      assert.deepEqual(rows, []);
    });

    test('anonymous visitors cannot read private tables', () => {
      for (const t of ['profiles', 'test_sessions', 'attempts', 'bookmarks', 'login_logs', 'admin_audit_logs',
        'ip_blacklist', 'transactions', 'notifications', 'questions', 'session_questions', 'exam_integrity_events', 'error_reports', 'user_presence']) {
        const r = db.tryPsql(`SELECT count(*) FROM public.${t};`, { role: 'anon' });
        // Either no rows, or no table privilege at all (user_presence grants anon nothing).
        assert.ok(!r.ok ? /permission denied/.test(r.err) : r.out[0] === '0', `anon could read ${t}: ${r.err || r.out}`);
      }
    });

    test('a user cannot read other users’ profiles, sessions or attempts', () => {
      assert.deepEqual(asUser(U.attacker, `SELECT count(*) FROM public.profiles WHERE id <> '${U.attacker}';`).out, ['0']);
      assert.deepEqual(asUser(U.attacker, `SELECT count(*) FROM public.test_sessions WHERE user_id <> '${U.attacker}';`).out, ['0']);
      assert.deepEqual(asUser(U.attacker, `SELECT count(*) FROM public.attempts WHERE user_id <> '${U.attacker}';`).out, ['0']);
    });

    test('a user cannot write test_sessions or attempts directly (scores come from the server)', () => {
      assert.equal(asUser(U.attacker, `INSERT INTO public.test_sessions (user_id, test_id, score) VALUES ('${U.attacker}', '${T.free}', 189);`).ok, false);
      assert.equal(asUser(U.attacker, `INSERT INTO public.attempts (user_id, question_id, is_correct, points_earned) VALUES ('${U.attacker}', '${Q.free}', true, 99);`).ok, false);
    });

    test('anonymous visitors only see published (non-hidden) mock tests', () => {
      const r = db.tryPsql(`SELECT count(*) FROM public.mock_tests WHERE is_hidden;`, { role: 'anon' });
      assert.deepEqual(r.out, ['0']);
    });
  });

  describe('essay grading entitlement column', () => {
    test('test_sessions has essay_graded_at for one-essay-per-exam grading', () => {
      const r = db.psql(`SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='test_sessions' AND column_name='essay_graded_at';`);
      assert.deepEqual(r, ['1']);
    });
  });
});
