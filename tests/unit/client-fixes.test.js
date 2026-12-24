// Regression tests for client-side fixes: profile saving, presence privacy, payment copy,
// and the shared paywall rule being used by every paywalled view.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProfileRpcArgs, profileFieldsFromSave, describeProfileSaveError } from '../../src/lib/profileForm.js';
import { PLANS, getPlanCards, planExpiry, tierLabel } from '../../src/data/plans.js';
import { isSubscriptionActive } from '../../shared/entitlements.js';
import { TRANSLATIONS } from '../../src/data/translations.js';
import { buildPresenceKey, buildPresencePayload, startPresenceHeartbeat } from '../../src/lib/presence.js';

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

describe('presence privacy (audit A2; migration 005)', () => {
  test('the public presence payload is only a timestamp', () => {
    const payload = buildPresencePayload(new Date('2026-01-01T00:00:00Z'));
    assert.deepEqual(payload, { online_at: '2026-01-01T00:00:00.000Z' });
  });

  test('presence keys are random for everyone, signed in or not', () => {
    const a = buildPresenceKey();
    const b = buildPresenceKey();
    assert.match(a, /^v-[a-z0-9]+$/);
    assert.notEqual(a, b);
  });

  test('App publishes no user id, IP, email or user agent on the public channel', () => {
    const app = read('src/App.jsx');
    assert.doesNotMatch(app, /api\.ipify\.org/);
    assert.doesNotMatch(app, /navigator\.userAgent/);
    assert.match(app, /globalChannel\.track\(buildPresencePayload\(\)\)/);
    assert.match(app, /buildPresenceKey\(\)/);
    assert.match(app, /startPresenceHeartbeat\(supabase\)/);
  });

  test('the admin online list reads the admin-only table, not the public channel', () => {
    const view = read('src/pages/Admin/views/AdminSecurity.jsx');
    assert.match(view, /from\('user_presence'\)/);
    assert.doesNotMatch(view, /presenceState\(/);
  });
});

describe('presence heartbeat', () => {
  const fakeDoc = (state = 'visible') => {
    const listeners = {};
    return {
      visibilityState: state,
      addEventListener: (ev, fn) => { listeners[ev] = fn; },
      removeEventListener: (ev) => { delete listeners[ev]; },
      listeners,
    };
  };
  const fakeClient = (session) => {
    const calls = [];
    return {
      calls,
      auth: { getSession: async () => ({ data: { session } }) },
      rpc: async (fn) => { calls.push(fn); return { error: null }; },
    };
  };
  // The clock is the test's own, so a slow machine cannot change how many beats fit.
  const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };

  test('a signed-in tab calls touch_presence() at once and on every interval', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const client = fakeClient({ user: { id: 'u1' } });
    const stop = startPresenceHeartbeat(client, { intervalMs: 20, doc: fakeDoc() });
    await settle();
    assert.equal(client.calls.length, 1, 'at once');
    for (const n of [2, 3, 4]) {
      t.mock.timers.tick(20);
      await settle();
      assert.equal(client.calls.length, n, 'one per interval');
    }
    stop();
    assert.ok(client.calls.every((c) => c === 'touch_presence'));
    t.mock.timers.tick(100);
    await settle();
    assert.equal(client.calls.length, 4, 'heartbeat kept running after stop()');
  });

  test('guests and hidden tabs send nothing', async () => {
    const guest = fakeClient(null);
    startPresenceHeartbeat(guest, { intervalMs: 1000, doc: fakeDoc() })();
    const hidden = fakeClient({ user: { id: 'u1' } });
    startPresenceHeartbeat(hidden, { intervalMs: 1000, doc: fakeDoc('hidden') })();
    await settle();
    assert.equal(guest.calls.length, 0);
    assert.equal(hidden.calls.length, 0);
  });

  test('a failing heartbeat (e.g. migration 005 not applied) does not throw', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const client = fakeClient({ user: { id: 'u1' } });
    client.rpc = async () => ({ error: { message: 'function public.touch_presence() does not exist' } });
    const warn = console.warn;
    let warnings = 0;
    console.warn = () => { warnings++; };
    try {
      const stop = startPresenceHeartbeat(client, { intervalMs: 10, doc: fakeDoc() });
      for (let i = 0; i < 4; i += 1) { await settle(); t.mock.timers.tick(10); }
      await settle();
      stop();
    } finally {
      console.warn = warn;
    }
    assert.equal(warnings, 1, 'should warn once, not on every beat');
  });
});

