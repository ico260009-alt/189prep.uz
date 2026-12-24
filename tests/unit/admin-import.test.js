// Excel import, AI PDF import and unsaved drafts of the admin question editor (audit
// P0-2, P0-3, P0-6). The spreadsheets are written and read by the installed xlsx package.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { READ_OPTIONS, sheetRows, parseQuestionRows, readAnswerKey, readDifficulty } from '../../src/pages/Admin/import/excel.js';
import { runAiImport, newJob, normalizeAiQuestion, isUsableBox } from '../../src/pages/Admin/import/aiPdf.js';
import { draftStore, mergeQuestions, changedFields, uuidFrom, fileHash } from '../../src/pages/Admin/drafts.js';
import { questionKeyError } from '../../src/pages/Admin/validate.js';
import { gradeQuestion } from '../../lib/scoring.js';

const HEAD = ['Savol matni', 'A varianti', 'B varianti', 'C varianti', 'D varianti', "To'g'ri javob"];
// Through a real .xlsx file, as in the browser.
function importRows(rows, tweak) {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  tweak?.(ws);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'S');
  const file = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return parseQuestionRows(sheetRows(XLSX, XLSX.read(file, { ...READ_OPTIONS, type: 'array' })));
}
const one = (answer, options = ['10', '20', '30', '40'], header = HEAD) => importRows([header, ['Savol', ...options, answer]]).questions[0];

describe('Excel: the answer key', () => {
  for (const [answer, index] of [['A', 0], ['c', 2], [' D ', 3], ['C)', 2], ['(C)', 2], ['C.', 2], ['C varianti', 2], ['variant B', 1], ['Javob: C', 2], ['В', 1], ['С', 2], ['30', 2], [30, 2], ['C) 30', 2]]) {
    test(`${JSON.stringify(answer)} -> ${'ABCD'[index]}`, () => {
      const q = one(answer);
      assert.equal(q.correct_option_index, index);
      assert.equal(q.importErrors, undefined);
    });
  }
  for (const answer of ['', '3', 'E', 'B, C', 'AB', 'yo‘q', 'C) 20', '?', 0, 'Б']) {
    test(`${JSON.stringify(answer)} is reported, never taken as A`, () => {
      const q = one(answer);
      assert.equal(q.correct_option_index, null);
      assert.equal(q.importErrors.length, 1);
      assert.equal(q.text, 'Savol');
      assert.deepEqual(q.options, ['10', '20', '30', '40'], 'the content is kept');
      assert.ok(questionKeyError(q), 'and it cannot be saved as it is');
    });
  }
  test('an answer that fits two options is reported', () => {
    assert.match(readAnswerKey('3', ['3', '5', '1', '2']).error, /bir nechta/);
    assert.equal(readAnswerKey('3', ['1', '2', '3', '4']).index, 2, 'text and position agree');
    assert.match(readAnswerKey('5', ['5', '5', '1', '2']).error, /bir nechta/);
    assert.match(readAnswerKey('D', ['5', '6', '7', '']).error, /bo‘sh/);
  });
});

