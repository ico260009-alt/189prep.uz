// Regression tests for the functional QA of December 2026 (BUGS.md). Browser cases for the
// same bugs are in tests/qa.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readLang, translator } from '../../src/lib/i18n.js';
import { allRows } from '../../src/lib/paging.js';
import { questionTexts, saveBookmark } from '../../src/lib/studentQuestions.js';
import { readChats, recentHistory } from '../../src/lib/tutorChats.js';
import { examErrorText } from '../../src/lib/examErrors.js';
import { buildResult, dtmBlock, DTM_BLOCKS, examSecondsLeft } from '../../src/lib/examLogic.js';
import { extractMath, MATH_MARK } from '../../src/components/mathFormat.js';
import { buildProfileRpcArgs, saveProfile } from '../../src/lib/profileForm.js';
import { timeLeftText } from '../../src/components/learning/goals/goalForm.js';
import { formatPrice } from '../../src/data/plans.js';

test('BUG-18: a damaged saved language falls back instead of breaking the site', () => {
  assert.deepEqual(['"ru"', 'ru', '"uz"', '"xx"', '{', null, undefined].map(readLang), ['ru', 'ru', 'uz', 'uz', 'uz', 'uz', 'uz']);
  assert.equal(translator('ru')('a', 'b') + translator('uz')('a', 'b'), 'ba');
});

test('BUG-22: on the exam day the goal says "today", not that the date has passed', () => {
  const goal = { examDateKind: 'exact', examDate: '2027-06-15' };
  assert.deepEqual(['2027-06-14', '2027-06-15', '2027-06-16'].map((d) => timeLeftText(goal, 'uz', d)), ['Ertaga', 'Bugun', 'Imtihon sanasi o‘tgan']);
});

test('BUG-08, BUG-09: more than 1000 rows are read in pages', async () => {
  const table = Array.from({ length: 2300 }, (_, i) => i);
  const rows = await allRows(() => ({ range: async (a, b) => ({ data: table.slice(a, b + 1), error: null }) }));
  assert.equal(rows.length, 2300);
  await assert.rejects(allRows(() => ({ range: async () => ({ data: null, error: new Error('down') }) })), /down/);
});

describe('mistakes and bookmarks (BUG-02, BUG-03)', () => {
  test('texts come from the database function; without it the list still opens', async () => {
    const texts = await questionTexts({ rpc: async (_, a) => ({ data: a.p_question_ids.map((id) => ({ id, text: `T${id}` })) }) }, ['1', '1', '2']);
    assert.deepEqual([...texts.values()].map((q) => q.text), ['T1', 'T2']);
    assert.equal((await questionTexts({ rpc: async () => ({ error: { code: 'PGRST202' } }) }, ['1'])).size, 0);
  });
  test('a refused bookmark is an error, an existing one is not', async () => {
    const db = (error) => ({ from: () => ({ insert: async () => ({ error }) }) });
    await saveBookmark(db({ code: '23505' }), 'u', 'q', true);
    await assert.rejects(async () => { await saveBookmark(db(new Error('denied')), 'u', 'q', true); }, /denied/);
  });
});

test('BUG-17, BUG-18: a long or damaged AI chat keeps working', () => {
  const messages = Array.from({ length: 60 }, (_, i) => ({ role: 'user', content: `m${i}` }));
  assert.equal(recentHistory(messages).length, 40);
  assert.equal(recentHistory(messages).at(-1).content, 'm59');
  assert.deepEqual(readChats('{'), []);
  assert.deepEqual(readChats('[{"id":1}]'), []);
  assert.deepEqual(readChats('[{"id":1,"title":"T","messages":[{"role":"user","content":"a"},{"role":"user"}]}]'),
    [{ id: '1', title: 'T', messages: [{ role: 'user', content: 'a' }] }]);
});

test('BUG-19: exam errors never show the server text', () => {
  for (const err of [{ status: 500, message: 'Internal server error' }, { status: 0, code: 'network', message: 'Failed to fetch' }, { status: 403, code: 'account_unavailable', message: 'Account suspended' }, null]) {
    assert.doesNotMatch(examErrorText(err, 'uz'), /Internal|fetch|suspended/);
    assert.match(examErrorText(err, 'ru'), /[а-я]/);
  }
});

test('BUG-15: the clock stands still during a pause', () => {
  const state = { paused: true, serverNow: '2027-01-01T10:00:00Z', deadline: '2027-01-01T10:30:00Z' };
  const at = Date.parse(state.serverNow);
  assert.deepEqual([0, 30, 120].map((s) => examSecondsLeft(state, 0, at + s * 1000)), [1800, 1800, 1800]);
  assert.equal(examSecondsLeft({ ...state, paused: false }, 0, at + 30_000), 1770);
  assert.equal(examSecondsLeft(null, 0, at), null);
});

test('BUG-36: DTM blocks and their weights', () => {
  assert.deepEqual([0, 9, 10, 29, 30, 59, 60, 89, 90].map(dtmBlock), [0, 0, 1, 2, 3, 3, 4, 4, -1]);
  assert.equal(Math.round(DTM_BLOCKS.reduce((n, b) => n + (b.to - b.from) * b.points, 0)), 189);
});

test('BUG-21: the stored essay grade is in a result opened later', () => {
  const r = buildResult({ session: { examSystem: 'milliy_sertifikat' }, essay: { score: '18,5 / 24' } });
  assert.deepEqual([r.essayScore, r.essayMax], [18.5, 24]);
  assert.equal(buildResult({}).essayScore, null);
});

test('BUG-24: formulas in Markdown are found, prices and code are not', () => {
  const { text, formulas } = extractMath('$x^2$ va $$\\frac{1}{2}$$, \\(a_1\\), 5$ va 10$, `$y$`');
  assert.deepEqual(formulas, [{ value: 'x^2', block: false }, { value: '\\frac{1}{2}', block: true }, { value: 'a_1', block: false }]);
  assert.match(text, /5\$ va 10\$, `\$y\$`$/);
  assert.equal(MATH_MARK.exec(text.split('`')[1])[1], '0');
});

describe('profile (BUG-11, BUG-31)', () => {
  const form = { fullName: 'Ali', phone: '+998 (90) 123-45-67', targetUniversity: '' };
  test('brackets in a phone number are accepted', () => assert.equal(buildProfileRpcArgs(form).p_phone, '+998901234567'));
  test('a cleared field stays cleared, and the study goal is not sent', async () => {
    const calls = [];
    const saved = await saveProfile({ rpc: async (fn, args) => { calls.push([fn, args]); return { data: { full_name: 'Ali', phone: null, target_university: null } }; } }, { ...form, phone: '' });
    assert.deepEqual(calls, [['save_my_profile', { p_full_name: 'Ali', p_phone: null, p_target_university: null }]]);
    assert.deepEqual(saved, { full_name: 'Ali', phone: null, target_university: null });
    await assert.rejects(saveProfile({ rpc: async () => ({ error: new Error('down') }) }, form), /down/);
  });
});

test('BUG-35: one price format', () => assert.equal(formatPrice(99000), '99 000'));
