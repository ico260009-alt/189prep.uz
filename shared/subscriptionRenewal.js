// Renewal rule shared by the admin screen (preview) and the tests. The database applies the
// same rule in public.admin_renew_subscription() (supabase/migrations/006_subscription_renewals.sql),
// which is what actually changes a subscription. Keep the two in sync.
//
//   * Active paid subscription (tier pro/plus, expiry strictly after now): the new term is
//     added to the current expiry.
//   * Expired, or never subscribed: the new term starts now (when the admin processes it).
//   * Terms are calendar months in Tashkent local time (UTC+5, no daylight saving): the
//     day of month is kept and clamped to the last day of a shorter month.

import { PAID_TIERS } from './entitlements.js';

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;

function toDate(value) {
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(d.getTime())) throw new TypeError(`Invalid date: ${value}`);
  return d;
}

// Same result as Postgres `(t AT TIME ZONE 'Asia/Tashkent' + n months) AT TIME ZONE 'Asia/Tashkent'`.
export function addCalendarMonths(from, months) {
  if (!Number.isInteger(months)) throw new TypeError('months must be an integer');
  const local = new Date(toDate(from).getTime() + TASHKENT_OFFSET_MS); // read UTC fields as Tashkent wall time
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const day = Math.min(local.getUTCDate(), lastDay);
  const wall = Date.UTC(y, m, day, local.getUTCHours(), local.getUTCMinutes(),
    local.getUTCSeconds(), local.getUTCMilliseconds());
  return new Date(wall - TASHKENT_OFFSET_MS);
}

// Where a renewal starts, and why. `now` is when the admin processes it.
export function renewalStart(profile, now = new Date()) {
  const at = toDate(now);
  const until = profile?.subscription_until ? new Date(profile.subscription_until) : null;
  const active = !!until && !Number.isNaN(until.getTime())
    && PAID_TIERS.includes(profile?.subscription_tier) && until > at;
  return active
    ? { basis: 'extend_active', startsAt: until }
    : { basis: 'start_now', startsAt: at };
}

export function renewalExpiry(profile, months, now = new Date()) {
  const { basis, startsAt } = renewalStart(profile, now);
  return { basis, startsAt, newUntil: addCalendarMonths(startsAt, months) };
}

// yyyy-mm-dd of a moment, in Tashkent (for date inputs and labels).
export function tashkentDate(value) {
  if (!value) return '';
  return new Date(toDate(value).getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
}

// A manually entered expiry date means "valid through the end of that day in Tashkent".
export function endOfTashkentDay(yyyyMmDd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd || '')) throw new TypeError('Expected yyyy-mm-dd');
  return new Date(`${yyyyMmDd}T23:59:59.999+05:00`);
}
