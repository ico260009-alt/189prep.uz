// Which questions go into the daily set and a practice set (lib/learning/select.js).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pickDaily, pickDiagnostic, pickPractice, preference, shuffle, takeEvenly } from '../../lib/learning/select.js';
import { DEFAULT_SETTINGS } from '../../lib/learning/topics.js';

const today = '2027-03-10';
// A repeatable random source, and several of them: nothing here may depend on luck.
const rngOf = (seed) => { let x = seed * 2654435761 % 2 ** 32; return () => { x = (x * 1664525 + 1013904223) % 2 ** 32; return x / 2 ** 32; }; };
const seeds = Array.from({ length: 25 }, (_, i) => i + 1);
const q = (id, subject, topic, more = {}) => ({ id, subject, topic, difficulty: 'medium', lastDay: null, review: null, dueOn: null, ...more });
const many = (prefix, n, subject, topic, more) => Array.from({ length: n }, (_, i) => q(`${prefix}${i}`, subject, topic, more));
const bank = [...many('a', 20, 'matematika', 'algebra'), ...many('g', 20, 'matematika', 'geometriya'), ...many('o', 20, 'fizika', 'optika'), ...many('k', 20, 'fizika', 'kinematika')];
const weak = [{ subject: 'matematika', topic: 'geometriya' }, { subject: 'fizika', topic: 'optika' }];
const due = ['r1', 'r2', 'r3', 'r4', 'r5'];
const by = (ids, pool = bank) => ids.map((id) => pool.find((x) => x.id === id)).filter(Boolean);
const count = (list, key) => list.reduce((m, x) => ({ ...m, [x[key]]: (m[x[key]] || 0) + 1 }), {});

describe('the daily set', () => {
  test('5 reviews, 3 from weak topics, 2 mixed; reviews first', () => {
    for (const s of seeds) {
      const { ids, composition } = pickDaily({ due, weak, pool: bank, today, rng: rngOf(s) });
      assert.deepEqual(composition, { review: 5, weak: 3, mixed: 2, target: 10 });
      assert.deepEqual(ids.slice(0, 5), due);
      assert.equal(new Set(ids).size, 10);
      assert.ok(by(ids).filter((x) => ['geometriya', 'optika'].includes(x.topic)).length >= 3);
    }
  });
  test('missing reviews become weak-topic questions, and those become mixed ones', () => {
    assert.deepEqual(pickDaily({ due: ['r1'], weak, pool: bank, today, rng: rngOf(1) }).composition, { review: 1, weak: 7, mixed: 2, target: 10 });
    const few = [...many('g', 2, 'matematika', 'geometriya'), ...many('a', 20, 'matematika', 'algebra')];
    const r = pickDaily({ due: ['r1'], weak, pool: few, today, rng: rngOf(1) });
    assert.deepEqual([r.composition, r.ids.length], [{ review: 1, weak: 2, mixed: 7, target: 10 }, 10]);
  });
  test('more reviews than five: only five, in the order of urgency, each once', () => {
    const r = pickDaily({ due: ['r9', 'r9', ...due, 'r7'], weak, pool: bank, today, rng: rngOf(1) });
    assert.deepEqual(r.ids.slice(0, 5), ['r9', 'r1', 'r2', 'r3', 'r4']);
  });
  test('a due question that is also in the bank is taken once; the other due ones wait', () => {
    const pool = [...bank, ...due.map((id) => q(id, 'matematika', 'geometriya', { lastDay: '2027-03-09', review: 'active', dueOn: today })), q('waiting', 'matematika', 'geometriya', { lastDay: '2027-03-01', review: 'active', dueOn: '2027-03-09' })];
    for (const s of seeds) {
      const { ids } = pickDaily({ due, weak, pool, today, rng: rngOf(s) });
      assert.deepEqual([new Set(ids).size, ids.length, ids.includes('waiting')], [10, 10, false]);
    }
  });
  test('a new student: ten mixed questions, easier ones first, all topics', () => {
    const pool = bank.map((x, i) => ({ ...x, difficulty: ['easy', 'medium', 'hard'][i % 3] }));
    for (const s of seeds) {
      const { ids, composition } = pickDaily({ pool, today, rng: rngOf(s) });
      const got = by(ids, pool);
      assert.deepEqual(composition, { review: 0, weak: 0, mixed: 10, target: 10 });
      assert.deepEqual([count(got, 'subject'), count(got, 'difficulty')], [{ matematika: 5, fizika: 5 }, { easy: 10 }]);
      assert.equal(Object.keys(count(got, 'topic')).length, 4);
    }
  });
  test('a small bank gives a shorter set; questions waiting for revision come last, due ones never', () => {
    const pool = [q('new', 'm', 't'), q('seen', 'm', 't', { lastDay: '2027-03-09' }), q('later', 'm', 't', { lastDay: '2027-03-09', review: 'active', dueOn: '2027-03-12' }), q('due', 'm', 't', { lastDay: '2027-03-09', review: 'active', dueOn: today })];
    const r = pickDaily({ pool, today, rng: rngOf(1) });
    assert.deepEqual([[...r.ids].sort(), r.composition.mixed], [['later', 'new', 'seen'], 3]);
    assert.deepEqual(pickDaily({ pool: [], today }).ids, []);
  });
  test('the sizes come from the settings', () => {
    const settings = { ...DEFAULT_SETTINGS, daily_reviews: 2, daily_weak: 1, daily_mixed: 4 };
    assert.deepEqual(pickDaily({ due, weak, pool: bank, settings, today, rng: rngOf(2) }).composition, { review: 2, weak: 1, mixed: 4, target: 7 });
  });
});

