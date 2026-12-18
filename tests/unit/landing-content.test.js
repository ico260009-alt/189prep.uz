// Landing page content that makes factual claims: the DTM calculator weights, the
// warm-up questions and the Pro value meter. These run against the same data the page uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DTM_BLOCKS, formatTenths } from '../../src/pages/LandingPage/dtmBlocks.js';
import { dtmPointsForIndex } from '../../lib/scoring.js';
import { TRANSLATIONS } from '../../src/data/translations.js';
import { PLANS } from '../../src/data/plans.js';

test('calculator weights are the grader\'s, block by block, and add up to 189', () => {
  let total = 0;
  for (const b of DTM_BLOCKS) {
    for (let i = b.firstIndex; i < b.firstIndex + b.max; i++) {
      assert.equal(dtmPointsForIndex(i) * 10, b.tenths, `question ${i + 1}`);
    }
    total += b.tenths * b.max;
  }
  assert.equal(total, 1890);
  assert.equal(formatTenths(total), '189,0');
  assert.equal(formatTenths(24 * 31 + 20 * 21 + 25 * 11), '143,9');
});

test('warm-up questions: valid answers, same questions and answers in uz and ru', () => {
  const uz = TRANSLATIONS.uz.warmup.questions;
  const ru = TRANSLATIONS.ru.warmup.questions;
  assert.equal(uz.length, 3);
  assert.equal(ru.length, uz.length);
  uz.forEach((q, i) => {
    for (const set of [q, ru[i]]) {
      assert.equal(set.options.length, 4);
      assert.equal(new Set(set.options).size, 4, 'options are distinct');
      assert.ok(set.answer >= 0 && set.answer < 4);
      assert.ok(set.why && set.prompt && set.subject);
    }
    assert.equal(ru[i].answer, q.answer);
  });
  // The maths and history answers are the same facts in both languages.
  assert.equal(uz[0].options[uz[0].answer], '6');
  assert.equal(uz[1].options[uz[1].answer], '1991');
  assert.deepEqual(ru[0].options, uz[0].options);
  assert.deepEqual(ru[1].options, uz[1].options);
  // 3x - 7 = 11
  assert.equal(3 * Number(uz[0].options[uz[0].answer]) - 7, 11);
});

test('every landing translation key added for the new sections exists in both languages', () => {
  for (const key of ['calc', 'warmup', 'value']) {
    assert.deepEqual(Object.keys(TRANSLATIONS.ru[key]).sort(), Object.keys(TRANSLATIONS.uz[key]).sort(), key);
  }
  for (const lang of ['uz', 'ru']) assert.match(TRANSLATIONS[lang].value.save, /\{x\}/);
});

test('Pro value meter: the quarterly saving is computed from the real prices', () => {
  const monthly = PLANS.find((p) => p.months === 1).price;
  const quarterly = PLANS.find((p) => p.months === 3).price;
  assert.ok(quarterly < monthly * 3, 'the 3-month plan must be cheaper than 3 x 1 month, or the badge is wrong');
  assert.equal(monthly * 3 - quarterly, 98000);
  assert.equal(Math.round(((monthly * 3 - quarterly) / (monthly * 3)) * 100), 33);
});
