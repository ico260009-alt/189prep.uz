// Regression test for audit SEC-10 (part): on a cold start the IP blacklist cache is empty,
// and previously the first requests of every new serverless instance were let through.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ipBlacklistMiddleware, __resetIpBlacklistCacheForTests } from '../../lib/ipBlacklist.js';

function fakeAdmin({ ips = [], delayMs = 0, fail = false } = {}) {
  return {
    from: () => ({
      select: () => new Promise((resolve) => setTimeout(() => resolve(
        fail ? { data: null, error: { code: 'x' } } : { data: ips.map((ip_address) => ({ ip_address })), error: null }), delayMs)),
    }),
  };
}
function run(mw, ip) {
  return new Promise((resolve) => {
    const res = { status(code) { this.code = code; return this; }, json() { resolve(this.code); } };
    mw({ ip }, res, () => resolve('next'));
  });
}

beforeEach(() => __resetIpBlacklistCacheForTests());

test('the first request on a cold instance from a blacklisted IP is refused', async () => {
  const mw = ipBlacklistMiddleware(fakeAdmin({ ips: ['203.0.113.9'], delayMs: 50 }));
  assert.equal(await run(mw, '203.0.113.9'), 403);
});

test('other IPs pass, and later requests use the cache without waiting', async () => {
  const mw = ipBlacklistMiddleware(fakeAdmin({ ips: ['203.0.113.9'], delayMs: 50 }));
  assert.equal(await run(mw, '198.51.100.1'), 'next');
  const t = Date.now();
  assert.equal(await run(mw, '203.0.113.9'), 403);
  assert.ok(Date.now() - t < 40);
});

test('a slow database delays a cold request by at most ~1.5 s, then lets it through', async () => {
  const mw = ipBlacklistMiddleware(fakeAdmin({ ips: ['203.0.113.9'], delayMs: 5000 }));
  const t = Date.now();
  assert.equal(await run(mw, '198.51.100.1'), 'next');
  const waited = Date.now() - t;
  assert.ok(waited >= 1400 && waited < 2500, `waited ${waited} ms`);
});
