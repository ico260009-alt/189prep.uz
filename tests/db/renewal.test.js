// Database tests for migration 006: admin_renew_subscription() and the renewal ledger.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PG_BIN, startPostgres, applyMigrations } from './pg.js';
import { addCalendarMonths } from '../../shared/subscriptionRenewal.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const U = {
  admin: 'a0000000-0000-4000-8000-000000000001',
  active: 'a0000000-0000-4000-8000-000000000002',
  expired: 'a0000000-0000-4000-8000-000000000003',
  fresh: 'a0000000-0000-4000-8000-000000000004',
  legacy: 'a0000000-0000-4000-8000-000000000005',
  student: 'a0000000-0000-4000-8000-000000000006',
  dupe: 'a0000000-0000-4000-8000-000000000007',
};
const R = (n) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let db;
const asAdmin = (sql) => db.tryPsql(sql, { role: 'authenticated', uid: U.admin });
const renew = (user, months, req, allowRecent = false) =>
  asAdmin(`SET TIME ZONE 'UTC'; SELECT basis || '|' || new_until FROM public.admin_renew_subscription('${user}', ${months}, '${req}', ${allowRecent});`);
const profile = (user) => db.psql(`SET TIME ZONE 'UTC'; SELECT subscription_tier || '|' || coalesce(subscription_until::text, '') FROM public.profiles WHERE id = '${user}';`)[0];
const epoch = (sql) => Number(db.psql(`SELECT extract(epoch FROM (${sql}))::numeric * 1000;`)[0]);

