// Cloudflare Turnstile server-side verification for POST /api/auth/register.
//
// Two mutually exclusive modes (a Turnstile token is single-use, so it can't be verified twice):
//   - TURNSTILE_SECRET_KEY set: this server verifies the token itself and does NOT forward it.
//   - not set: the token (if any) is forwarded to Supabase Auth as captchaToken, which verifies
//     it when Authentication -> Bot and Abuse Protection -> CAPTCHA is enabled. This is the
//     recommended mode, because the same Supabase setting also protects sign-in and password
//     reset, which the browser sends straight to Supabase.
const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function isValidCaptchaTokenShape(token) {
  return typeof token === 'string' && token.length > 0 && token.length <= 4096 && /^[\w.\-:]+$/.test(token);
}

export async function verifyTurnstile(token, remoteIp, secret, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!isValidCaptchaTokenShape(token)) return false;
  const form = new URLSearchParams({ secret, response: token });
  if (remoteIp) form.set('remoteip', remoteIp);
  try {
    const res = await fetchImpl(VERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.success === true;
  } catch {
    return false;   // fail closed: a verification outage must not open registration to bots
  }
}
