// Free-tier and paid-tier (Plus/Pro) entitlement tests against the real migrations.
//
// Trusted source of a subscription: the profiles row (subscription_tier,
// subscription_until, is_suspended), which only an admin, admin_renew_subscription or the
// service role can change. These tests check that:
//   1. the database rule public.has_active_subscription() and the JS rule
//      isSubscriptionActive() (shared/entitlements.js, used by the server and the client)
//      give the same answer for every tier/expiry/suspension case, at the same instant;
//   2. nothing a student can write (transactions, their own profile, update_my_profile)
//      grants or extends a paid tier;
//   3. a change of the trusted row (expiry, downgrade, suspension, upgrade) takes effect
//      on the very next call of every premium-gated RPC.
//
// Runs every migration in supabase/migrations/ against a throwaway local PostgreSQL
// (tests/db/pg.js) with synthetic users only. Skipped when PostgreSQL is not installed.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';
import { isSubscriptionActive } from '../../shared/entitlements.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';

const U = {
  student: 'c1111111-1111-4111-8111-111111111111', // reshaped per case in the parity matrix
  free: 'c2222222-2222-4222-8222-222222222222',
  plus: 'c3333333-3333-4333-8333-333333333333',
  pro: 'c4444444-4444-4444-8444-444444444444',
  admin: 'c5555555-5555-4555-8555-555555555555',
  other: 'c6666666-6666-4666-8666-666666666666',
};
const T = {
  free: 'd0000000-0000-4000-8000-000000000001',
  premium: 'd0000000-0000-4000-8000-000000000002',
};
const Q = {
  free: 'e0000000-0000-4000-8000-000000000001',
  premium: 'e0000000-0000-4000-8000-000000000002',
};

let db;
const asUser = (uid, sql) => db.tryPsql(sql, { role: 'authenticated', uid });
const setProfile = (uid, set) => db.psql(`UPDATE public.profiles SET ${set} WHERE id = '${uid}';`);
const one = (r) => { assert.equal(r.ok, true, r.err); return r.out[0]; };