describe('advertised features (approved decision, December 2026)', () => {
  // Claims removed because the features do not exist. Matched across all of src/.
  const REMOVED = [
    [/24\/7[^"'\n]{0,40}(ustoz|наставн|поддержк|ko'mak)|ustozlar ko'magi|Поддержка наставников/i, '24/7 mentor support'],
    [/\bmentor|ментор/i, 'personal mentor'],
    [/haftalik o'sish hisoboti|еженедельн[^"']*отчет/i, 'weekly reports'],
    [/reyting|рейтинг|leaderboard/i, 'leaderboard'],
    [/kafolat|гарант/i, 'guarantee'],
    [/100% imtiyoz|100% льгот|поступлению на грант/i, 'guaranteed admission or benefits'],
    [/1 ta to'liq[^"']*simulyatsiya|1 полная симуляция/i, 'one free simulation'],
  ];

  test('no page makes a removed claim', () => {
    const offenders = [];
    for (const file of walk('src')) {
      // Admin-only screens are internal tools, not public claims (e.g. an admin ranking report).
      if (file.startsWith(path.join('src', 'pages', 'Admin'))) continue;
      const src = read(file);
      for (const [re, what] of REMOVED) if (re.test(src)) offenders.push(`${file}: ${what}`);
    }
    assert.deepEqual(offenders, []);
  });

  test('the unrendered leaderboard and analytics sections are gone', () => {
    assert.equal(fs.existsSync(path.join(ROOT, 'src/pages/LeaderboardPage')), false);
    assert.equal(fs.existsSync(path.join(ROOT, 'src/pages/AnalyticsPage')), false);
  });
});

