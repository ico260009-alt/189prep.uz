// Client-side paywall check. Uses the same rule as the server and the database
// (shared/entitlements.js); the UI check is for display only - the API and database
// enforce access independently.
export { isSubscriptionActive, PAID_TIERS, SUBSCRIPTION_TIERS } from '../../shared/entitlements.js';
