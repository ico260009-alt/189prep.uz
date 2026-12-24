// Comparing written answers with the answer key. Used by exam grading (lib/scoring.js);
// practice checking applies the same rules in SQL (supabase/migrations/011).
//
//   - Commas in a key separate accepted answers, except inside brackets and between two
//     digits: "3,5" is the number 3.5, while "5, 6" and "1,2,3" are lists.
//   - Case, apostrophe style (o‘ o' oʻ), minus signs, spaces, superscripts and a decimal
//     comma or point do not matter.
//   - A decimal and a fraction of equal value match ("0,5" = "1/2"). Two different
//     fractions do not, nor does an unreduced fraction ("50/100" is neither "1/2" nor "0.5").

const SPACES = /[\t-\r \u00a0\u2000-\u200b\u202f\u205f\u3000]+/g;
const MINUS = /[\u2212\u2013\u2014\u2010\u2011\ufe63\uff0d]/g;
const APOSTROPHES = /[\u2018\u2019\u201b\u02bb\u02bc\u02b9\u0060\u00b4\u2032\uff07]/g;
const SUPERSCRIPTS = '\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079\u207a\u207b';

// Unifies minus signs and spaces, and joins digit groups: "−1 000" -> "-1000".
export function plainNumberText(value) {
  const t = String(value ?? '').replace(MINUS, '-').replace(SPACES, ' ').trim();
  return /^[-+]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(t) ? t.replaceAll(' ', '') : t;
}

function answerText(value) {
  let t = plainNumberText(value).replace(APOSTROPHES, "'").toLowerCase();
  t = t.replace(new RegExp(`[${SUPERSCRIPTS}]+`, 'g'), (run) => `^${[...run].map((c) => '0123456789+-'[SUPERSCRIPTS.indexOf(c)]).join('')}`);
  t = t.replace(/\s*([-+*/^=<>(),;:[\]{}|≤≥≠])\s*/g, '$1');
  // One comma between digits is a decimal comma, unless it can only group thousands ("1,000").
  if (!/[([{]/.test(t) && (t.match(/\d,(?=\d)/g) || []).length === 1 && !/^[-+]?[1-9]\d{0,2},\d\d0$/.test(t)) {
    t = t.replace(/(\d),(\d)/, '$1.$2');
  }
  return t;
}

// { n, d } for a plain number or a simple fraction, else null.
function rational(text) {
  if (text.length > 40) return null;
  const t = /^[-+]?\d{1,3}(,\d{3})+$/.test(text) ? text.replaceAll(',', '') : text;
  if (/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(t)) {
    const [whole, frac = ''] = t.replace(/^[-+]/, '').split('.');
    const n = BigInt(whole + frac || '0');
    return { n: t[0] === '-' ? -n : n, d: 10n ** BigInt(frac.length) };
  }
  if (/^[-+]?\d+\/\d+$/.test(t)) {
    const [n, d] = t.replace(/^\+/, '').split('/').map(BigInt);
    return d === 0n ? null : { n, d };
  }
  return null;
}

const gcd = (x, y) => (y === 0n ? (x < 0n ? -x : x) : gcd(y, x % y));

// True when two single answers mean the same.
export function sameWrittenAnswer(key, answer) {
  const k = answerText(key);
  const a = answerText(answer);
  if (k === '' || a === '') return false;
  if (k === a) return true;
  if (k.includes('/') && a.includes('/')) return false;
  const kr = rational(k);
  const ar = rational(a);
  if (!kr || !ar || (a.includes('/') && gcd(ar.n, ar.d) !== 1n)) return false;
  return kr.n * ar.d === ar.n * kr.d;
}

// The accepted answers listed in a key.
export function writtenAnswerOptions(key) {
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
  return parts.map((p) => p.trim()).flatMap((p) => {
    const list = /^[-+]?[\d./]+(,[-+]?[\d./]+){2,}$/.test(p);
    const thousands = /^[-+]?\d{1,3}(,\d{3})+$/.test(p) && /,000(,|$)/.test(p);
    return list && !thousands ? p.split(',') : [p];
  }).filter((p) => p !== '');
}

export function writtenAnswerMatches(key, answer) {
  return writtenAnswerOptions(key).some((o) => sameWrittenAnswer(o, answer));
}
