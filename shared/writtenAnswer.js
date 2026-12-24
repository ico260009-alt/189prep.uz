// Comparing written answers with the answer key. Used by exam grading (lib/scoring.js);
// practice checking applies the same rules in SQL (supabase/migrations/011 and 013).
//
// Numbers
//   - A comma between two digits is a decimal comma, as is a point: "3,5" = "3.5".
//   - Thousands may be grouped with spaces ("1 250"), or with commas when nothing else is
//     possible: two or more groups ("1,250,000") or a decimal point after them ("1,250.5").
//   - One comma before exactly three digits ("1,250", "2,125") is ambiguous: 1.25 or 1250.
//     Such a key cannot be approved (ambiguousAnswerKey, question_key_problem); the admin
//     writes 1.25 or 1250. Where one is met all the same, in a paper already handed out or in
//     a student's answer, both readings count, whatever the digits are.
//
// Lists
//   - Commas in a key separate accepted answers, except inside brackets and between two
//     digits: "5, 6" is a list, "5,6" is 5.6. Three or more numbers without spaces are a list
//     ("1,2,3"). "100,200,300" could be a list or a number, so it is ambiguous too.
//
// Otherwise
//   - Case, apostrophe style (o‘ o' oʻ), minus signs, spaces and superscripts do not matter.
//   - A decimal and a fraction of equal value match ("0,5" = "1/2"). Two different
//     fractions do not, nor does an unreduced fraction ("50/100" is neither "1/2" nor "0.5").
//
// tests/fixtures/written-answers.json and grading-parity.json run through both engines.

const SPACES = /[\t-\r \u00a0\u2000-\u200b\u202f\u205f\u3000]+/g;
const MINUS = /[\u2212\u2013\u2014\u2010\u2011\ufe63\uff0d]/g;
const APOSTROPHES = /[\u2018\u2019\u201b\u02bb\u02bc\u02b9\u0060\u00b4\u2032\uff07]/g;
const SUPERSCRIPTS = '\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b';

// Unifies minus signs and spaces, and joins digit groups: "−1 000" -> "-1000".
export function plainNumberText(value) {
  const t = String(value ?? '').replace(MINUS, '-').replace(SPACES, ' ').trim();
  return /^[-+]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(t) ? t.replaceAll(' ', '') : t;
}

function normalText(value) {
  return plainNumberText(value).replace(APOSTROPHES, "'").toLowerCase()
    .replace(new RegExp(`[${SUPERSCRIPTS}]+`, 'g'), (run) => `^${[...run].map((c) => '0123456789+-'[SUPERSCRIPTS.indexOf(c)]).join('')}`);
}
const tidy = (t) => t.replace(/\s*([-+*/^=<>(),;:[\]{}|≤≥≠])\s*/g, '$1');

// A run of digits, commas and points with a decimal point. grouped: how to read "1,250".
function readRun(run, grouped) {
  if (/^[1-9]\d{0,2}((,\d{3}){2,}|(,\d{3})+\.\d+)$/.test(run)) return run.replaceAll(',', '');
  if (/^\d*,\d+$/.test(run)) return run.replace(',', grouped && /^[1-9]\d{0,2},\d{3}$/.test(run) ? '' : '.');
  return run;
}

// Everything a single answer can mean, spelled one way: one text, or two when it holds an
// ambiguous number. A comma with a space next to it separates, so it is kept apart (\u0001).
export function answerReadings(value) {
  const t = normalText(value);
  if (/[([{]/.test(t)) return [tidy(t)];
  const marked = tidy(t.replace(/\s+,\s*|\s*,\s+/g, ',\u0001'));
  const read = (grouped) => marked.replace(/[0-9.,]+/g, (run) => readRun(run, grouped));
  return [...new Set([read(false), read(true)])];
}

// { n, d } for a plain number or a simple fraction, else null.
function rational(text) {
  if (text.length > 40) return null;
  if (/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(text)) {
    const [whole, frac = ''] = text.replace(/^[-+]/, '').split('.');
    const n = BigInt(whole + frac || '0');
    return { n: text[0] === '-' ? -n : n, d: 10n ** BigInt(frac.length) };
  }
  if (/^[-+]?\d+\/\d+$/.test(text)) {
    const [n, d] = text.replace(/^\+/, '').split('/').map(BigInt);
    return d === 0n ? null : { n, d };
  }
  return null;
}

const gcd = (x, y) => (y === 0n ? (x < 0n ? -x : x) : gcd(y, x % y));

function sameReading(k, a) {
  if (k === a) return true;
  if (k.includes('/') && a.includes('/')) return false;
  const kr = rational(k);
  const ar = rational(a);
  if (!kr || !ar || (a.includes('/') && gcd(ar.n, ar.d) !== 1n)) return false;
  return kr.n * ar.d === ar.n * kr.d;
}

// True when two single answers mean the same.
export function sameWrittenAnswer(key, answer) {
  const k = tidy(normalText(key));
  const a = tidy(normalText(answer));
  if (k === '' || a === '') return false;
  return k === a || answerReadings(key).some((x) => answerReadings(answer).some((y) => sameReading(x, y)));
}

// A key cut at its separating commas: not inside brackets, not between two digits.
function keyParts(key) {
  const k = String(key ?? '').trim();
  const parts = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < k.length; i += 1) {
    const ch = k[i];
    if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0 && !(/\d/.test(k[i - 1] || '') && /\d/.test(k[i + 1] || ''))) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

const NUMBER_LIST = /^[-+]?[\d./]+(,[-+]?[\d./]+){2,}$/;
const GROUPED = /^[-+]?[1-9]\d{0,2}(,\d{3}){2,}$/;
const ONLY_GROUPED = /,0\d\d(,|$)/; // nobody lists the answers 000 or 050

// The accepted answers listed in a key.
export function writtenAnswerOptions(key) {
  return keyParts(key).flatMap((p) => {
    if (!NUMBER_LIST.test(p)) return [p];
    if (!GROUPED.test(p)) return p.split(',');
    return ONLY_GROUPED.test(p) ? [p] : [...p.split(','), p];
  }).filter((p) => p !== '');
}

// Can the key be read in two ways? Then a person has to say which one is meant.
export function ambiguousAnswerKey(key) {
  return keyParts(key).some((p) => (GROUPED.test(p) && !ONLY_GROUPED.test(p)) || (!NUMBER_LIST.test(p) && answerReadings(p).length > 1));
}

export function writtenAnswerMatches(key, answer) {
  return writtenAnswerOptions(key).some((o) => sameWrittenAnswer(o, answer));
}