describe('Excel: files', () => {
  test('all columns are imported; a 0 option is kept; a different apostrophe is fine', () => {
    const r = importRows([
      ['№', 'Savol matni', 'A', 'B', 'C', 'D', 'To‘g‘ri javob', 'Mavzu', 'Qiyinlik', 'Tushuntirish', 'Tushuntirish (ruscha)'],
      [1, 'x = ?', 0, 1.5, -2, 'yechim yo‘q', 'A', 'Algebra', 'Qiyin', 'Chunki 0', 'Потому что'],
    ]);
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.questions[0], {
      row: 2, text: 'x = ?', options: ['0', '1.5', '-2', 'yechim yo‘q'], correct_option_index: 0, topic: 'Algebra', difficulty: 'hard',
      explanation_uz: 'Chunki 0', explanation_ru: 'Потому что', importErrors: undefined,
    });
  });
  test('a "To‘g‘ri javob varianti" column does not overwrite option B', () => {
    const q = one('C', undefined, [...HEAD.slice(0, 5), "To'g'ri javobi varianti"]);
    assert.deepEqual(q.options, ['10', '20', '30', '40']);
    assert.equal(q.correct_option_index, 2);
  });
  test('Russian headers and letters: А Б В Г', () => {
    const r = importRows([['Текст вопроса', 'Вариант А', 'Вариант Б', 'Вариант В', 'Вариант Г', 'Правильный ответ'], ['Вопрос', 1, 2, 3, 4, 'В']]);
    assert.equal(r.questions[0].text, 'Вопрос');
    assert.deepEqual(r.questions[0].options, ['1', '2', '3', '4']);
    assert.equal(r.questions[0].correct_option_index, 2);
  });
  test('Latin headers with А Б В Г answers: В is the third option for the whole file', () => {
    const r = importRows([HEAD, ['1', 1, 2, 3, 4, 'Б'], ['2', 1, 2, 3, 4, 'В']]);
    assert.deepEqual(r.questions.map((q) => q.correct_option_index), [1, 2]);
  });
  test('Uzbek and Russian text are joined as before', () => {
    const r = importRows([["O'zbek tilida", 'На русском языке', 'A', 'B', 'Javob'], ['Uz', 'Ru', 'x', 'y', 'B']]);
    assert.equal(r.questions[0].text, 'Uz\n\n(Rus): Ru');
  });
  test('problems name the spreadsheet row; good rows are still imported', () => {
    const r = importRows([['Test 1'], [], HEAD, ['ok', 1, 2, 3, 4, 'A'], ['', 1, 2, 3, 4, 'A'], [], ['bad', 1, 2, 3, 4, ''], ['ok2', 1, 2, 3, 4, 'D']]);
    assert.deepEqual(r.questions.map((q) => [q.row, q.text, q.correct_option_index]), [[4, 'ok', 0], [7, 'bad', null], [8, 'ok2', 3]]);
    assert.deepEqual(r.problems.map((p) => p.row), [5, 7]);
  });
  test('a fraction that Excel turned into a date is reported', () => {
    const r = importRows([HEAD, ['q', 'x', 2, 3, 4, 'B']], (ws) => { ws.B2 = { t: 'n', v: 45293, z: 'd-mmm' }; });
    assert.match(r.questions[0].importErrors[0], /sana/);
  });
  test('no question column, no answer column, an empty sheet', () => {
    assert.match(importRows([['a', 'b'], [1, 2]]).error, /Savol matni/);
    assert.match(parseQuestionRows([]).error, /Savol matni/);
    const r = importRows([HEAD.slice(0, 5), ['q', 1, 2, 3, 4]]);
    assert.equal(r.questions[0].correct_option_index, null);
  });
  test('difficulty names', () => {
    assert.deepEqual(['Oson', 'o‘rta', 'средний', 'HARD', 'x'].map(readDifficulty), ['easy', 'medium', 'medium', 'hard', null]);
  });
});

test('a question without a key is never graded as option A', () => {
  assert.equal(gradeQuestion({ question_type: 'mcq', options: ['a', 'b'], correct_option_index: null }, 0).isCorrect, false);
});

