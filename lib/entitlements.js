// Server-side subscription enforcement. Never trust the client's own paywall: every
// paid endpoint must run requirePaidSubscription (or an equivalent explicit check).
import { isSubscriptionActive } from '../shared/entitlements.js';

export { isSubscriptionActive };

export async function loadProfileEntitlement(supabaseAdmin, userId) {
  const { data: profile, error } = await supabaseAdmin
    .from('profiles')
    .select('subscription_tier, subscription_until, is_suspended, role')
    .eq('id', userId)
    .single();
  if (error || !profile) return { profile: null, suspended: false, active: false };
  return { profile, suspended: !!profile.is_suspended, active: isSubscriptionActive(profile) };
}

// Express middleware: 403 unless the authenticated user (req.user, set by authMiddleware)
// has an active paid subscription. Attaches req.entitlement for later handlers.
export function requirePaidSubscription(supabaseAdmin) {
  return async (req, res, next) => {
    try {
      const ent = await loadProfileEntitlement(supabaseAdmin, req.user.id);
      req.entitlement = ent;
      if (!ent.profile || ent.suspended) {
        return res.status(403).json({ error: 'Account suspended or profile not found', code: 'account_unavailable' });
      }
      if (!ent.active) {
        return res.status(403).json({ error: 'Premium subscription required', code: 'subscription_required' });
      }
      next();
    } catch (err) {
      console.error('Entitlement check failed:', err);
      res.status(500).json({ error: 'Internal Server Error' });
    }
  };
}