describe('free and paid tier entitlements', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    const users = Object.entries(U).map(([k, id]) => `('${id}', '${k}@example.test')`).join(',');
    db.psql(`
      INSERT INTO auth.users (id, email) VALUES ${users};
      UPDATE public.profiles SET subscription_tier = 'plus', subscription_until = now() + interval '30 days' WHERE id = '${U.plus}';
      UPDATE public.profiles SET subscription_tier = 'pro',  subscription_until = now() + interval '30 days' WHERE id = '${U.pro}';
      UPDATE public.profiles SET role = 'admin' WHERE id = '${U.admin}';
      INSERT INTO public.mock_tests (id, title, subject, exam_system, duration_minutes, is_premium, is_hidden, question_count) VALUES
        ('${T.free}',    'Free tier mock', 'Tiertest', 'dtm', 60, false, false, 1),
        ('${T.premium}', 'Paid tier mock', 'Tiertest', 'dtm', 60, true,  false, 1);
      INSERT INTO public.questions (id, test_id, order_num, text, options, correct_option_index, status) VALUES
        ('${Q.free}',    '${T.free}',    1, 'free q',    '["a","b"]', 0, 'published'),
        ('${Q.premium}', '${T.premium}', 1, 'premium q', '["a","b"]', 1, 'published');
    `);
  });
  after(() => db && db.stop());

  // ---------------------------------------------------------------------------------
  describe('JS isSubscriptionActive() and SQL has_active_subscription() agree', () => {
    // [label, SET clause for the student's profile, expected]. `now()` inside one
    // transaction is fixed, so 'until = now()' is an exact boundary.
    const CASES = [
      ['free, no date', "subscription_tier = 'free', subscription_until = NULL, is_suspended = false", false],
      ['free with a future date', "subscription_tier = 'free', subscription_until = now() + interval '30 days', is_suspended = false", false],
      ['plus, active', "subscription_tier = 'plus', subscription_until = now() + interval '30 days', is_suspended = false", true],
      ['pro, active', "subscription_tier = 'pro', subscription_until = now() + interval '30 days', is_suspended = false", true],
      ['plus, expired yesterday', "subscription_tier = 'plus', subscription_until = now() - interval '1 day', is_suspended = false", false],
      ['pro, expired yesterday', "subscription_tier = 'pro', subscription_until = now() - interval '1 day', is_suspended = false", false],
      ['pro, expires exactly now', "subscription_tier = 'pro', subscription_until = now(), is_suspended = false", false],
      ['pro, expired 1 second ago', "subscription_tier = 'pro', subscription_until = now() - interval '1 second', is_suspended = false", false],
      ['pro, 1 second left', "subscription_tier = 'pro', subscription_until = now() + interval '1 second', is_suspended = false", true],
      ['plus, no expiry date', "subscription_tier = 'plus', subscription_until = NULL, is_suspended = false", false],
      ['pro, no expiry date', "subscription_tier = 'pro', subscription_until = NULL, is_suspended = false", false],
      ['pro, active but suspended', "subscription_tier = 'pro', subscription_until = now() + interval '30 days', is_suspended = true", false],
      ['plus, active but suspended', "subscription_tier = 'plus', subscription_until = now() + interval '30 days', is_suspended = true", false],
      ['admin role alone is not a subscription', "role = 'admin', subscription_tier = 'free', subscription_until = NULL, is_suspended = false", false],
    ];

    for (const [label, set, expected] of CASES) {
      test(label, () => {
        // One transaction: shape the profile as postgres, then evaluate as the student.
        // The JS rule gets the same row and the same instant (the transaction's now()).
        const out = db.psql(`
          BEGIN;
          UPDATE public.profiles SET role = 'user' WHERE id = '${U.student}';
          UPDATE public.profiles SET ${set} WHERE id = '${U.student}';
          SET LOCAL request.jwt.claim.sub = '${U.student}';
          SET LOCAL ROLE authenticated;
          SELECT json_build_object(
            'now', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
            'sql', public.has_active_subscription(),
            'premium', public.can_access_test('${T.premium}'),
            'free', public.can_access_test('${T.free}'));
          RESET ROLE;
          SELECT json_build_object(
            'subscription_tier', subscription_tier, 'is_suspended', is_suspended,
            'subscription_until', CASE WHEN subscription_until IS NULL THEN NULL
              ELSE to_char(subscription_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') END)
          FROM public.profiles WHERE id = '${U.student}';
          ROLLBACK;
        `);
        const dbView = JSON.parse(out[0]);
        const profile = JSON.parse(out[1]);
        // Microsecond timestamps: compare at millisecond precision only where the
        // boundary cannot be blurred by truncation (the cases above are >= 1s apart or
        // exactly equal, and both sides truncate identically).
        const js = isSubscriptionActive(profile, new Date(dbView.now));
        assert.equal(dbView.sql, expected, `SQL rule for "${label}"`);
        assert.equal(js, expected, `JS rule for "${label}"`);
        // Premium content follows the subscription for students; free content never
        // depends on it. (Admins see everything through is_admin(), tested below.)
        if (!label.startsWith('admin')) assert.equal(dbView.premium, expected, 'can_access_test(premium)');
        assert.equal(dbView.free, true, 'can_access_test(free) is never paywalled');
      });
    }

    test('admins can open premium content without a subscription (is_admin(), not a tier)', () => {
      const r = asUser(U.admin, `SELECT public.has_active_subscription(), public.can_access_test('${T.premium}');`);
      assert.equal(one(r), 'f|t');
    });

    test('a profile row that does not exist is never subscribed', () => {
      const ghost = 'c9999999-9999-4999-8999-999999999999';
      assert.equal(one(asUser(ghost, 'SELECT public.has_active_subscription();')), 'f');
      assert.equal(isSubscriptionActive(null), false);
    });
  });

  // ---------------------------------------------------------------------------------
  describe('payments (transactions) cannot be used to self-grant a paid tier', () => {
    test('a free student can file their own pending payment request', () => {
      const r = asUser(U.free, `INSERT INTO public.transactions (user_id, amount, plan_months) VALUES ('${U.free}', 99000, 1) RETURNING status;`);
      assert.equal(one(r), 'pending');
    });

    for (const status of ['paid', 'rejected']) {
      test(`a student cannot insert their own transaction as '${status}'`, () => {
        const r = asUser(U.free, `INSERT INTO public.transactions (user_id, amount, plan_months, status) VALUES ('${U.free}', 99000, 1, '${status}');`);
        assert.equal(r.ok, false);
        assert.match(r.err, /row-level security/);
      });
    }

    test('a student cannot file a transaction for another user', () => {
      const r = asUser(U.free, `INSERT INTO public.transactions (user_id, amount, plan_months) VALUES ('${U.other}', 99000, 1);`);
      assert.equal(r.ok, false);
      assert.match(r.err, /row-level security/);
    });

    test('a student cannot mark their own pending transaction as paid', () => {
      // No user UPDATE policy: the update matches zero rows instead of erroring.
      const r = asUser(U.free, `UPDATE public.transactions SET status = 'paid' WHERE user_id = '${U.free}' RETURNING id;`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, []);
      assert.deepEqual(db.psql(`SELECT DISTINCT status FROM public.transactions WHERE user_id = '${U.free}';`), ['pending']);
    });

    test('a student cannot delete their payment history', () => {
      const r = asUser(U.free, `DELETE FROM public.transactions WHERE user_id = '${U.free}' RETURNING id;`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, []);
    });

    test("a student cannot read another user's transactions", () => {
      db.psql(`INSERT INTO public.transactions (user_id, amount, plan_months) VALUES ('${U.other}', 1, 1);`);
      assert.deepEqual(asUser(U.free, `SELECT id FROM public.transactions WHERE user_id = '${U.other}';`).out, []);
    });

    test('even a paid transaction does not by itself grant a tier: only the profile counts', () => {
      db.psql(`UPDATE public.transactions SET status = 'paid' WHERE user_id = '${U.free}';`);
      assert.equal(one(asUser(U.free, `SELECT public.has_active_subscription()::text || '|' || public.can_access_test('${T.premium}')::text;`)), 'false|false');
      assert.equal(db.psql(`SELECT subscription_tier FROM public.profiles WHERE id = '${U.free}';`)[0], 'free');
      const r = asUser(U.free, `SELECT public.create_exam_session('${T.premium}');`);
      assert.match(r.err, /Premium subscription required/);
    });
  });

  // ---------------------------------------------------------------------------------
  describe('students cannot write the trusted subscription fields', () => {
    for (const [field, value] of [
      ['subscription_until', "now() + interval '365 days'"],
      ['subscription_tier', "'plus'"],
      ['is_suspended', 'false'],
      ['role', "'admin'"],
    ]) {
      test(`direct UPDATE of own ${field} changes nothing`, () => {
        const before = db.psql(`SELECT ${field}::text FROM public.profiles WHERE id = '${U.free}';`);
        const r = asUser(U.free, `UPDATE public.profiles SET ${field} = ${value} WHERE id = '${U.free}' RETURNING id;`);
        if (r.ok) assert.deepEqual(r.out, []); // filtered by RLS (no user UPDATE policy)
        else assert.match(r.err, /permission denied|row-level security/);
        assert.deepEqual(db.psql(`SELECT ${field}::text FROM public.profiles WHERE id = '${U.free}';`), before);
      });
    }

    test('update_my_profile has no subscription parameters', () => {
      const r = asUser(U.free, "SELECT public.update_my_profile(p_subscription_tier => 'pro');");
      assert.equal(r.ok, false);
      assert.match(r.err, /does not exist/);
    });

    test('update_my_profile leaves tier, expiry, role and suspension untouched', () => {
      const cols = 'subscription_tier, subscription_until, role, is_suspended';
      const before = db.psql(`SELECT ${cols} FROM public.profiles WHERE id = '${U.free}';`);
      one(asUser(U.free, "SELECT (public.update_my_profile(p_full_name => 'Synthetic Student')).id;"));
      assert.deepEqual(db.psql(`SELECT ${cols} FROM public.profiles WHERE id = '${U.free}';`), before);
    });

    test('a free student cannot renew their own subscription', () => {
      const r = asUser(U.free, `SELECT public.admin_renew_subscription('${U.free}', 12, gen_random_uuid());`);
      assert.equal(r.ok, false);
      assert.equal(db.psql(`SELECT subscription_tier FROM public.profiles WHERE id = '${U.free}';`)[0], 'free');
    });
  });

  // ---------------------------------------------------------------------------------
  describe('premium RPCs follow the trusted profile row on every call', () => {
    const premiumIds = (uid) => asUser(uid, `SELECT id FROM public.get_question_metadata(ARRAY['${T.free}','${T.premium}']::uuid[]) ORDER BY id;`);
    // session_questions is not readable by students in every version, so read the drawn
    // questions back as postgres from the newest practice session of that user.
    const lastPracticeQuestions = (uid) => db.psql(`
      SELECT question_id FROM public.session_questions WHERE session_id = (
        SELECT id FROM public.test_sessions WHERE user_id = '${uid}' AND session_type = 'practice'
        ORDER BY started_at DESC, id DESC LIMIT 1) ORDER BY 1;`);
    const drawPractice = (uid) => {
      const r = asUser(uid, "SELECT public.generate_random_practice_session('Tiertest', NULL, 200);");
      assert.equal(r.ok, true, r.err);
      return lastPracticeQuestions(uid);
    };

    test('Plus and Pro subscribers get premium content in every premium RPC', () => {
      for (const uid of [U.plus, U.pro]) {
        assert.deepEqual(premiumIds(uid).out, [Q.free, Q.premium]);
        assert.deepEqual(drawPractice(uid), [Q.free, Q.premium]);
        assert.equal(asUser(uid, `SELECT public.create_practice_session(ARRAY['${Q.premium}']::uuid[]);`).ok, true);
        assert.equal(asUser(uid, `SELECT public.create_exam_session('${T.premium}');`).ok, true);
      }
    });

    test('free students get only free content, and keep full access to it', () => {
      assert.deepEqual(premiumIds(U.free).out, [Q.free]);
      assert.deepEqual(drawPractice(U.free), [Q.free]);
      assert.match(asUser(U.free, `SELECT public.create_practice_session(ARRAY['${Q.premium}']::uuid[]);`).err, /./);
      assert.equal(asUser(U.free, `SELECT public.create_practice_session(ARRAY['${Q.free}']::uuid[]);`).ok, true);
      assert.equal(asUser(U.free, `SELECT public.create_exam_session('${T.free}');`).ok, true);
    });

    test('expiry takes effect on the next call (no grace, no cached entitlement)', () => {
      setProfile(U.plus, "subscription_until = now() - interval '1 second'");
      try {
        assert.deepEqual(premiumIds(U.plus).out, [Q.free]);
        assert.deepEqual(drawPractice(U.plus), [Q.free]);
        assert.equal(asUser(U.plus, `SELECT public.create_practice_session(ARRAY['${Q.premium}']::uuid[]);`).ok, false);
        // create_exam_session resumes a still-running exam started while subscribed
        // (deliberate, see migration 003), so check a fresh start: abandon it first.
        db.psql(`UPDATE public.test_sessions SET status = 'abandoned' WHERE user_id = '${U.plus}' AND status = 'in_progress';`);
        assert.match(asUser(U.plus, `SELECT public.create_exam_session('${T.premium}');`).err, /Premium subscription required/);
      } finally {
        setProfile(U.plus, "subscription_until = now() + interval '30 days'");
      }
    });

    test('downgrade to free takes effect on the next call', () => {
      setProfile(U.pro, "subscription_tier = 'free'");
      try {
        assert.deepEqual(premiumIds(U.pro).out, [Q.free]);
        assert.deepEqual(drawPractice(U.pro), [Q.free]);
      } finally {
        setProfile(U.pro, "subscription_tier = 'pro'");
      }
      assert.deepEqual(premiumIds(U.pro).out, [Q.free, Q.premium]);
    });

    test('suspending a paid subscriber blocks every premium and practice RPC', () => {
      setProfile(U.pro, 'is_suspended = true');
      try {
        assert.equal(one(asUser(U.pro, 'SELECT public.has_active_subscription();')), 'f');
        assert.deepEqual(premiumIds(U.pro).out, [Q.free]);
        assert.match(asUser(U.pro, "SELECT public.generate_random_practice_session('Tiertest', NULL, 200);").err, /suspended/i);
        assert.match(asUser(U.pro, `SELECT public.create_exam_session('${T.free}');`).err, /suspended/i);
      } finally {
        setProfile(U.pro, 'is_suspended = false');
      }
    });

    test('an upgrade by an admin is honoured on the next call', () => {
      const r = asUser(U.admin, `SELECT (public.admin_renew_subscription('${U.free}', 1, gen_random_uuid())).id IS NOT NULL;`);
      assert.equal(one(r), 't');
      // An exam the student is sitting locks that mock's questions out of practice
      // (SEC-01, answer_key_locked_for); close the free mock opened above first.
      db.psql(`UPDATE public.test_sessions SET status = 'completed' WHERE user_id = '${U.free}' AND status = 'in_progress';`);
      try {
        assert.notEqual(db.psql(`SELECT subscription_tier FROM public.profiles WHERE id = '${U.free}';`)[0], 'free');
        assert.deepEqual(premiumIds(U.free).out, [Q.free, Q.premium]);
        assert.deepEqual(drawPractice(U.free), [Q.free, Q.premium]);
      } finally {
        setProfile(U.free, "subscription_tier = 'free', subscription_until = NULL");
      }
      assert.deepEqual(premiumIds(U.free).out, [Q.free]);
    });

    test('anon cannot call any tier-checking RPC', () => {
      for (const sql of [
        'SELECT public.has_active_subscription();',
        `SELECT public.can_access_test('${T.free}');`,
        `SELECT * FROM public.get_question_metadata(ARRAY['${T.free}']::uuid[]);`,
        "SELECT public.generate_random_practice_session('Tiertest', NULL, 1);",
      ]) {
        const r = db.tryPsql(sql, { role: 'anon' });
        assert.equal(r.ok, false, sql);
        assert.match(r.err, /permission denied/, sql);
      }
    });
  });
});