describe('admin_renew_subscription() (migration 006)', { skip }, () => {
  before(() => {
    db = startPostgres();
    applyMigrations(db);
    db.psql(`
      SET TIME ZONE 'UTC';
      INSERT INTO auth.users (id, email) VALUES ${Object.entries(U).map(([k, id]) => `('${id}', '${k}@example.com')`).join(',')};
      UPDATE public.profiles SET role = 'admin' WHERE id = '${U.admin}';
      UPDATE public.profiles SET subscription_tier = 'pro',  subscription_until = '2099-01-31 10:00:00+00' WHERE id = '${U.active}';
      UPDATE public.profiles SET subscription_tier = 'pro',  subscription_until = now() - interval '3 days' WHERE id = '${U.expired}';
      UPDATE public.profiles SET subscription_tier = 'plus', subscription_until = '2099-05-15 10:00:00+00' WHERE id = '${U.legacy}';`);
  });
  after(() => db && db.stop());

  test('active subscription: extended from the current expiry (calendar month, clamped)', () => {
    const r = renew(U.active, 1, R(1));
    assert.equal(r.ok, true, r.err);
    assert.match(r.out[0], /^extend_active\|2099-02-28 10:00:00/);
    assert.match(profile(U.active), /^pro\|2099-02-28 10:00:00/);
  });

  test('expired subscription: new term starts when processed', () => {
    const r = renew(U.expired, 3, R(2));
    assert.equal(r.ok, true, r.err);
    assert.match(r.out[0], /^start_now\|/);
    const [startsAt, newUntil] = db.psql(`SELECT extract(epoch FROM starts_at) * 1000 || '|' || extract(epoch FROM new_until) * 1000 FROM public.subscription_renewals WHERE request_id = '${R(2)}';`)[0].split('|').map(Number);
    assert.ok(Math.abs(startsAt - Date.now()) < 60_000, 'starts now');
    assert.ok(Math.abs(newUntil - addCalendarMonths(new Date(startsAt), 3).getTime()) < 1, 'SQL and JS agree (to the millisecond)');
  });

  test('new subscriber: starts at activation', () => {
    const r = renew(U.fresh, 1, R(3));
    assert.equal(r.ok, true, r.err);
    assert.match(r.out[0], /^start_now\|/);
    assert.match(profile(U.fresh), /^pro\|/);
  });

  test('legacy Plus is extended from its expiry and becomes Pro', () => {
    const r = renew(U.legacy, 3, R(4));
    assert.equal(r.ok, true, r.err);
    assert.match(profile(U.legacy), /^pro\|2099-08-15 10:00:00/);
  });

  test('the same request id twice (double click, retry) extends only once', () => {
    const first = renew(U.dupe, 1, R(5));
    const before = profile(U.dupe);
    const again = renew(U.dupe, 1, R(5));
    assert.equal(again.ok, true, again.err);
    assert.deepEqual(again.out, first.out);
    assert.equal(profile(U.dupe), before);
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.subscription_renewals WHERE user_id = '${U.dupe}';`), ['1']);
  });

  test('a request id cannot be reused for another user or length', () => {
    assert.equal(renew(U.fresh, 1, R(5)).ok, false);
    assert.equal(renew(U.dupe, 3, R(5)).ok, false);
  });

  test('a second renewal within 10 minutes needs explicit confirmation', () => {
    const blocked = renew(U.dupe, 1, R(6));
    assert.equal(blocked.ok, false);
    assert.match(blocked.err, /recent_renewal/);
    const confirmed = renew(U.dupe, 1, R(6), true);
    assert.equal(confirmed.ok, true, confirmed.err);
    assert.match(confirmed.out[0], /^extend_active\|/, 'the confirmed renewal stacks on the first');
    assert.deepEqual(db.psql(`SELECT count(*) FROM public.subscription_renewals WHERE user_id = '${U.dupe}';`), ['2']);
  });

  test('only 1- or 3-month terms are accepted', () => {
    assert.equal(renew(U.fresh, 2, R(7)).ok, false);
    assert.equal(renew(U.fresh, 0, R(8)).ok, false);
  });

  test('students cannot renew themselves or read the ledger', () => {
    const self = db.tryPsql(`SELECT public.admin_renew_subscription('${U.student}', 3, '${R(9)}');`, { role: 'authenticated', uid: U.student });
    assert.equal(self.ok, false);
    assert.match(profile(U.student), /^free\|$/);
    const read = db.tryPsql('SELECT count(*) FROM public.subscription_renewals;', { role: 'authenticated', uid: U.student });
    assert.deepEqual(read.out, ['0']);
    const write = db.tryPsql(`INSERT INTO public.subscription_renewals (request_id, user_id, months, basis, starts_at, new_until) VALUES ('${R(10)}', '${U.student}', 1, 'start_now', now(), now() + interval '1 month');`, { role: 'authenticated', uid: U.student });
    assert.equal(write.ok, false);
    assert.equal(db.tryPsql(`SELECT public.admin_renew_subscription('${U.student}', 1, '${R(11)}');`, { role: 'anon' }).ok, false);
  });

  test('calendar arithmetic in SQL matches the JS helper, including Tashkent day boundaries', () => {
    for (const [from, months] of [
      ['2026-01-31T09:00:00Z', 1], ['2028-01-31T09:00:00Z', 1], ['2026-11-30T09:00:00Z', 3],
      ['2026-01-31T21:00:00Z', 1], ['2026-04-30T20:00:00Z', 1], ['2026-12-31T19:30:00Z', 3],
    ]) {
      assert.equal(epoch(`SELECT public.add_subscription_months('${from}'::timestamptz, ${months})`),
        addCalendarMonths(from, months).getTime(), `${from} + ${months}`);
    }
  });

  test('result does not depend on the session time zone', () => {
    const a = db.psql(`SET TIME ZONE 'UTC'; SELECT extract(epoch FROM public.add_subscription_months('2026-01-31T21:00:00Z', 1));`).pop();
    const b = db.psql(`SET TIME ZONE 'America/New_York'; SELECT extract(epoch FROM public.add_subscription_months('2026-01-31T21:00:00Z', 1));`).pop();
    assert.equal(a, b);
  });
});