describe('a practice set', () => {
  test('unseen questions first, then the ones seen longest ago', () => {
    const pool = [...many('new', 3, 'm', 'a'), ...many('old', 3, 'm', 'a', { lastDay: '2027-02-01' }), ...many('recent', 3, 'm', 'a', { lastDay: '2027-03-08' }), ...many('wait', 3, 'm', 'a', { lastDay: '2027-03-08', review: 'active', dueOn: '2027-03-20' })];
    const kinds = (n, s) => count(pickPractice({ pool, count: n, today, rng: rngOf(s) }).map((id) => ({ k: id.replace(/\d/, '') })), 'k');
    for (const s of seeds) {
      assert.deepEqual([3, 6, 9].map((n) => kinds(n, s)), [{ new: 3 }, { new: 3, old: 3 }, { new: 3, old: 3, recent: 3 }]);
      assert.equal(Object.values(kinds(20, s)).reduce((a, b) => a + b), 12, 'everything there is, once');
    }
  });
  test('subjects and topics in equal parts, whatever their size in the bank', () => {
    const pool = [...many('a', 200, 'matematika', 'algebra'), ...many('g', 10, 'matematika', 'geometriya'), ...many('o', 10, 'fizika', 'optika')];
    for (const s of seeds) {
      const got = by(pickPractice({ pool, count: 12, today, rng: rngOf(s) }), pool);
      assert.deepEqual([count(got, 'subject'), count(got, 'topic')], [{ matematika: 6, fizika: 6 }, { algebra: 3, geometriya: 3, optika: 6 }]);
    }
  });
  test('questions without a topic are used too', () => {
    assert.equal(pickPractice({ pool: many('x', 6, 'fizika', null), count: 5, today }).length, 5);
  });
});

describe('the short diagnostic', () => {
  const pick = (more) => pickDiagnostic({ pool: bank, count: 10, today, ...more });
  test('two topics get the five answers an estimate needs, of two subjects', () => {
    for (const s of seeds) {
      const got = by(pick({ rng: rngOf(s) }));
      assert.equal(new Set(got.map((x) => x.id)).size, 10);
      assert.deepEqual([Object.values(count(got, 'topic')), Object.values(count(got, 'subject'))], [[5, 5], [5, 5]]);
    }
  });
  test('topics that lack the fewest answers come first; a judged topic is not asked again', () => {
    const topics = [{ subject: 'fizika', topic: 'optika', total: 4 }, { subject: 'matematika', topic: 'algebra', total: 2 }, { subject: 'fizika', topic: 'kinematika', total: 9 }];
    const got = count(by(pick({ topics, rng: rngOf(3) })), 'topic');
    assert.ok(got.optika >= 1 && got.algebra >= 3 && got.geometriya >= 5, JSON.stringify(got));
  });
  test('questions already answered do not count, and the set is still filled', () => {
    const pool = [...many('a', 20, 'matematika', 'algebra', { lastDay: '2027-03-01' }), ...many('g', 4, 'matematika', 'geometriya'), ...many('n', 5, 'matematika', null)];
    const got = pickDiagnostic({ pool, count: 10, today, rng: rngOf(4) });
    assert.equal(new Set(got).size, 10);
    assert.equal(pick({ count: 3, rng: rngOf(5) }).length, 3);
    assert.deepEqual(pickDiagnostic({ pool: [], count: 10, today }), []);
  });
});

test('preference, takeEvenly and shuffle', () => {
  assert.deepEqual([q('1'), q('1', 's', 't', { lastDay: '2027-02-24' }), q('1', 's', 't', { lastDay: '2027-02-25' }), q('1', 's', 't', { review: 'mastered', lastDay: '2027-03-09' }),
    q('1', 's', 't', { review: 'active', dueOn: '2027-03-11' }), q('1', 's', 't', { review: 'active', dueOn: today })].map((x) => preference(x, today)), [0, 1, 2, 2, 3, 9]);
  assert.deepEqual(takeEvenly(['a1', 'a2', 'a3', 'b1'], 3, (x) => x[0]), ['a1', 'b1', 'a2']);
  const list = [1, 2, 3, 4, 5]; const out = shuffle(list, rngOf(3));
  assert.deepEqual([[...out].sort(), list], [[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]]);
});
