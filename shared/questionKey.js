// The one place that decides what a question's answer key is and whether it can be graded.
// Used by grading (lib/scoring.js), the admin editor and the readiness check. The same rules
// exist in SQL (question_correct_index, question_key_problem and question_content_problem,
// migrations 012 and 013); the tests in tests/db run one table of cases through both.
import { ambiguousAnswerKey, answerReadings, plainNumberText, writtenAnswerOptions } from './writtenAnswer.js';

export const CHOICE_TYPES = ['mcq', 'matching', 'true_false'];
export const isChoice = (type) => CHOICE_TYPES.includes(type || 'mcq');

export function parseOptions(options) {
  if (typeof options === 'string') {
    try { return JSON.parse(options); } catch { return null; }
  }
  return options;
}

// The exact values a numeric answer or key can have: [] when it is not a number, two for an
// ambiguous "1,250" (see writtenAnswer.js). { n, d }: n / 10^d. No floating point, so the
// result does not depend on rounding and equals PostgreSQL's numeric.
export function numberValues(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return [];
  return answerReadings(value).flatMap((text) => {
    const m = /^([-+]?)(\d*)(?:[.,](\d*))?(?:e([-+]?\d{1,3}))?$/.exec(text);
    if (!m || (m[2] === '' && !m[3])) return [];
    const digits = BigInt(m[2] + (m[3] || ''));
    const d = (m[3] || '').length - Number(m[4] || 0);
    const n = (m[1] === '-' ? -digits : digits) * 10n ** BigInt(Math.max(0, -d));
    return [{ n, d: Math.max(0, d) }];
  });
}

// |answer - key| <= tolerance, exactly and including the limit itself. No other allowance.
// A tolerance that is missing, negative or not a number counts as 0.
export function numberWithin(answer, key, tolerance) {
  const [t] = numberValues(tolerance ?? 0);
  const limit = t && t.n > 0n ? t : { n: 0n, d: 0 };
  return numberValues(key).some((k) => numberValues(answer).some((a) => {
    const d = Math.max(k.d, a.d, limit.d);
    const at = (x) => x.n * 10n ** BigInt(d - x.d);
    const diff = at(a) - at(k);
    return (diff < 0n ? -diff : diff) <= at(limit);
  }));
}

// "2,5" and "2.5" both mean 2.5. Null when the value is not a plain number.
export function parseNumber(value) {
  const [v] = numberValues(value);
  return v ? Number(`${v.n}e-${v.d}`) : null;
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

// The two parts of a multipart answer or key as text. 0 is an answer; only a missing, null
// or blank part is empty.
export function multipartParts(value) {
  let v = value;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  const part = (p) => (typeof p === 'string' || typeof p === 'number' ? String(p).trim() : '');
  return v && typeof v === 'object' && !Array.isArray(v) ? { a: part(v.a), b: part(v.b) } : { a: '', b: '' };
}

// Why a question cannot be graded ('no_key', 'ambiguous_key', 'options', 'key_range',
// 'tolerance'), or null.
export function questionKeyProblem(q) {
  const type = q?.question_type || 'mcq';
  const options = parseOptions(q?.options);
  const count = Array.isArray(options) ? options.length : 0;
  const text = String(q?.correct_answer_text ?? '');
  if (isChoice(type)) {
    if (type === 'true_false' && count !== 2) return 'options';
    return correctOptionIndex(q) === null ? 'no_key' : null;
  }
  if (type === 'numeric') {
    const values = numberValues(text);
    if (values.length !== 1) return values.length ? 'ambiguous_key' : 'no_key';
    const t = Number(q.answer_tolerance ?? 0);
    return Number.isFinite(t) && t >= 0 ? null : 'tolerance';
  }
  if (type === 'multi_select') {
    const key = parseIndexList(text);
    if (!key) return 'no_key';
    return key.some((i) => i >= count) ? 'key_range' : null;
  }
  if (type === 'written') {
    if (writtenAnswerOptions(text).length === 0) return 'no_key';
    return ambiguousAnswerKey(text) ? 'ambiguous_key' : null;
  }
  if (type === 'multipart_ab') {
    const { a, b } = multipartParts(text);
    if (a === '' || b === '') return 'no_key';
    return [a, b].some((p) => answerReadings(p).length > 1) ? 'ambiguous_key' : null;
  }
  return null; // essay
}

// An option as a student sees it, for "is it blank" and "are two the same". Deliberately
// careful with mathematics: spaces, minus signs, $...$ around the whole option and a decimal
// comma do not make options different, everything else does ("1/2" and "0.5", "x" and "X",
// "2.0" and "2", "1,250" and "1.250" are all different options).
export function optionText(option) {
  const strip = (t) => (/^\$[^$]*\$$|^\\\(([^\\]|\\[^()])*\\\)$/.test(t) ? t.slice(t[0] === '$' ? 1 : 2, t[0] === '$' ? -1 : -2) : t);
  const t = plainNumberText(strip(plainNumberText(option)));
  return /^[-+]?\d+,\d+$/.test(t) && !/^[-+]?[1-9]\d{0,2},\d{3}$/.test(t) ? t.replace(',', '.') : t;
}

const TAGS = /<\/?(p|br|div|span)( [^>]*)?\/?>|&nbsp;/gi;

// Why a question cannot be shown to a student as it is, or null:
//   'no_text'            nothing is asked
//   'options'            fewer than two options, or not a list of texts
//   'empty_correct'      the correct option is blank
//   'empty_option'       another option is blank
//   'duplicate_options'  two options say the same, so one right answer is marked wrong
// Formats whose content is elsewhere stay possible:
//   - pdf (the exam has a PDF paper): the student sees only letters next to the PDF;
//   - a question with an image may have no text, and options that are all blank;
//   - matching: the letters may refer to a list in the question, so options may be blank.
export function questionContentProblem(q, { pdf = false } = {}) {
  const type = q?.question_type || 'mcq';
  const image = String(q?.image_url ?? '').trim() !== '';
  if (!pdf && !image && plainNumberText(String(q?.text ?? '').replace(TAGS, ' ')) === '') return 'no_text';
  if (!isChoice(type) && type !== 'multi_select') return null;
  const options = parseOptions(q?.options);
  if (!Array.isArray(options) || options.length < 2 || options.some((o) => o !== null && typeof o === 'object')) return 'options';
  if (pdf) return null;
  const texts = options.map(optionText);
  const blank = texts.filter((t) => t === '').length;
  if (blank > 0 && type !== 'matching' && !(image && blank === texts.length)) {
    const key = type === 'multi_select' ? parseIndexList(String(q.correct_answer_text ?? '')) || [] : [correctOptionIndex(q)];
    return key.some((i) => texts[i] === '') ? 'empty_correct' : 'empty_option';
  }
  const shown = texts.filter((t) => t !== '');
  return new Set(shown).size < shown.length ? 'duplicate_options' : null;
}

export const questionProblem = (q, context) => questionKeyProblem(q) ?? questionContentProblem(q, context);
