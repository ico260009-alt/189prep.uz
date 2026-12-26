// Small things several parts of the learning platform rely on: one load for simultaneous
// requests, and prices pages that promise what the server gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cached } from '../../lib/cache.js';
import { DEFAULT_SETTINGS } from '../../lib/learning/topics.js';
import { getPlanCards } from '../../src/data/plans.js';

test('cached: simultaneous requests share one load; a failed one is not kept', async () => {
  let n = 0; const load = async () => { n += 1; await new Promise((r) => { setTimeout(r, 20); }); return { n }; };
  const all = await Promise.all([1, 2, 3].map(() => cached('t:a', 1000, load)));
  assert.deepEqual([n, all.every((x) => x === all[0]), await cached('t:a', 1000, load) === all[0], n], [1, true, true, 1]);
  await assert.rejects(cached('t:b', 1000, async () => { throw new Error('no'); }), /no/);
  assert.equal(await cached('t:b', 1000, async () => 5), 5);
});

test('the prices page names the allowances that the server applies', () => {
  const s = DEFAULT_SETTINGS; const text = ['uz', 'ru'].map((lang) => JSON.stringify(getPlanCards(lang))).join('\n');
  for (const line of [`kuniga ${s.practice_free_daily} ta mashq`, `${s.practice_free_daily} вопросов в день`, `kuniga ${s.review_free_daily} tagacha`, `до ${s.review_free_daily} в день`,
    `Har kuni ${s.daily_reviews + s.daily_weak + s.daily_mixed} ta`, `${s.daily_reviews + s.daily_weak + s.daily_mixed} персональных`, `kuniga ${s.ai_premium_daily} tagacha`, `до ${s.ai_premium_daily} в день`]) assert.ok(text.includes(line), line);
});
