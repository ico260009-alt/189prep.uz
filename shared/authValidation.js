// Registration and password rules, shared by the browser (src/pages/AuthPage) and the
// server (POST /api/auth/register in server.js). The browser check is for feedback only:
// the server runs the same functions again and never trusts the client's verdict.
//
// Every validator returns an error *code* (or null), never a message, so the same rule
// can be shown in Uzbek or Russian by the UI and returned as a stable code by the API.

export const NAME_MIN = 2;
export const NAME_MAX = 80;
export const EMAIL_MAX = 254;            // RFC 5321 path limit
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX_BYTES = 72;    // bcrypt (Supabase Auth) ignores everything after 72 bytes

// Addresses on these domains are minted by the server for Telegram users
// (tg_<telegram id>@t.me, see server.js). Nobody may register one by hand: an account
// squatting tg_<id>@t.me would block that Telegram user's first login.
export const RESERVED_EMAIL_DOMAINS = ['t.me'];

// Control characters, zero-width characters, bidi overrides/isolates and other invisible
// format characters. They have no place in a name or an e-mail address and are the usual
// tools for spoofed display names.
const INVISIBLE_RE = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
// Letters (any script, incl. Cyrillic and Uzbek Latin), combining marks, spaces and the
// punctuation real names use: apostrophes (o‘, g‘, ʼ), hyphen, dot.
const NAME_RE = /^[\p{L}\p{M}][\p{L}\p{M} .'’‘ʻʼ`-]*$/u;
// Deliberately conservative: ASCII local part and domain, one @, a dotted domain with a
// 2+ letter TLD. Internationalised addresses are rejected (homograph risk, and Supabase's
// mailer does not support SMTPUTF8 anyway).
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

// The most common passwords seen in breaches (plus local favourites). Short on purpose:
// Supabase's leaked-password protection (HaveIBeenPwned) is the real check where enabled.
const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', '12345678910', '87654321', '11111111', '00000000',
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'qwerty123', 'qwertyuiop',
  'qwerty12', 'qwerty1234', 'iloveyou', 'abc12345', 'abcd1234', '1q2w3e4r', '1q2w3e4r5t',
  'aa123456', 'asdfghjk', 'asdf1234', 'zxcvbnm1', 'letmein1', 'welcome1', 'admin123',
  'sunshine', 'football', 'baseball', 'princess', 'dragon12', 'monkey12', 'q1w2e3r4',
  '189prep1', '189prep123', 'uzbekistan', 'toshkent', 'tashkent', 'parol123', 'parol1234',
]);

const utf8Length = (s) => new TextEncoder().encode(s).length;

export function normalizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ');
}

export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function validateName(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return 'name_required';
  if (INVISIBLE_RE.test(raw.replace(/[ \t]/g, ''))) return 'name_invalid';
  const name = normalizeName(raw);
  if ([...name].length < NAME_MIN) return 'name_too_short';
  if ([...name].length > NAME_MAX) return 'name_too_long';
  if (!NAME_RE.test(name)) return 'name_invalid';
  return null;
}

