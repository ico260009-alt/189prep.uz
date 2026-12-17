// Regression tests for Telegram Login Widget verification (lib/telegramAuth.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyTelegramPayload, computeTelegramHash, buildDataCheckString } from '../../lib/telegramAuth.js';

const BOT = '123456:TEST-token';
const now = 1_800_000_000;
const sign = (p) => ({ ...p, hash: computeTelegramHash(p, BOT) });
const base = { id: 42, first_name: 'Ali', username: 'ali', auth_date: now - 60 };

test('data-check-string is sorted key=value lines without the hash', () => {
  assert.equal(buildDataCheckString({ hash: 'x', username: 'u', auth_date: 1, id: 2 }), 'auth_date=1\nid=2\nusername=u');
});

test('a correctly signed, fresh payload is accepted', () => {
  assert.deepEqual(verifyTelegramPayload(sign(base), BOT, now), { ok: true });
});

test('hash follows Telegram’s documented algorithm (computed independently here)', () => {
  // secret = SHA256(bot_token); hash = hex(HMAC_SHA256(secret, data_check_string))
  const secret = crypto.createHash('sha256').update('abc').digest();
  const expected = crypto.createHmac('sha256', secret).update('auth_date=2\nid=1').digest('hex');
  assert.equal(computeTelegramHash({ id: 1, auth_date: 2 }, 'abc'), expected);
});

test('a tampered field is rejected', () => {
  const p = sign(base);
  assert.equal(verifyTelegramPayload({ ...p, id: 43 }, BOT, now).reason, 'invalid_signature');
});

test('a hash signed with another bot token is rejected', () => {
  const p = { ...base, hash: computeTelegramHash(base, '999:OTHER') };
  assert.equal(verifyTelegramPayload(p, BOT, now).reason, 'invalid_signature');
});

test('malformed hashes are rejected without throwing', () => {
  assert.equal(verifyTelegramPayload({ ...base, hash: 'zz' }, BOT, now).reason, 'invalid_signature');
  assert.equal(verifyTelegramPayload({ ...base, hash: 'a'.repeat(63) }, BOT, now).reason, 'invalid_signature');
});

test('logins older than 24h, or from the future, are rejected', () => {
  assert.equal(verifyTelegramPayload(sign({ ...base, auth_date: now - 86401 }), BOT, now).reason, 'expired_auth');
  assert.equal(verifyTelegramPayload(sign({ ...base, auth_date: now + 3600 }), BOT, now).reason, 'expired_auth');
});

test('missing fields and non-scalar values are rejected', () => {
  assert.equal(verifyTelegramPayload({ id: 1, auth_date: now }, BOT, now).reason, 'missing_fields');
  assert.equal(verifyTelegramPayload(sign({ ...base, extra: { x: 1 } }), BOT, now).reason, 'invalid_payload');
  assert.equal(verifyTelegramPayload(null, BOT, now).reason, 'invalid_payload');
});
