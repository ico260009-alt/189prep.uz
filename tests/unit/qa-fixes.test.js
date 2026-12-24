// Regression tests for the functional QA of December 2026 (BUGS.md). Browser cases for the
// same bugs are in tests/qa.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readLang, translator } from '../../src/lib/i18n.js';
import { toExamInput, fromExamInput, examCountdown } from '../../src/lib/examDate.js';
import { allRows } from '../../src/lib/paging.js';
import { currentMistakes, questionTexts, saveBookmark } from '../../src/lib/studentQuestions.js';
import { readChats, recentHistory } from '../../src/lib/tutorChats.js';
import { examErrorText } from '../../src/lib/examErrors.js';
import { buildResult, dtmBlock, DTM_BLOCKS, examSecondsLeft } from '../../src/lib/examLogic.js';
import { extractMath, MATH_MARK } from '../../src/components/mathFormat.js';
import { buildProfileRpcArgs, saveProfile } from '../../src/lib/profileForm.js';
import { formatPrice } from '../../src/data/plans.js';

test('BUG-18: a damaged saved language falls back instead of breaking the site', () => {
  assert.deepEqual(['"ru"', 'ru', '"uz"', '"xx"', '{', null, undefined].map(readLang), ['ru', 'ru', 'uz', 'uz', 'uz', 'uz', 'uz']);
  assert.equal(translator('ru')('a', 'b') + translator('uz')('a', 'b'), 'ba');
});

describe('exam date (BUG-12, BUG-22)', () => {
  test('the form shows what was typed', () => {
    const saved = fromExamInput('2027-06-15T09:30');
    assert.deepEqual(saved, { date: '2027-06-15', time: '09:30' });
    assert.equal(toExamInput(saved.date, `${saved.time}:00`), '2027-06-15T09:30');
    assert.deepEqual(fromExamInput(''), { date: null, time: null });
    assert.equal(toExamInput(null, null), '');
  });
  test('the countdown is in local time and the exam day is not "past"', () => {
    const now = new Date(2027, 5, 14, 8, 0);
    assert.deepEqual(examCountdown('2027-06-15', '09:30', now), { state: 'soon', days: 1, hours: 1, minutes: 30 });
    assert.deepEqual(examCountdown('2027-06-14', null, now), { state: 'today' });
    assert.deepEqual(examCountdown('2027-06-14', '09:30:00', now), { state: 'today', hours: 1, minutes: 30 });
    assert.equal(examCountdown('2027-06-14', '07:00', now).state, 'started');
    assert.equal(examCountdown('2027-06-13', '09:30', now).state, 'past');
    assert.equal(examCountdown(null, null, now).state, 'none');
  });
});

test('BUG-08, BUG-09: more than 1000 rows are read in pages', async () => {
  const table = Array.from({ length: 2300 }, (_, i) => i);
  const rows = await allRows(() => ({ range: async (a, b) => ({ data: table.slice(a, b + 1), error: null }) }));
  assert.equal(rows.length, 2300);
  await assert.rejects(allRows(() => ({ range: async () => ({ data: null, error: new Error('down') }) })), /down/);
});

describe('mistakes and bookmarks (BUG-02, BUG-03)', () => {
  test('a question is a mistake when its latest answer is wrong', async () => {
    const rows = [['a', true], ['b', false], ['a', false], ['b', true], ['c', false]].map(([question_id, is_correct]) => ({ question_id, is_correct }));
    const query = { select: () => query, eq: () => query, order: () => query, range: async () => ({ data: rows, error: null }) };
    assert.deepEqual(await currentMistakes({ from: () => query }, 'u'), ['b', 'c']);
  });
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
  const form = { fullName: 'Ali', phone: '+998 (90) 123-45-67', targetScore: '189', targetUniversity: '', examDate: '2027-06-15T09:30' };
  test('brackets in a phone number are accepted', () => assert.equal(buildProfileRpcArgs(form).p_phone, '+998901234567'));
  test('a cleared field stays cleared, and an older database is still served', async () => {
    const calls = [];
    const saved = await saveProfile({ rpc: async (fn, args) => { calls.push([fn, args]); return { data: { full_name: 'Ali', phone: null, exam_date: args.p_exam_date } }; } }, { ...form, phone: '' });
    assert.deepEqual([calls[0][0], calls[0][1].p_exam_time, saved.phone], ['save_my_profile', '09:30', null]);
    const old = [];
    await saveProfile({ rpc: async (fn, args) => { old.push([fn, 'p_exam_time' in args]); return fn === 'save_my_profile' ? { error: { code: 'PGRST202' } } : { data: {} }; } }, form);
    assert.deepEqual(old, [['save_my_profile', true], ['update_my_profile', false]]);
  });
});

test('BUG-35: one price format', () => assert.equal(formatPrice(99000), '99 000'));
