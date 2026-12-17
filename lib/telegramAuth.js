// Verification of Telegram Login Widget payloads.
// https://core.telegram.org/widgets/login#checking-authorization
import crypto from 'crypto';

const MAX_AGE_SECONDS = 86400;   // reject logins older than 24h (replay window)
const MAX_FUTURE_SKEW = 300;     // tolerate 5 minutes of clock skew

export function buildDataCheckString(payload) {
  return Object.keys(payload)
    .filter((key) => key !== 'hash' && payload[key] !== undefined && payload[key] !== null)
    .sort()
    .map((key) => `${key}=${payload[key]}`)
    .join('\n');
}

export function computeTelegramHash(payload, botToken) {
  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  return crypto.createHmac('sha256', secretKey).update(buildDataCheckString(payload)).digest('hex');
}

// Returns { ok: true } or { ok: false, reason } where reason is one of
// 'missing_fields' | 'invalid_payload' | 'invalid_signature' | 'expired_auth'.
export function verifyTelegramPayload(payload, botToken, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, reason: 'invalid_payload' };
  const { id, auth_date, hash } = payload;
  if (!id || !hash || !auth_date) return { ok: false, reason: 'missing_fields' };

  for (const value of Object.values(payload)) {
    const t = typeof value;
    if (value !== null && value !== undefined && t !== 'string' && t !== 'number') {
      return { ok: false, reason: 'invalid_payload' };
    }
  }
  if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/i.test(hash)) return { ok: false, reason: 'invalid_signature' };

  const expected = Buffer.from(computeTelegramHash(payload, botToken), 'hex');
  const received = Buffer.from(hash.toLowerCase(), 'hex');
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) {
    return { ok: false, reason: 'invalid_signature' };
  }

  const authDate = Number(auth_date);
  if (!Number.isFinite(authDate)) return { ok: false, reason: 'invalid_payload' };
  if (nowSeconds - authDate > MAX_AGE_SECONDS || authDate - nowSeconds > MAX_FUTURE_SKEW) {
    return { ok: false, reason: 'expired_auth' };
  }
  return { ok: true };
}
