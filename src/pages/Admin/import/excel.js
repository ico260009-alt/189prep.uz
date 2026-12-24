// Reads questions from a spreadsheet. A row whose answer cannot be read for certain keeps
// all its content but gets no key: it is listed with the reason, and it cannot be saved or
// approved until an admin sets the answer.

import { questionError } from '../validate.js';

const clean = (v) => String(v ?? '').replace(/[\u00a0\s]+/g, ' ').trim();
const lower = (v) => clean(v).toLowerCase().replace(/[‘’ʻʼ`´′]/g, "'");

// Cell values as text, from a SheetJS workbook read with READ_OPTIONS. Dates are reported,
// not converted: Excel turns a typed "1/2" into a date, so the admin has to look at it.
export const READ_OPTIONS = { cellDates: true };
export function sheetRows(XLSX, workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = [];
  if (!sheet?.['!ref']) return rows;
  const range = XLSX.utils.decode_range(sheet['!ref']);
  for (let r = range.s.r; r <= range.e.r; r += 1) {
    const cells = [];
    const suspect = [];
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      let text = '';
      if (cell && cell.v !== undefined && cell.v !== null) {
        text = String(cell.v);
        if (cell.t === 'e') { text = ''; suspect.push(cells.length); }
        else if (cell.t === 'd') { text = cell.w || cell.v.toISOString().slice(0, 10); suspect.push(cells.length); }
        else if (cell.t === 'n' && /%\s*$/.test(cell.w || '')) text = cell.w.trim();
      }
      cells.push(text);
    }
    rows.push({ number: r + 1, cells, suspect });
  }
  return rows;
}

const CYRILLIC_LOOKALIKE = { А: 'A', В: 'B', С: 'C', Е: 'E' };

// Column of an answer option: "A varianti", "A) variant", "Вариант А", "B".
function optionLetter(header) {
  const m = /^(?:variant|вариант)?\s*\(?([a-fабвгде])[).]?\s*(?:-?\s*(?:varianti?|вариант))?(?:\s*\(.*\))?$/u.exec(header);
  return m ? m[1].toUpperCase() : null;
}

function columnOf(raw) {
  const h = lower(raw);
  if (!h) return null;
  const ru = /рус|на русском|\bru\b|ruscha/.test(h);
  if (/tushuntir|izoh|yechim|explanation|объяснен|пояснен|решени/.test(h)) return ru || /объяснен|пояснен|решени/.test(h) ? 'explanation_ru' : 'explanation_uz';
  if (/to'g'ri javob|javob|ответ|answer/.test(h)) return 'answer';
  if (/mavzu|тема|topic/.test(h)) return 'topic';
  if (/qiyin|сложн|difficulty|daraja/.test(h)) return 'difficulty';
  if (/на русском языке|текст вопроса/.test(h) || (ru && /savol/.test(h))) return 'ru';
  if (/savol matni|o'zbek tilida/.test(h)) return 'uz';
  const letter = optionLetter(h);
  return letter ? { letter } : null;
}

const DIFFICULTY = [
  [/^(oson|yengil|easy|легк|лёгк|прост|1$)/, 'easy'],
  [/^(o'rta|medium|средн|2$)/, 'medium'],
  [/^(qiyin|murakkab|hard|сложн|трудн|3$)/, 'hard'],
];
// 'easy' | 'medium' | 'hard', or null when the value is not recognised.
export function readDifficulty(value) {
  const v = lower(value);
  return DIFFICULTY.find(([re]) => re.test(v))?.[1] ?? null;
}

// А Б В Г (letters of the Russian alphabet) or А В С Д (Latin letters typed on a Cyrillic
// layout)? "В" is the third option in one and the second in the other.
export function letterScheme(letters) {
  const has = (l) => letters.includes(l);
  const russian = has('Б') || has('Г');
  const latin = has('С') || letters.some((l) => /[A-F]/.test(l));
  if (russian && has('С')) return 'mixed';
  if (russian) return 'russian';
  return latin || has('В') ? 'latin' : 'unknown';
}

function letterIndex(letter, scheme) {
  if (/[A-F]/.test(letter)) return 'ABCDEF'.indexOf(letter);
  if (letter === 'А') return 0;
  if (scheme === 'russian') return 'АБВГДЕ'.indexOf(letter);
  if (letter === 'Д') return scheme === 'mixed' ? -1 : 3;
  if (letter === 'Б') return scheme === 'mixed' ? 1 : -1;
  if (scheme !== 'latin') return -1;
  return 'ABCDEF'.indexOf(CYRILLIC_LOOKALIKE[letter] || '?');
}

const stripAnswerWord = (raw) => clean(raw).replace(/^(to['‘’ʻʼ`]g['‘’ʻʼ`]ri javob|javob|ответ|answer)\s*[:=-]?\s*/i, '');
function leadingLetter(raw) {
  const t = stripAnswerWord(raw).toUpperCase();
  const m = /^\(?([A-FАБВГДЕС])\)?[).:]?(?:\s*-?\s*(?:VARIANTI?|ВАРИАНТ))?$/u.exec(t) || /^(?:VARIANT|ВАРИАНТ)\s*\(?([A-FАБВГДЕС])\)?[).]?$/u.exec(t);
  return m ? m[1] : null;
}