describe('subscription plans: Free, Pro monthly, Pro quarterly (Option A)', () => {
  test('exactly three plans; both paid plans are tier pro and differ only in months and price', () => {
    assert.deepEqual(PLANS.map((p) => [p.id, p.tier, p.months]), [
      ['free', 'free', 0], ['pro_monthly', 'pro', 1], ['pro_quarterly', 'pro', 3],
    ]);
  });

  test('prices are the ones already published for 1 and 3 months (not new numbers)', () => {
    assert.deepEqual(PLANS.map((p) => p.price), [0, 99000, 199000]);
  });

  for (const lang of ['uz', 'ru']) {
    test(`${lang}: both Pro cards list identical features`, () => {
      const [, monthly, quarterly] = getPlanCards(lang);
      assert.deepEqual(monthly.features, quarterly.features);
      assert.notDeepEqual(monthly.period, quarterly.period);
    });
  }

  test('the landing page and the in-app pricing page use the same plan source', () => {
    assert.deepEqual(TRANSLATIONS.uz.pricing.plans.map((p) => p.name), getPlanCards('uz').map((c) => c.name));
    assert.deepEqual(TRANSLATIONS.ru.pricing.plans.map((p) => p.features), getPlanCards('ru').map((c) => c.features));
    assert.match(read('src/pages/Workspace/views/PricingView.jsx'), /getPlanCards\(/);
    assert.doesNotMatch(read('src/pages/Workspace/views/PricingView.jsx'), /\b(99000|199000)\b/);
  });

  test('plan expiry adds calendar months', () => {
    const from = new Date('2026-01-31T10:00:00Z');
    assert.equal(planExpiry('free', from), null);
    assert.equal(planExpiry('pro_quarterly', new Date('2026-01-15T10:00:00Z')).toISOString(), '2026-04-15T10:00:00.000Z');
    assert.equal(planExpiry('pro_monthly', new Date('2026-03-10T10:00:00Z')).toISOString(), '2026-04-10T10:00:00.000Z');
  });

  test('legacy Plus accounts are shown as Pro and keep access', () => {
    assert.equal(tierLabel('plus'), 'Pro (eski Plus)');
    assert.equal(tierLabel('pro', 'ru'), 'Pro');
    const until = new Date(Date.now() + 86400000).toISOString();
    assert.equal(isSubscriptionActive({ subscription_tier: 'plus', subscription_until: until }), true);
  });

  test('admin plan editor offers Free / Pro 1 month / Pro 3 months and no Plus', () => {
    const admin = read('src/pages/Admin/views/AdminUsers.jsx');
    assert.match(admin, /value="pro_monthly"/);
    assert.match(admin, /value="pro_quarterly"/);
    assert.doesNotMatch(admin, /<option value="plus"/);
  });

  test('paywalls no longer mention a Plus plan', () => {
    for (const f of ['AiTutorView', 'EssayReviewView', 'PricingView', 'ProgressView', 'MocksView']) {
      assert.doesNotMatch(read(`src/pages/Workspace/views/${f}.jsx`), /Plus (ta'rif|tarif|Plan)|тариф(е)? Plus|(yoki|или) Plus|title: 'Plus'/, f);
    }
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
    // The login popup's script reads the result from oauth.telegram.org when the popup closes.
    assert.match(csp, /connect-src[^;]*https:\/\/oauth\.telegram\.org/);
  });

  test('the Telegram button loads the official script from telegram.org and posts to /api/auth/telegram', () => {
    const btn = read('src/pages/AuthPage/TelegramButton.jsx');
    assert.match(btn, /https:\/\/telegram\.org\/js\/telegram-widget\.js/);
    assert.match(btn, /\.auth\(\{ bot_id:/);                  // the official login popup
    assert.match(btn, /className="btn btn--lg btn--block"/);    // the same button as Google's
    assert.match(read('src/pages/AuthPage/AuthPage.jsx'), /fetch\('\/api\/auth\/telegram'/);
  });
});

describe('Milliy results are labelled as estimates (stored raw scores untouched)', () => {
  const report = read('src/components/exam/ScoreReportModal.jsx');
  const cert = read('src/components/exam/CertificateModal.jsx');
  const mocks = read('src/pages/Workspace/views/MocksView.jsx');

  test('the results page marks Milliy levels and the 75-point value as estimates', () => {
    assert.doesNotMatch(report, /title: '[A-C]\+? DARAJA — MILLIY/, 'every Milliy level title is prefixed TAXMINIY');
    assert.match(report, /Taxminiy ball/i);
    assert.match(report, /rasmiy UZBMB/);
    assert.match(report, /Rasch/);
  });

  test('the certificate shows an estimate and no fabricated percentile', () => {
    assert.doesNotMatch(cert, /PERCENTILE|TOP 1%/);
    assert.match(cert, /Estimated score/);
    assert.match(cert, /official scores are calculated by UZBMB using the Rasch model/);
  });

  test('the mocks list does not present raw Milliy points as x / 75', () => {
    assert.doesNotMatch(mocks, /maxBall = 75/);
    assert.match(mocks, /rawOnly/);
    assert.match(mocks, /xom ball/);
  });

  test('no client code rewrites a stored session score', () => {
    for (const f of ['src/components/exam/ScoreReportModal.jsx', 'src/components/exam/CertificateModal.jsx', 'src/pages/Workspace/views/MocksView.jsx']) {
      assert.doesNotMatch(read(f), /from\('test_sessions'\)\s*\.update/);
    }
  });
});