export function validateEmail(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return 'email_required';
  const email = normalizeEmail(raw);
  if (email.length > EMAIL_MAX) return 'email_too_long';
  if (INVISIBLE_RE.test(email) || !EMAIL_RE.test(email)) return 'email_invalid';
  const [local, domain] = email.split('@');
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return 'email_invalid';
  if (RESERVED_EMAIL_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return 'email_reserved';
  return null;
}

/**
 * Password strength, 0-4, for the meter only. Acceptance is decided by validatePassword.
 */
export function passwordScore(password) {
  if (typeof password !== 'string' || !password) return 0;
  let classes = 0;
  if (/[a-z]/.test(password) || /\p{Ll}/u.test(password)) classes++;
  if (/[A-Z]/.test(password) || /\p{Lu}/u.test(password)) classes++;
  if (/\d/.test(password)) classes++;
  if (/[^\p{L}\d]/u.test(password)) classes++;
  const len = [...password].length;
  let score = 0;
  if (len >= PASSWORD_MIN) score++;
  if (len >= 12) score++;
  if (classes >= 3) score++;
  if (len >= 16 || (len >= 12 && classes === 4)) score++;
  if (COMMON_PASSWORDS.has(password.toLowerCase()) || /^(.)\1+$/.test(password)) score = 0;
  return Math.min(score, 4);
}

/**
 * @param {string} password
 * @param {{ email?: string, name?: string }} [context] values the password must not contain
 * @returns {string|null} error code
 */
export function validatePassword(password, context = {}) {
  if (typeof password !== 'string' || password.length === 0) return 'password_required';
  if ([...password].length < PASSWORD_MIN) return 'password_too_short';
  if (utf8Length(password) > PASSWORD_MAX_BYTES) return 'password_too_long';
  if (/[\p{Cc}]/u.test(password)) return 'password_invalid';
  if (!/\p{L}/u.test(password) || !/\d/.test(password)) return 'password_needs_mix';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || /^(.)\1+$/.test(password)) return 'password_common';
  const local = normalizeEmail(context.email || '').split('@')[0];
  if (local && local.length >= 4 && lower.includes(local)) return 'password_contains_personal';
  const firstName = normalizeName(context.name || '').toLowerCase().split(' ')[0];
  if (firstName && firstName.length >= 4 && lower.includes(firstName)) return 'password_contains_personal';
  return null;
}

/**
 * Full registration payload check. Returns { ok, errors, value } where errors maps a field
 * name to an error code and value holds the normalised fields that are safe to use.
 */
export function validateRegistration(input) {
  const body = input && typeof input === 'object' ? input : {};
  const errors = {};

  const nameErr = validateName(body.fullName);
  if (nameErr) errors.fullName = nameErr;
  const emailErr = validateEmail(body.email);
  if (emailErr) errors.email = emailErr;
  const pwErr = validatePassword(body.password, { email: body.email, name: body.fullName });
  if (pwErr) errors.password = pwErr;
  if (typeof body.confirmPassword !== 'string' || body.confirmPassword.length === 0) errors.confirmPassword = 'confirm_required';
  else if (body.confirmPassword !== body.password) errors.confirmPassword = 'password_mismatch';
  if (body.acceptTerms !== true) errors.acceptTerms = 'terms_required';
  if (body.acceptPrivacy !== true) errors.acceptPrivacy = 'privacy_required';

  const ok = Object.keys(errors).length === 0;
  return {
    ok,
    errors,
    value: ok ? { fullName: normalizeName(body.fullName), email: normalizeEmail(body.email), password: body.password } : null,
  };
}

/**
 * Picks the public origin used in e-mail links (confirmation, password reset). Only an
 * origin on the allowlist is ever used; anything else falls back to the canonical site,
 * so a forged Origin header can't make Supabase mail out links to an attacker's host.
 */
export function pickRedirectOrigin(origin, { allowed = [], fallback = 'https://189prep.uz' } = {}) {
  if (typeof origin !== 'string') return fallback;
  let url;
  try { url = new URL(origin); } catch { return fallback; }
  const clean = `${url.protocol}//${url.host}`;
  if (clean !== origin.replace(/\/$/, '')) return fallback;   // no path, query, credentials
  return allowed.includes(clean) ? clean : fallback;
}

/**
 * Internal-only redirect target after login: a same-site path, never a URL.
 * Rejects protocol-relative (//evil), backslash tricks (/\evil) and schemes.
 */
export function safeInternalPath(path, fallback = '/dashboard') {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return fallback;
  if (/[\p{Cc}]/u.test(path)) return fallback;
  if (/^\/(login|register|reset-password)(\/|$|\?)/.test(path)) return fallback;
  return path;
}
