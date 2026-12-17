// Single source of truth for "does this profile have an active paid subscription?".
// Imported by the Express server (lib/entitlements.js) and by the React client
// (src/lib/entitlements.js). The database has the same rule in
// public.has_active_subscription() (supabase/migrations/003_security_entitlements.sql).
// Keep all three in sync.

// Tiers allowed by profiles.subscription_tier (CHECK constraint, migration 003).
export const SUBSCRIPTION_TIERS = Object.freeze(['free', 'plus', 'pro']);

// Paid tiers. Plus and Pro currently unlock exactly the same features: no per-feature
// tier differences are implemented anywhere in the app.
export const PAID_TIERS = Object.freeze(['plus', 'pro']);

export function isSubscriptionActive(profile, now = new Date()) {
  if (!profile || profile.is_suspended) return false;
  if (!PAID_TIERS.includes(profile.subscription_tier)) return false;
  if (!profile.subscription_until) return false;
  const until = new Date(profile.subscription_until);
  return !Number.isNaN(until.getTime()) && until > now;
}
