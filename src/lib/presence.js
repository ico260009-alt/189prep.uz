// Online status, in two parts (see supabase/migrations/005_presence_heartbeat.sql):
//
// 1. The PUBLIC realtime presence channel `global_online` is only used to COUNT visitors.
//    Anyone with the publishable key can join it and read every payload, so each tab uses
//    a random key and publishes nothing but a timestamp: no user id, email, name, IP
//    address or user agent.
// 2. Signed-in users are recorded by the touch_presence() RPC in public.user_presence,
//    which only admins can read. That is where the admin "online users" list comes from.

export const PRESENCE_HEARTBEAT_MS = 60_000;
export const PRESENCE_ONLINE_WINDOW_MS = 2 * 60_000;

export function buildPresenceKey() {
  return `v-${Math.random().toString(36).slice(2, 12)}`;
}

export function buildPresencePayload(now = new Date()) {
  return { online_at: now.toISOString() };
}

// Calls touch_presence() now and every `intervalMs` while the tab is visible, for whoever
// is signed in at that moment (no-op for guests). Returns a function that stops it.
export function startPresenceHeartbeat(supabase, { intervalMs = PRESENCE_HEARTBEAT_MS, doc = globalThis.document } = {}) {
  let stopped = false;
  let warned = false;

  const beat = async () => {
    if (stopped || (doc && doc.visibilityState === 'hidden')) return;
    try {
      const { data } = await supabase.auth.getSession();
      if (!data?.session || stopped) return;
      const { error } = await supabase.rpc('touch_presence');
      if (error) throw error;
    } catch (err) {
      // e.g. migration 005 not applied yet. Online status is not critical: warn once.
      if (!warned) console.warn('Presence heartbeat failed:', err?.message || err);
      warned = true;
    }
  };

  const onVisible = () => { if (doc.visibilityState === 'visible') beat(); };
  const timer = setInterval(beat, intervalMs);
  doc?.addEventListener?.('visibilitychange', onVisible);
  beat();

  return () => {
    stopped = true;
    clearInterval(timer);
    doc?.removeEventListener?.('visibilitychange', onVisible);
  };
}