describe('AI PDF import', () => {
  const box = (n, extra) => ({ questionNumber: n, ymin: n * 100, ymax: n * 100 + 90, xmin: 0, xmax: 1000, isValid: true, ...extra });
  const question = (n) => ({ text: `Q${n}`, options: ['a', 'b', 'c', 'd'], correct_option_index: 1, difficulty: 'easy' });
  // Two pages of two questions; replies[path] may hold statuses to return first.
  function world({ replies = {}, pages = { 1: [box(1), box(2)], 2: [box(1), box(2)] }, cancelAfter = Infinity } = {}) {
    const w = { got: [], calls: [], saved: null, waited: 0, page: 0 };
    w.deps = {
      pageCount: Object.keys(pages).length,
      renderPage: async (n) => { w.page = n; return { image: `p${n}`, crop: (b) => `p${n}q${b.questionNumber}` }; },
      post: async (path, body) => {
        w.calls.push(body.pageBase64 || body.imageBase64);
        const r = replies[path]?.shift();
        if (r) return { data: null, ...r };
        if (path === '/api/detect-boxes') return { status: 200, data: { boxes: pages[body.pageBase64.slice(1)] } };
        return { status: 200, data: { question: question(body.imageBase64) } };
      },
      onQuestion: async (q, key) => { w.got.push([q.text, key]); },
      onStatus: () => {}, saveJob: (j) => { w.saved = structuredClone(j); },
      sleep: async (ms) => { w.waited += ms; }, isCancelled: () => w.got.length >= cancelAfter,
    };
    return w;
  }
  const texts = (w) => w.got.map((g) => g[0]);
  const ALL = ['Qp1q1', 'Qp1q2', 'Qp2q1', 'Qp2q2'];

  test('a failure keeps what was read; running again finishes without repeating', async () => {
    const w = world({ replies: { '/api/parse-cropped': [null, null, { status: 0 }] } });
    await assert.rejects(runAiImport(newJob('J'), w.deps), (e) => e.reason === 'network');
    assert.deepEqual(texts(w), ALL.slice(0, 2));
    const again = world();
    const r = await runAiImport(w.saved, again.deps);
    assert.deepEqual(texts(again), ALL.slice(2));
    assert.deepEqual(r, { read: 2, skipped: [] });
    assert.deepEqual(again.calls, ['p2q1', 'p2q2'], 'neither pages nor questions are read twice');
    assert.equal(again.saved.completed, true);
    assert.equal(new Set([...w.got, ...again.got].map((g) => g[1])).size, 4, 'every question has its own key');
  });

  test('the API rate limit is waited out, not failed', async () => {
    const w = world({ replies: { '/api/parse-cropped': [null, { status: 429, retryAfter: 700 }] } });
    const r = await runAiImport(newJob('J'), w.deps);
    assert.deepEqual(texts(w), ALL);
    assert.equal(r.skipped.length, 0);
    assert.ok(w.waited >= 700_000);
  });

  test('a busy provider stops the import after a few tries; it can be resumed', async () => {
    const w = world({ replies: { '/api/detect-boxes': [null, { status: 503 }, { status: 503 }, { status: 503 }] } });
    await assert.rejects(runAiImport(newJob('J'), w.deps), (e) => e.reason === 'busy');
    assert.deepEqual(texts(w), ALL.slice(0, 2));
  });

  test('unreadable questions and pages are listed, the rest is imported, and only they are tried again', async () => {
    const w = world({ replies: { '/api/parse-cropped': [{ status: 502 }, { status: 502 }], '/api/detect-boxes': [null, { status: 502 }, { status: 502 }] } });
    const r = await runAiImport(newJob('J'), w.deps);
    assert.deepEqual(texts(w), ['Qp1q2']);
    assert.deepEqual(r.skipped.map((s) => [s.page, s.box]), [[1, 1], [2, undefined]]);
    assert.equal(w.saved.completed, false);
    const again = world();
    await runAiImport(w.saved, again.deps);
    assert.deepEqual(texts(again), ['Qp1q1', 'Qp2q1', 'Qp2q2']);
  });

  test('cancelling keeps what was read', async () => {
    const w = world({ cancelAfter: 1 });
    await assert.rejects(runAiImport(newJob('J'), w.deps), (e) => e.reason === 'cancelled');
    assert.deepEqual(texts(w), ALL.slice(0, 1));
  });

  test('incomplete or malformed boxes are listed, not read', async () => {
    const w = world({ pages: { 1: [box(1, { isValid: false }), box(2, { xmax: 'x' }), box(3)] } });
    const r = await runAiImport(newJob('J'), w.deps);
    assert.deepEqual(texts(w), ['Qp1q3']);
    assert.equal(r.skipped.length, 2);
    assert.equal(isUsableBox(null), false);
  });

  test('a reply is checked before it becomes a question', () => {
    const ok = normalizeAiQuestion({ ...question(1), options: ['a', 2, 'c'], correct_option_index: '2', difficulty: 'Qiyin', points: 9, status: 'published', id: 'x' });
    assert.deepEqual([ok.options, ok.correct_option_index, ok.difficulty, ok.importErrors], [['a', '2', 'c', ''], 2, 'hard', undefined]);
    assert.ok(!('points' in ok) && !('status' in ok) && !('id' in ok));
    for (const bad of [null, {}, { text: ' ' }]) assert.equal(normalizeAiQuestion(bad), null);
    for (const i of [null, 7, -1, 'C', 1.5]) {
      const q = normalizeAiQuestion({ ...question(1), correct_option_index: i });
      assert.equal(q.correct_option_index, null, String(i));
      assert.ok(q.importErrors.length);
    }
    assert.ok(normalizeAiQuestion(question(1), { hasImage: true }).importNote);
  });
});

