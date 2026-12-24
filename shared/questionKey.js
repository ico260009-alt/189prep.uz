// The one place that decides what a question's answer key is and whether it can be graded.
// Used by grading (lib/scoring.js), the admin editor and the readiness check. The same rules
// exist in SQL (question_correct_index and question_key_problem, migration 012);
// tests/db/exam_content_integrity.test.js runs one table of cases through both.
import { plainNumberText, writtenAnswerOptions } from './writtenAnswer.js';

export const CHOICE_TYPES = ['mcq', 'matching', 'true_false'];
export const isChoice = (type) => CHOICE_TYPES.includes(type || 'mcq');

export function parseOptions(options) {
  if (typeof options === 'string') {
    try { return JSON.parse(options); } catch { return null; }
  }
  return options;
}

const NUMBER_RE = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$/;

// "2,5" and "2.5" both mean 2.5. Returns null when the text is not a plain number.
export function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = plainNumberText(value).replace(',', '.');
  if (!NUMBER_RE.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// Option indexes from [0,2], "[0,2]" or "0, 2"; null when malformed. Sorted, unique.
export function parseIndexList(value) {
  let list = value;
  if (typeof value === 'string') {
    const t = value.replace(/[[\]\s]/g, '');
    if (!/^\d{1,3}(,\d{1,3})*$/.test(t)) return null;
    list = t.split(',').map(Number);
  }
  if (!Array.isArray(list) || list.length === 0 || list.length > 50) return null;
  if (!list.every((n) => Number.isInteger(n) && n >= 0 && n < 1000)) return null;
  return [...new Set(list)].sort((a, b) => a - b);
}

// The index of the correct option of a single-choice question, or null when it has no
// usable key. The marked index decides. Older rows that hold only the text of the answer
// use the one option with that text. An answer is never compared with option text: with
// options 1, 2, 3, 4 the index 3 and the text "3" are different options.
export function correctOptionIndex(q) {
  const options = parseOptions(q?.options);
  if (!Array.isArray(options)) return null;
  const marked = q.correct_option_index;
  if (marked !== null && marked !== undefined) {
    const i = Number(marked);
    return Number.isInteger(i) && i >= 0 && i < options.length ? i : null;
  }
  const text = String(q.correct_answer_text ?? '').trim();
  if (text === '') return null;
  const same = options.flatMap((o, i) => (o !== null && String(o).trim() === text ? [i] : []));
  return same.length === 1 ? same[0] : null;
}

// Why a question cannot be graded ('no_key', 'options', 'key_range', 'tolerance'), or null.
export function questionKeyProblem(q) {
  const type = q?.question_type || 'mcq';
  const options = parseOptions(q?.options);
  const count = Array.isArray(options) ? options.length : 0;
  const text = q?.correct_answer_text ?? '';
  if (isChoice(type)) {
    if (type === 'true_false' && count !== 2) return 'options';
    return correctOptionIndex(q) === null ? 'no_key' : null;
  }
  if (type === 'numeric') {
    if (parseNumber(String(text)) === null) return 'no_key';
    return Number(q.answer_tolerance ?? 0) < 0 ? 'tolerance' : null;
  }
  if (type === 'multi_select') {
    const key = parseIndexList(String(text));
    if (!key) return 'no_key';
    return key.some((i) => i >= count) ? 'key_range' : null;
  }
  if (type === 'written') return writtenAnswerOptions(text).length === 0 ? 'no_key' : null;
  if (type === 'multipart_ab') {
    let key = null;
    try { key = JSON.parse(text); } catch { /* not JSON */ }
    return ['a', 'b'].every((p) => String(key?.[p] ?? '').trim() !== '') ? null : 'no_key';
  }
  return null; // essay
}
