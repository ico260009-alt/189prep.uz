// What this browser publishes on the public `global_online` realtime presence channel.
// Anyone with the publishable key can join that channel and read these payloads, so they
// must never contain personal data (email, name, IP address, user agent, ...).

export function buildPresenceKey(session) {
  return session?.user?.id || `guest-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildPresencePayload(session, now = new Date()) {
  return {
    online_at: now.toISOString(),
    user_id: session?.user?.id || null,   // null for guests
  };
}
