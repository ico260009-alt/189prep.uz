// Regression tests for the shared subscription rule (shared/entitlements.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSubscriptionActive, PAID_TIERS, SUBSCRIPTION_TIERS } from '../../shared/entitlements.js';

const now = new Date('2026-12-17T12:00:00Z');
const future = '2027-01-01T00:00:00Z';
const past = '2026-12-01T00:00:00Z';

test('Plus and Pro are both paid tiers; the database allows free/plus/pro', () => {
  assert.deepEqual([...PAID_TIERS], ['plus', 'pro']);
  assert.deepEqual([...SUBSCRIPTION_TIERS], ['free', 'plus', 'pro']);
});

test('active Pro and Plus subscriptions', () => {
  assert.equal(isSubscriptionActive({ subscription_tier: 'pro', subscription_until: future }, now), true);
  assert.equal(isSubscriptionActive({ subscription_tier: 'plus', subscription_until: future }, now), true);
});

test('a future expiry alone is not enough: the free tier stays free (MocksView used to allow this)', () => {
  assert.equal(isSubscriptionActive({ subscription_tier: 'free', subscription_until: future }, now), false);
});

test('expired, missing expiry, unknown tier, suspended, or no profile', () => {
  assert.equal(isSubscriptionActive({ subscription_tier: 'pro', subscription_until: past }, now), false);
  assert.equal(isSubscriptionActive({ subscription_tier: 'pro', subscription_until: null }, now), false);
  assert.equal(isSubscriptionActive({ subscription_tier: 'gold', subscription_until: future }, now), false);
  assert.equal(isSubscriptionActive({ subscription_tier: 'pro', subscription_until: future, is_suspended: true }, now), false);
  assert.equal(isSubscriptionActive(null, now), false);
  assert.equal(isSubscriptionActive({ subscription_tier: 'pro', subscription_until: 'not a date' }, now), false);
});
