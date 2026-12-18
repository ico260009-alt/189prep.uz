// Database tests for registration: the profile row created by handle_new_user() from
// signup metadata (migration 007), privilege escalation through signup or profile
// writes, profile ownership/isolation under RLS, and the 007 rollback script.
//
// Signup metadata is fully attacker-controlled (anyone can call Supabase's public
// /auth/v1/signup with the publishable key and any `options.data`), so every test
// inserts auth.users rows the way GoTrue does, with hostile raw_user_meta_data.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const ID = {
  alice: 'c1000000-0000-4000-8000-000000000001',
  bob: 'c1000000-0000-4000-8000-000000000002',
  squat: 'c1000000-0000-4000-8000-000000000003',
  victimTg: 'c1000000-0000-4000-8000-000000000004',
  escal: 'c1000000-0000-4000-8000-000000000005',
  dirty: 'c1000000-0000-4000-8000-000000000006',
  tgReal: 'c1000000-0000-4000-8000-000000000007',
  google: 'c1000000-0000-4000-8000-000000000008',
};

let db;
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const signup = (id, email, meta) => db.tryPsql(
  `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (${lit(id)}, ${lit(email)}, ${lit(JSON.stringify(meta))}::jsonb);`,
);
const profile = (id, cols = 'role, subscription_tier, subscription_until, is_suspended, telegram_id, telegram_username, full_name, avatar_url') =>
  db.psql(`SELECT ${cols} FROM public.profiles WHERE id = ${lit(id)};`)[0];
const asUser = (uid, sql) => db.tryPsql(sql, { role: 'authenticated', uid });