// Reads an answer cell. Returns { index } or { error } in Uzbek.
export function readAnswerKey(raw, options, scheme = 'latin') {
  const text = clean(raw);
  if (!text) return { error: 'to‘g‘ri javob ko‘rsatilmagan' };
  const same = (a, b) => lower(a).replace(',', '.') === lower(b).replace(',', '.');
  const candidates = new Set();

  const letter = leadingLetter(text);
  if (letter) {
    const i = letterIndex(letter, scheme);
    if (i < 0) return { error: `“${text}” harfi qaysi variant ekani noaniq` };
    candidates.add(i);
  } else {
    // "C) 45": the letter and the text have to agree.
    const m = /^\(?([A-FАБВГДЕС])[).:]\s*(.+)$/iu.exec(stripAnswerWord(text));
    if (m) {
      const i = letterIndex(m[1].toUpperCase(), scheme);
      if (i >= 0 && options[i] !== undefined && same(options[i], m[2])) return { index: i };
      return { error: `“${text}” hech bir variantga mos emas` };
    }
  }
  options.forEach((o, i) => { if (clean(o) !== '' && same(o, text)) candidates.add(i); });
  // "3" may mean the third option as well as an option that reads "3".
  if (/^[1-6]$/.test(text) && candidates.size > 0) candidates.add(Number(text) - 1);

  if (candidates.size === 0) return { error: `“${text}” hech bir variantga mos emas (A, B, C yoki D yozing)` };
  if (candidates.size > 1) return { error: `“${text}” bir nechta variantga mos keladi` };
  const [index] = candidates;
  if (options[index] === undefined || clean(options[index]) === '') return { error: `“${text}” ko‘rsatilgan, lekin bu variant bo‘sh` };
  return { index };
}

// rows: from sheetRows. Returns { error } when the sheet has no question column, else
// { questions, problems: [{ row, message }] }. Every question carries its row number and,
// when it needs attention, importErrors.
export function parseQuestionRows(rows) {
  const headerAt = rows.findIndex((r) => r.cells.some((c) => ['uz', 'ru'].includes(columnOf(c))));
  if (headerAt === -1) return { error: 'Excel faylida “Savol matni” ustuni topilmadi.' };
  const columns = rows[headerAt].cells.map(columnOf);
  const find = (name) => columns.indexOf(name);
  const optionColumns = columns.map((c, at) => ({ at, letter: c?.letter })).filter((c) => c.letter);
  const headerScheme = letterScheme(optionColumns.map((c) => c.letter));
  for (const c of optionColumns) c.index = letterIndex(c.letter, headerScheme === 'unknown' ? 'latin' : headerScheme);

  const body = rows.slice(headerAt + 1).filter((r) => r.cells.some((c) => clean(c) !== ''));
  const answerAt = find('answer');
  const answerLetters = answerAt === -1 ? [] : body.map((r) => leadingLetter(r.cells[answerAt])).filter(Boolean);
  const allLetters = [...answerLetters, ...optionColumns.map((c) => c.letter)].filter((l) => /[А-Я]/.test(l));
  // One Cyrillic letter in the whole file is too little to tell the alphabet by.
  const guessed = allLetters.length ? letterScheme(allLetters) : 'latin';
  const scheme = guessed === 'russian' && new Set(allLetters).size < 2 ? 'latin' : guessed;

  const questions = [];
  const problems = [];
  if (answerAt === -1) problems.push({ row: rows[headerAt].number, message: '“To‘g‘ri javob” ustuni topilmadi' });

  for (const row of body) {
    const cell = (name) => { const at = find(name); return at === -1 ? '' : clean(row.cells[at]); };
    const block = (name) => { const at = find(name); return at === -1 ? '' : String(row.cells[at]).trim(); };
    const uz = block('uz');
    const ru = block('ru');
    if (!uz && !ru) {
      problems.push({ row: row.number, message: 'savol matni yo‘q, qator olinmadi' });
      continue;
    }
    const errors = [];
    const options = [];
    for (const c of optionColumns) {
      const value = String(row.cells[c.at]).trim();
      if (c.index >= 0 && (c.index < 4 || value !== '')) options[c.index] = value;
    }
    for (let i = 0; i < Math.max(2, options.length); i += 1) options[i] ??= '';
    if (options.filter((o) => o !== '').length < 2) errors.push('kamida ikkita variant kerak');
    const used = columns.map((c, at) => (c ? at : -1));
    if (row.suspect.some((at) => used.includes(at))) errors.push('katakda sana yoki Excel xatosi bor (masalan, 1/2 sanaga aylangan bo‘lishi mumkin)');

    const key = answerAt === -1 ? { error: 'to‘g‘ri javob ko‘rsatilmagan' } : readAnswerKey(row.cells[answerAt], options, scheme);
    if (key.error) errors.push(key.error);
    const keyIndex = errors.length ? null : key.index;
    // Blank or repeated options. The key itself was read, so it stays.
    const text = uz && ru && uz !== ru ? `${uz}\n\n(Rus): ${ru}` : uz || ru;
    const incomplete = errors.length ? null : questionError({ question_type: 'mcq', text, options, correct_option_index: keyIndex });
    if (incomplete) errors.push(incomplete);
    const difficulty = readDifficulty(cell('difficulty'));
    if (cell('difficulty') && !difficulty) problems.push({ row: row.number, message: `qiyinlik “${cell('difficulty')}” tushunarsiz, “O‘rtacha” qo‘yildi` });

    for (const message of errors) problems.push({ row: row.number, message });
    questions.push({
      row: row.number,
      text,
      options,
      correct_option_index: keyIndex,
      topic: cell('topic'),
      difficulty: difficulty || 'medium',
      explanation_uz: block('explanation_uz'),
      explanation_ru: block('explanation_ru'),
      importErrors: errors.length ? errors : undefined,
    });
  }
  return { questions, problems };
}
