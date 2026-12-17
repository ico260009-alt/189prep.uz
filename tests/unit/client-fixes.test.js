// Regression tests for client-side fixes: profile saving, presence privacy, payment copy,
// and the shared paywall rule being used by every paywalled view.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProfileRpcArgs, profileFieldsFromSave, describeProfileSaveError } from '../../src/lib/profileForm.js';
import { buildPresenceKey, buildPresencePayload } from '../../src/lib/presence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
function walk(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(jsx?|ts)$/.test(e.name) ? [path.join(dir, e.name)] : []);
}

describe('profile save (audit: Profile save always shows an error)', () => {
  test('ProfileView no longer calls the undefined onUpdateProfile', () => {
    const src = read('src/pages/Workspace/views/ProfileView.jsx');
    assert.doesNotMatch(src, /\bonUpdateProfile\b/);
    assert.match(src, /onProfileUpdated\?\.\(/);
  });

  test('the callback is wired App -> WorkspaceLayout -> ProfileView', () => {
    assert.match(read('src/App.jsx'), /onProfileUpdated=\{handleProfileUpdated\}/);
    assert.match(read('src/pages/Workspace/WorkspaceLayout.jsx'), /<ProfileView[^>]*onProfileUpdated=\{onProfileUpdated\}/);
  });

  test('RPC arguments are cleaned to match update_my_profile validation', () => {
    assert.deepEqual(buildProfileRpcArgs({ fullName: '  Ali  ', phone: '+998 90-123-45-67', targetScore: '189', targetUniversity: ' TATU ', examDate: '2027-06-01T09:00' }), {
      p_full_name: 'Ali', p_phone: '+998901234567', p_target_score: '189', p_target_university: 'TATU', p_exam_date: '2027-06-01T09:00',
    });
    assert.equal(buildProfileRpcArgs({ phone: '+' }).p_phone, null);
    assert.equal(buildProfileRpcArgs({ fullName: '   ' }).p_full_name, null);
  });

  test('app state is refreshed from the saved row', () => {
    const args = buildProfileRpcArgs({ fullName: 'Typed', phone: '' });
    assert.equal(profileFieldsFromSave({ full_name: 'Saved' }, args).full_name, 'Saved');
    assert.equal(profileFieldsFromSave(null, args).full_name, 'Typed');
  });

  test('database errors become clear messages', () => {
    assert.match(describeProfileSaveError({ message: 'Invalid phone number format' }, 'uz'), /Telefon raqam formati/);
    assert.match(describeProfileSaveError({ message: 'Invalid phone number format' }, 'ru'), /Неверный формат/);
    assert.match(describeProfileSaveError({ message: 'boom' }, 'uz'), /Xatolik yuz berdi: boom/);
    assert.match(describeProfileSaveError(null, 'ru'), /Произошла ошибка/);
  });
});

describe('presence privacy (audit A2)', () => {
  test('the public presence payload contains no personal data', () => {
    const session = { user: { id: 'u1', email: 'a@b.c', user_metadata: { full_name: 'A B' } } };
    const payload = buildPresencePayload(session, new Date('2026-01-01T00:00:00Z'));
    assert.deepEqual(Object.keys(payload).sort(), ['online_at', 'user_id']);
    assert.equal(payload.user_id, 'u1');
    assert.equal(buildPresencePayload(null).user_id, null);
  });

  test('guest presence keys are random, not identifying', () => {
    assert.match(buildPresenceKey(null), /^guest-[a-z0-9]+$/);
    assert.equal(buildPresenceKey({ user: { id: 'u1' } }), 'u1');
  });

  test('App no longer looks up the visitor IP or broadcasts email / user agent', () => {
    const app = read('src/App.jsx');
    assert.doesNotMatch(app, /api\.ipify\.org/);
    assert.doesNotMatch(app, /navigator\.userAgent/);
    assert.match(app, /globalChannel\.track\(buildPresencePayload\(session\)\)/);
  });
});

describe('payment descriptions (phase 3, item 12)', () => {
  const CLAIMS = [/\bPayme\b/i, /\bUzum\b/i, /Click tizim/i, /через[^"']*Click/i, /avtomatik faollash/i, /активируются автоматически/i, /1 daqiqada onlayn/i, /онлайн за 1 минуту/i];
  // The public offer (legal document) still describes Click/Payme; changing a legal text
  // needs the owner's approval - see docs/redesign/audit.md. Any NEW claim fails this test.
  const PENDING_LEGAL_REVIEW = new Set([path.join('src', 'pages', 'LegalPage', 'LegalPage.jsx')]);

  test('no page claims an online payment integration or automatic activation', () => {
    const offenders = [];
    for (const file of walk('src')) {
      if (PENDING_LEGAL_REVIEW.has(file)) continue;
      const src = read(file);
      for (const re of CLAIMS) if (re.test(src)) offenders.push(`${file}: ${re}`);
    }
    assert.deepEqual(offenders, []);
  });

  test('paid plans still lead to the manual Telegram purchase path', () => {
    assert.match(read('src/pages/Workspace/views/PricingView.jsx'), /href="https:\/\/t\.me\/maxmuraliyev"/);
  });
});

describe('paywall rule is shared', () => {
  test('every paywalled view uses isSubscriptionActive (no hand-written variants)', () => {
    for (const f of ['MocksView', 'AiTutorView', 'EssayReviewView', 'ProgressView']) {
      const src = read(`src/pages/Workspace/views/${f}.jsx`);
      assert.match(src, /isSubscriptionActive\(user/, f);
      assert.doesNotMatch(src, /subscription_until\) > /, f);
    }
  });
});

describe('Telegram widget configuration', () => {
  test('vercel.json CSP allows the widget script and its OAuth iframe', () => {
    const cfg = JSON.parse(read('vercel.json'));
    const csp = cfg.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
    assert.match(csp, /script-src[^;]*https:\/\/telegram\.org/);
    assert.match(csp, /frame-src[^;]*https:\/\/oauth\.telegram\.org/);
  });

  test('the widget loads from telegram.org and posts to /api/auth/telegram', () => {
    assert.match(read('src/components/auth/TelegramLoginWidget.jsx'), /https:\/\/telegram\.org\/js\/telegram-widget\.js/);
    assert.match(read('src/pages/AuthPage/AuthPage.jsx'), /fetch\('\/api\/auth\/telegram'/);
  });
});
