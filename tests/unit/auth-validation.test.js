// Unit tests for the shared registration rules (shared/authValidation.js), the redirect
// guards, Turnstile verification and the auth error-message mapping used by the UI.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  validateName, validateEmail, validatePassword, validateRegistration, passwordScore,
  normalizeEmail, normalizeName, pickRedirectOrigin, safeInternalPath,
} from '../../shared/authValidation.js';
import { verifyTurnstile } from '../../lib/turnstile.js';
import { authMessage, supabaseErrorCode } from '../../src/pages/AuthPage/authMessages.js';

describe('names', () => {
  test('accepts Uzbek Latin, Cyrillic and apostrophe forms', () => {
    for (const n of ['Ali Valiyev', 'O‘g‘iloy Xo‘jayeva', "G'ayrat O'rinov", 'Шахзода Каримова', 'Jean-Luc', 'Oʻktam']) {
      assert.equal(validateName(n), null, n);
    }
  });
  test('rejects empty, markup, digits-first, control and invisible characters', () => {
    assert.equal(validateName(''), 'name_required');
    assert.equal(validateName(null), 'name_required');
    assert.equal(validateName('A'), 'name_too_short');
    assert.equal(validateName('<b>Ali</b>'), 'name_invalid');
    assert.equal(validateName('1Ali'), 'name_invalid');
    assert.equal(validateName('Ali\u200BVali'), 'name_invalid');   // zero-width space
    assert.equal(validateName('Ali\u202EVali'), 'name_invalid');   // RTL override
    assert.equal(validateName('Ali\nVali'), 'name_invalid');
    assert.equal(validateName('A'.repeat(81)), 'name_too_long');
  });
  test('normalises Unicode (NFC) and whitespace', () => {
    assert.equal(normalizeName('  Ali\u0301  Vali '), 'Alí Vali');
  });
});

describe('e-mail addresses', () => {
  test('valid addresses', () => {
    for (const e of ['a@b.uz', 'first.last+tag@sub.example.com', 'ALI@GMAIL.COM']) assert.equal(validateEmail(e), null, e);
    assert.equal(normalizeEmail('  ALI@Gmail.com '), 'ali@gmail.com');
  });
  test('invalid, homograph, reserved and oversize addresses', () => {
    const bad = {
      'plain': 'email_invalid', 'a@b': 'email_invalid', 'a@@b.com': 'email_invalid', '.a@b.com': 'email_invalid',
      'a..b@c.com': 'email_invalid', 'a@-b.com': 'email_invalid', 'gаmil@example.com': 'email_invalid' /* Cyrillic а */,
      'a b@c.com': 'email_invalid', 'a@b.c': 'email_invalid', [`${'a'.repeat(65)}@b.com`]: 'email_invalid',
      'tg_1@t.me': 'email_reserved', 'x@sub.t.me': 'email_reserved', '': 'email_required',
      [`a@${'b'.repeat(250)}.com`]: 'email_too_long',
    };
    for (const [e, code] of Object.entries(bad)) assert.equal(validateEmail(e), code, e);
  });
});

describe('passwords', () => {
  test('policy', () => {
    assert.equal(validatePassword(''), 'password_required');
    assert.equal(validatePassword('Ab1defg'), 'password_too_short');
    assert.equal(validatePassword('abcdefgh'), 'password_needs_mix');
    assert.equal(validatePassword('12345678'), 'password_needs_mix');
    assert.equal(validatePassword('Password123'), 'password_common');
    assert.equal(validatePassword('aaaaaaaa1'), null);
    assert.equal(validatePassword('Tab\tbed12'), 'password_invalid');
    assert.equal(validatePassword(`a1${'x'.repeat(71)}`), 'password_too_long');      // 73 bytes
    assert.equal(validatePassword(`a1${'x'.repeat(70)}`), null);                      // 72 bytes
    assert.equal(validatePassword(`ш1${'ш'.repeat(35)}`), 'password_too_long');        // 37 chars, 73 bytes
    assert.equal(validatePassword('Kamola2026!', { name: 'Kamola Ergasheva' }), 'password_contains_personal');
    assert.equal(validatePassword('jasur.b-2026', { email: 'jasur.b@example.com' }), 'password_contains_personal');
    assert.equal(validatePassword('Kitob-Daftar-2026', { email: 'dilnoza@example.com', name: 'Dilnoza' }), null);
  });
  test('strength meter', () => {
    assert.equal(passwordScore(''), 0);
    assert.equal(passwordScore('password'), 0);
    assert.ok(passwordScore('abcdefg1') >= 1);
    assert.ok(passwordScore('Kitob-Daftar-2026') >= 3);
    assert.ok(passwordScore('Kitob-Daftar-2026') > passwordScore('kitobdaftar1'));
  });
});

describe('full registration payload', () => {
  const good = { fullName: 'Ali Valiyev', email: 'Ali@Example.com', password: 'Qalam-2026-uz', confirmPassword: 'Qalam-2026-uz', acceptTerms: true, acceptPrivacy: true };
  test('valid payload yields only normalised, whitelisted fields', () => {
    const r = validateRegistration({ ...good, role: 'admin' });
    assert.equal(r.ok, true);
    assert.deepEqual(r.value, { fullName: 'Ali Valiyev', email: 'ali@example.com', password: 'Qalam-2026-uz' });
  });
  test('non-object input and non-boolean consents fail', () => {
    assert.equal(validateRegistration(null).ok, false);
    assert.equal(validateRegistration('x').ok, false);
    assert.equal(validateRegistration({ ...good, acceptTerms: 1 }).errors.acceptTerms, 'terms_required');
    assert.equal(validateRegistration({ ...good, confirmPassword: 'other' }).errors.confirmPassword, 'password_mismatch');
  });
});

