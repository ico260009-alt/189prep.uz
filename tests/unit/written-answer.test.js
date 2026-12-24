// Written answers (audit P0-7). The same cases run through the SQL version in
// tests/db/admin_integrity.test.js.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gradeQuestion, parseNumber } from '../../lib/scoring.js';

const CASES = JSON.parse(fs.readFileSync(new URL('../fixtures/written-answers.json', import.meta.url), 'utf8'));

describe('written answers', () => {
  for (const [key, answer, expected, why] of CASES) {
    test(`key ${JSON.stringify(key)}, answer ${JSON.stringify(answer)} -> ${expected}: ${why}`, () => {
      assert.equal(gradeQuestion({ question_type: 'written', correct_answer_text: key }, answer).isCorrect, expected);
    });
  }

  test('both parts of a two-part question use the same rules', () => {
    const q = { question_type: 'multipart_ab', correct_answer_text: JSON.stringify({ a: '3,5', b: 'o‘sish' }) };
    assert.deepEqual(gradeQuestion(q, { a: '3.5', b: "o'sish" }), { isCorrect: true, fraction: 1 });
    assert.deepEqual(gradeQuestion(q, { a: '3', b: "o'sish" }), { isCorrect: false, fraction: 0.5 });
    assert.deepEqual(gradeQuestion(q, { a: '', b: '' }), { isCorrect: false, fraction: 0 });
  });

  test('numeric answers accept digit groups and a unicode minus', () => {
    assert.equal(parseNumber('1 000'), 1000);
    assert.equal(parseNumber('−2,5'), -2.5);
    assert.equal(parseNumber('1 0'), null);
  });
});