describe('signup → profile (migration 007)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    assert.equal(signup(ID.alice, 'alice@example.com', { full_name: 'Alice Karimova' }).ok, true);
    assert.equal(signup(ID.bob, 'bob@example.com', { full_name: 'Bob' }).ok, true);
  });
  after(() => db && db.stop());

  test('a normal registration creates a plain free profile with the given name', () => {
    assert.equal(profile(ID.alice), 'user|free||f|||Alice Karimova|');
  });

  test('signup metadata cannot make an admin, a subscriber or set suspension', () => {
    const r = signup(ID.escal, 'escal@example.com', {
      full_name: 'Mallory', role: 'admin', subscription_tier: 'pro', subscription_until: '2099-01-01', is_suspended: false,
    });
    assert.equal(r.ok, true, r.err);
    assert.equal(profile(ID.escal, 'role, subscription_tier, subscription_until'), 'user|free|');
    assert.equal(db.psql(`SELECT public.is_admin();`.replace('SELECT', `SET request.jwt.claim.sub = '${ID.escal}'; SELECT`))[0], 'f');
  });

  test('R1: a direct signup claiming someone else’s telegram_id does not get it …', () => {
    const r = signup(ID.squat, 'mallory@example.com', { full_name: 'x', telegram_id: '424242', telegram_username: 'victim' });
    assert.equal(r.ok, true, r.err);
    assert.equal(profile(ID.squat, 'telegram_id, telegram_username'), '|');
  });

  test('R1: … so the real Telegram user’s account can still be created afterwards', () => {
    const r = signup(ID.victimTg, 'tg_424242@t.me', { full_name: 'Victim', telegram_id: 424242, telegram_username: 'victim' });
    assert.equal(r.ok, true, r.err);
    assert.equal(profile(ID.victimTg, 'telegram_id, telegram_username'), '424242|victim');
  });

  test('R1: the server-minted tg_<id>@t.me address keeps its own Telegram id', () => {
    const r = signup(ID.tgReal, 'tg_777@t.me', { full_name: 'Real', telegram_id: 777, telegram_username: 'bad name!' });
    assert.equal(r.ok, true, r.err);
    assert.equal(profile(ID.tgReal, 'telegram_id, telegram_username'), '777|');   // malformed username dropped
  });

  test('R2/R3: control, zero-width and bidi characters stripped; name capped; unsafe avatar dropped', () => {
    const name = `\u202EAdmin\u200B  \u0007Bob${'a'.repeat(5000)}`;
    const r = signup(ID.dirty, 'dirty@example.com', { full_name: name, avatar_url: 'javascript:alert(1)' });
    assert.equal(r.ok, true, r.err);
    const [fullName, avatar] = profile(ID.dirty, 'full_name, avatar_url').split('|');
    assert.equal(fullName.length, 80);
    assert.ok(fullName.startsWith('Admin Bob'), fullName);
    assert.doesNotMatch(fullName, /[\u202E\u200B]/);
    assert.ok(!fullName.includes(String.fromCharCode(7)));
    assert.equal(avatar, '');
  });

  test('Google-style metadata (name, https avatar) is still picked up', () => {
    const r = signup(ID.google, 'g@example.com', { name: 'Gulnora', avatar_url: 'https://lh3.googleusercontent.com/a/x' });
    assert.equal(r.ok, true, r.err);
    assert.equal(profile(ID.google, 'full_name, avatar_url'), 'Gulnora|https://lh3.googleusercontent.com/a/x');
  });

  describe('profile ownership and privilege escalation after signup', () => {
    test('a user reads only their own profile', () => {
      assert.deepEqual(asUser(ID.alice, `SELECT email FROM public.profiles ORDER BY email;`).out, ['alice@example.com']);
    });

    test('anon reads no profiles', () => {
      assert.deepEqual(db.tryPsql(`SELECT count(*) FROM public.profiles;`, { role: 'anon' }).out, ['0']);
    });

    test('a user cannot update their own role or subscription directly', () => {
      const r = asUser(ID.alice, `UPDATE public.profiles SET role = 'admin', subscription_tier = 'pro', subscription_until = now() + interval '1 year' WHERE id = '${ID.alice}' RETURNING id;`);
      assert.equal(r.ok, true, r.err);
      assert.deepEqual(r.out, []);   // RLS: no UPDATE policy for regular users
      assert.equal(profile(ID.alice, 'role, subscription_tier'), 'user|free');
    });

    test('a user cannot modify or delete another user’s profile', () => {
      assert.deepEqual(asUser(ID.alice, `UPDATE public.profiles SET full_name = 'pwned' WHERE id = '${ID.bob}' RETURNING id;`).out, []);
      assert.deepEqual(asUser(ID.alice, `DELETE FROM public.profiles WHERE id = '${ID.bob}' RETURNING id;`).out, []);
      assert.equal(profile(ID.bob, 'full_name'), 'Bob');
    });

    test('a user cannot insert a profile for someone else, nor a privileged one for themselves', () => {
      const other = 'c1000000-0000-4000-8000-0000000000ff';
      db.psql(`ALTER TABLE public.profiles DISABLE TRIGGER ALL; INSERT INTO auth.users (id, email) VALUES ('${other}', 'other@example.com');`);
      db.psql(`DELETE FROM public.profiles WHERE id = '${other}';`);
      assert.equal(asUser(ID.alice, `INSERT INTO public.profiles (id, email) VALUES ('${other}', 'x@example.com');`).ok, false);
      const self = asUser(other, `INSERT INTO public.profiles (id, email, role) VALUES ('${other}', 'other@example.com', 'admin');`);
      assert.equal(self.ok, false);
      assert.match(self.err, /row-level security/);
      db.psql(`ALTER TABLE public.profiles ENABLE TRIGGER ALL;`);
    });

    test('update_my_profile edits only display fields of the caller, with the same name filter', () => {
      const r = asUser(ID.bob, `SELECT role, subscription_tier, full_name FROM public.update_my_profile(p_full_name => E'\\u202EBobur  ${'b'.repeat(200)}');`);
      assert.equal(r.ok, true, r.err);
      const [role, tier, name] = r.out[0].split('|');
      assert.equal(role, 'user');
      assert.equal(tier, 'free');
      assert.equal(name.length, 80);
      assert.ok(name.startsWith('Bobur b'));
    });

    test('clean_display_text is not callable through the API', () => {
      const r = asUser(ID.alice, `SELECT public.clean_display_text('x', 5);`);
      assert.equal(r.ok, false);
      assert.match(r.err, /permission denied/);
    });
  });

  test('rollback_007.sql restores the 001 behaviour and 007 re-applies cleanly', () => {
    db.psql(fs.readFileSync(path.join(ROOT, 'docs/redesign/prod-backup/rollback_007.sql'), 'utf8'));
    assert.equal(db.psql(`SELECT count(*) FROM pg_proc WHERE proname = 'clean_display_text';`)[0], '0');
    db.psql(fs.readFileSync(path.join(ROOT, 'supabase/migrations/007_signup_profile_hardening.sql'), 'utf8'));
    const id = 'c1000000-0000-4000-8000-0000000000aa';
    assert.equal(signup(id, 'again@example.com', { full_name: 'x', telegram_id: '99' }).ok, true);
    assert.equal(profile(id, "coalesce(telegram_id::text, 'none')"), 'none');
  });
});