describe('unsaved questions', () => {
  function memory() {
    const m = new Map();
    return { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  }
  test('a refresh of the list keeps them; saved ones are not doubled', () => {
    const drafts = [{ id: 'd1', isNew: true, text: 'draft' }, { id: 'd2', isNew: true }];
    assert.deepEqual(mergeQuestions([{ id: 'r1' }, { id: 'd2' }], [{ id: 'r1', text: 'old' }, { id: 'gone' }, ...drafts]).map((q) => q.id), ['r1', 'd2', 'd1']);
  });
  test('stored per admin and test, in order; removed one by one', () => {
    const s = memory();
    const a = draftStore(s, 'admin1', 't1');
    a.put({ id: 'y', isNew: true, draftOrder: 2 });
    a.put({ id: 'x', isNew: true, draftOrder: 1 });
    draftStore(s, 'admin1', 't2').put({ id: 'z', isNew: true });
    assert.deepEqual(a.load().map((q) => q.id), ['x', 'y']);
    assert.deepEqual(draftStore(s, 'admin2', 't1').load(), []);
    a.remove('x');
    assert.deepEqual(a.load().map((q) => q.id), ['y']);
    assert.deepEqual(a.fromEvent({ key: 'admin_draft:admin1:t1:y', newValue: null }), { id: 'y', draft: null });
    assert.equal(a.fromEvent({ key: 'other', newValue: null }), null);
  });
  test('full or blocked storage is reported, not thrown', () => {
    const broken = draftStore({ setItem() { throw new Error('quota'); }, getItem() { throw new Error('x'); }, get length() { throw new Error('x'); } }, 'a', 't');
    assert.equal(broken.put({ id: 'x' }), false);
    assert.deepEqual(broken.load(), []);
  });
  test('only changed fields are written', () => {
    const was = { id: 1, text: 'a', topic: null, options: ['1'], updated_at: 'T' };
    assert.deepEqual(changedFields(was, { ...was, topic: '', options: ['1'], updated_at: 'U' }), {});
    assert.deepEqual(changedFields(was, { ...was, text: 'b', options: ['2'] }), { text: 'b', options: ['2'] });
  });
  test('the same import gives the same ids', async () => {
    const id = await uuidFrom('job:1:0');
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(id, await uuidFrom('job:1:0'));
    assert.notEqual(id, await uuidFrom('job:1:1'));
    assert.equal(await fileHash(new Uint8Array([1, 2]).buffer), await fileHash(new Uint8Array([1, 2]).buffer));
  });
});

// The views themselves have no component test setup in this project; these checks keep the
// wiring that the browser tests relied on.
describe('question editor wiring', () => {
  const read = (p) => fs.readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
  const manager = read('pages/Admin/views/AdminQuestionsManager.jsx');
  test('a dialog does not take the focus back on every keystroke', () => {
    const src = read('components/ui/Modal.jsx');
    assert.match(src, /lastFocus\.current\?\.focus\?\.\(\);\s*};\s*}, \[open\]\);/);
  });
  test('refreshing merges, status changes check the version, saving is repeatable', () => {
    assert.match(manager, /setQuestions\(\(prev\) => mergeQuestions\(data, prev\)\)/);
    assert.match(manager, /update\(\{ status, updated_at[^;]*\.eq\('updated_at', q\.updated_at\)/s);
    assert.match(manager, /upsert\(inserts, \{ onConflict: 'id', ignoreDuplicates: true \}\)/);
  });
  test('a bulk change writes only the fields that were filled in', () => {
    assert.match(manager, /if \(bulkTopic\.trim\(\)\) patch\.topic/);
    assert.match(manager, /if \(bulkDifficulty\) patch\.difficulty/);
  });
  test('new papers go to the private bucket', () => {
    assert.match(manager, /storage\.from\('exam-pdfs'\)\.upload/);
    assert.doesNotMatch(manager, /test-pdfs\//);
  });
});