describe('redirect guards', () => {
  test('pickRedirectOrigin uses only an allowlisted bare origin', () => {
    const allowed = ['https://189prep.uz'];
    assert.equal(pickRedirectOrigin('https://189prep.uz', { allowed }), 'https://189prep.uz');
    for (const o of ['https://evil.example', 'https://189prep.uz/path', 'https://user@189prep.uz', 'javascript:alert(1)', '', null, 'https://189prep.uz.evil.io']) {
      assert.equal(pickRedirectOrigin(o, { allowed, fallback: 'https://fallback.uz' }), 'https://fallback.uz', String(o));
    }
  });
  test('safeInternalPath only follows same-site paths', () => {
    assert.equal(safeInternalPath('/mocks'), '/mocks');
    assert.equal(safeInternalPath('/exam/results?x=1'), '/exam/results?x=1');
    for (const p of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/login', '/register', '', undefined, '/\nx']) {
      assert.equal(safeInternalPath(p), '/dashboard', String(p));
    }
  });
});

describe('turnstile verification', () => {
  const ok = async () => new Response(JSON.stringify({ success: true }));
  test('valid token passes; bad shape, failure and outage fail closed', async () => {
    assert.equal(await verifyTurnstile('tok.1', '1.2.3.4', 's', { fetchImpl: ok }), true);
    assert.equal(await verifyTurnstile('', '1.2.3.4', 's', { fetchImpl: ok }), false);
    assert.equal(await verifyTurnstile('bad token<script>', null, 's', { fetchImpl: ok }), false);
    assert.equal(await verifyTurnstile('tok', null, 's', { fetchImpl: async () => new Response(JSON.stringify({ success: false })) }), false);
    assert.equal(await verifyTurnstile('tok', null, 's', { fetchImpl: async () => { throw new Error('down'); } }), false);
    assert.equal(await verifyTurnstile('tok', null, 's', { fetchImpl: async () => new Response('x', { status: 500 }) }), false);
  });
});

describe('auth messages shown to users', () => {
  test('Supabase errors map to fixed codes; raw messages are never returned', () => {
    assert.equal(supabaseErrorCode({ code: 'invalid_credentials', message: 'Invalid login credentials' }), 'invalid_credentials');
    assert.equal(supabaseErrorCode({ message: 'Invalid login credentials' }), 'invalid_credentials');
    assert.equal(supabaseErrorCode({ code: 'email_not_confirmed' }), 'email_not_confirmed');
    assert.equal(supabaseErrorCode({ status: 429, code: 'over_request_rate_limit' }), 'rate_limited');
    assert.equal(supabaseErrorCode({ name: 'AuthSessionMissingError' }), 'session_missing');
    assert.equal(supabaseErrorCode({ code: 'unexpected_failure', message: 'pq: relation does not exist' }), 'generic');
    assert.equal(supabaseErrorCode(null), null);
  });
  test('wrong password and unknown e-mail produce the identical message (no enumeration)', () => {
    // Supabase answers both with invalid_credentials; the UI has one message for it.
    assert.equal(authMessage(supabaseErrorCode({ code: 'invalid_credentials' }), 'uz'), 'Email yoki parol noto‘g‘ri.');
  });
  test('every validation code has Uzbek and Russian text', () => {
    const src = fs.readFileSync(new URL('../../shared/authValidation.js', import.meta.url), 'utf8');
    const codes = new Set([...src.matchAll(/return '([a-z_]+)'/g), ...src.matchAll(/= '([a-z_]+_required|password_mismatch)'/g)].map((m) => m[1]));
    for (const code of codes) {
      for (const lang of ['uz', 'ru']) assert.notEqual(authMessage(code, lang), authMessage('generic', lang), `${code}/${lang}`);
    }
  });
});

describe('client-side auth hygiene (source checks)', () => {
  const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  test('auth pages never render raw error messages from Supabase or the server', () => {
    for (const f of ['src/pages/AuthPage/AuthPage.jsx', 'src/pages/AuthPage/RegisterPage.jsx', 'src/pages/AuthPage/ResetPasswordView.jsx']) {
      assert.doesNotMatch(read(f), /set(Error|FormError)\(\s*err(or)?\.message/, f);
      assert.doesNotMatch(read(f), /console\.(log|error)\([^)]*password/i, f);
    }
  });
  test('the service-role key is never referenced from browser code', () => {
    const walk = (dir) => fs.readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true })
      .flatMap((d) => (d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]));
    for (const f of walk('src').filter((x) => /\.(jsx?|ts)$/.test(x))) {
      assert.doesNotMatch(read(f), /SUPABASE_SECRET_KEY|service_role|SERVICE_ROLE/, f);
    }
  });
  test('/register is a guest-only route and the login redirect is sanitised', () => {
    const app = read('src/App.jsx');
    assert.match(app, /path="\/register"\s+element=\{\s*<GuestRoute/);
    assert.match(app, /safeInternalPath\(location\.state\?\.from\?\.pathname/);
  });
});
