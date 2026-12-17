// Renewal policy (shared/subscriptionRenewal.js): active subscriptions are extended from
// their expiry, expired or new ones start now; terms are calendar months in Tashkent time.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addCalendarMonths, renewalStart, renewalExpiry, tashkentDate, endOfTashkentDay,
} from '../../shared/subscriptionRenewal.js';
import { planExpiry } from '../../src/data/plans.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NOW = new Date('2026-12-17T09:00:00Z'); // 14:00 in Tashkent
const iso = (d) => d.toISOString();

describe('renewal start', () => {
  test('active subscription: extends from the current expiry', () => {
    const profile = { subscription_tier: 'pro', subscription_until: '2027-01-10T12:00:00Z' };
    const r = renewalExpiry(profile, 1, NOW);
    assert.equal(r.basis, 'extend_active');
    assert.equal(iso(r.startsAt), '2027-01-10T12:00:00.000Z');
    assert.equal(iso(r.newUntil), '2027-02-10T12:00:00.000Z');
  });

  test('active legacy Plus subscription is extended the same way', () => {
    const r = renewalExpiry({ subscription_tier: 'plus', subscription_until: '2027-01-10T12:00:00Z' }, 3, NOW);
    assert.equal(r.basis, 'extend_active');
    assert.equal(iso(r.newUntil), '2027-04-10T12:00:00.000Z');
  });

  test('suspended but paid-up subscription still keeps its remaining days', () => {
    const r = renewalStart({ subscription_tier: 'pro', subscription_until: '2027-01-10T12:00:00Z', is_suspended: true }, NOW);
    assert.equal(r.basis, 'extend_active');
  });

  test('expired subscription: starts when the admin processes it', () => {
    const r = renewalExpiry({ subscription_tier: 'pro', subscription_until: '2026-11-01T00:00:00Z' }, 1, NOW);
    assert.equal(r.basis, 'start_now');
    assert.equal(iso(r.startsAt), iso(NOW));
    assert.equal(iso(r.newUntil), '2027-01-17T09:00:00.000Z');
  });

  test('new subscriber (never paid): starts at activation', () => {
    for (const profile of [{ subscription_tier: 'free', subscription_until: null }, {}, null]) {
      const r = renewalExpiry(profile, 3, NOW);
      assert.equal(r.basis, 'start_now');
      assert.equal(iso(r.newUntil), '2027-03-17T09:00:00.000Z');
    }
  });

  test('a free tier with a leftover future date is not treated as active', () => {
    assert.equal(renewalStart({ subscription_tier: 'free', subscription_until: '2027-05-01T00:00:00Z' }, NOW).basis, 'start_now');
  });

  test('boundary: expiry exactly now counts as expired (same as access checks)', () => {
    assert.equal(renewalStart({ subscription_tier: 'pro', subscription_until: iso(NOW) }, NOW).basis, 'start_now');
    const oneMsLater = new Date(NOW.getTime() + 1).toISOString();
    assert.equal(renewalStart({ subscription_tier: 'pro', subscription_until: oneMsLater }, NOW).basis, 'extend_active');
  });
});

describe('calendar-month arithmetic (Tashkent time)', () => {
  test('keeps the day of month; not 30/90 days', () => {
    assert.equal(iso(addCalendarMonths('2026-02-10T09:00:00Z', 1)), '2026-03-10T09:00:00.000Z'); // 28-day month
    assert.equal(iso(addCalendarMonths('2026-07-10T09:00:00Z', 1)), '2026-08-10T09:00:00.000Z'); // 31-day month
    assert.equal(iso(addCalendarMonths('2026-11-10T09:00:00Z', 3)), '2027-02-10T09:00:00.000Z'); // over the year end
  });

  test('clamps to the last day of shorter months', () => {
    assert.equal(iso(addCalendarMonths('2026-01-31T09:00:00Z', 1)), '2026-02-28T09:00:00.000Z');
    assert.equal(iso(addCalendarMonths('2028-01-31T09:00:00Z', 1)), '2028-02-29T09:00:00.000Z'); // leap year
    assert.equal(iso(addCalendarMonths('2026-11-30T09:00:00Z', 3)), '2027-02-28T09:00:00.000Z');
    assert.equal(iso(addCalendarMonths('2026-05-31T09:00:00Z', 1)), '2026-06-30T09:00:00.000Z');
  });

  test('uses the Tashkent calendar day, not the UTC one', () => {
    // 31 Jan 21:00 UTC is already 1 Feb 02:00 in Tashkent, so +1 month is 1 Mar in Tashkent.
    assert.equal(iso(addCalendarMonths('2026-01-31T21:00:00Z', 1)), '2026-02-28T21:00:00.000Z');
    // 30 Apr 20:00 UTC = 1 May 01:00 Tashkent -> 1 Jun 01:00 Tashkent.
    assert.equal(iso(addCalendarMonths('2026-04-30T20:00:00Z', 1)), '2026-05-31T20:00:00.000Z');
  });

  test('plan expiry uses the same arithmetic', () => {
    assert.equal(iso(planExpiry('pro_monthly', new Date('2026-01-31T09:00:00Z'))), '2026-02-28T09:00:00.000Z');
    assert.equal(planExpiry('free', NOW), null);
  });

  test('date labels and manual dates are in Tashkent time', () => {
    assert.equal(tashkentDate('2026-12-31T20:00:00Z'), '2027-01-01');
    assert.equal(iso(endOfTashkentDay('2027-01-15')), '2027-01-15T18:59:59.999Z');
    assert.throws(() => endOfTashkentDay('15.01.2027'));
  });
});

describe('admin screen uses the database renewal', () => {
  const admin = fs.readFileSync(path.join(ROOT, 'src/pages/Admin/views/AdminUsers.jsx'), 'utf8');

  test('renewals call admin_renew_subscription with a request id', () => {
    assert.match(admin, /rpc\('admin_renew_subscription'/);
    assert.match(admin, /p_request_id: renewalRequestId\.current/);
  });

  test('no action is preselected and the button is disabled while saving', () => {
    assert.match(admin, /setNewPlan\(''\)/);
    assert.match(admin, /disabled=\{!newPlan \|\| isSavingPlan\}/);
  });

  test('the screen no longer writes a renewal expiry directly', () => {
    assert.doesNotMatch(admin, /setMonth\(/);
    assert.doesNotMatch(admin, /planExpiry\(/);
  });
});
