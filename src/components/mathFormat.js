// Plain-text math in questions, options and explanations. toMathSegments splits a text into
// plain parts and LaTeX parts; MathText.jsx renders them. Only things that can be math are
// converted: units (km/soat), dates (12/05/2024), school years (2024/2025) and words
// (va/yoki) stay as typed.
const M_START = '\uE000';
const M_END = '\uE001';

// Words, as opposed to variables and function names, inside a would-be formula.
function hasProse(s) {
  const t = s.replace(/\\[a-zA-Z]+/g, ' ').replace(/sin|cos|tan|cot|log|ln|lim|sqrt/g, ' ');
  return /\p{L}[\p{L}'‘’ʻʼ`]+\p{L}/u.test(t) || /\p{L}{2,}\s+\p{L}{2,}/u.test(t);
}

// A number with up to two letters after it (3x, 0,5), or one or two letters (x, AB, x1).
const TERM = '\\d+(?:[.,]\\d+)?[a-zA-Z]{0,2}|[a-zA-Z]{1,2}\\d*';
const SIMPLE_FRACTION = new RegExp(
  `(?<![\\p{L}\\d.'‘’ʻʼ\`/]|\\d,|/\\s)((?:(?<![\\p{L}\\d.)]\\s*)-)?(?:${TERM}))\\s*/\\s*(-?(?:${TERM}))(?![\\p{L}\\d'‘’ʻʼ\`]|[.,]\\d|\\s*/)`, 'gu');
const UNITS = new Set(['m', 's', 'h', 'g', 'l', 't', 'N', 'J', 'W', 'V', 'A', 'K', 'km', 'cm', 'sm', 'dm', 'mm', 'kg', 'mg', 'ml', 'kN', 'kJ', 'kW']);

function isFraction(a, b, before) {
  const [la, lb] = [a, b].map((t) => t.replace(/[^a-zA-Z]/g, ''));
  // 20 m/s, 60km/h
  if (UNITS.has(la) && UNITS.has(lb) && (/\d/.test(a) || /\d\s*$/.test(before) || la.length === 2 || lb.length === 2)) return false;
  // Two-letter words (ha/bu); segments (AB/CD) and products next to a number (ab/2) are math.
  if (la.length === 2 && !/^[A-Z]{2}$/.test(la) && lb && !/\d/.test(a + b)) return false;
  if (lb.length === 2 && !/^[A-Z]{2}$/.test(lb) && la && !/\d/.test(a + b)) return false;
  // 2024/2025, 2024/25
  if (/^(19|20)\d\d$/.test(a) && (Number(b) === Number(a) + 1 || (/^\d\d$/.test(b) && Number(b) === (Number(a) + 1) % 100))) return false;
  return true;
}

// Auto format common plain text math into LaTeX
function autoFormatMath(text) {
  if (!text) return '';
  const fraction = (all, a, b) => (hasProse(a) || hasProse(b) ? all : `${M_START}\\frac{${a}}{${b}}${M_END}`);

  let p = text;

  // Logarithms and Trig
  // log_A/B -> \log_{\frac{A}{B}}
  p = p.replace(/\b(log|ln|sin|cos|tan|cot|lim)_([a-zA-Z0-9.\-]+)\/([a-zA-Z0-9.\-]+)/g, '\\$1_{\\frac{$2}{$3}}');
  // log_A -> \log_{A}
  p = p.replace(/\b(log|ln|sin|cos|tan|cot|lim)_([a-zA-Z0-9.\-]+)/g, '\\$1_{$2}');
  // log -> \log, only before something it can apply to: "sin x", "cos(2x)", not "tan olish"
  p = p.replace(/\b(log|ln|sin|cos|tan|cot|lim)\b(?=\s*(?:[\d(^√|\\α-ω°]|[a-zA-Z](?![\p{L}'‘’ʻʼ`])))/gu, '\\$1');

  // 0. Roots with balanced parentheses: √( ... ) or sqrt( ... )
  while (true) {
    let match1 = p.indexOf('√(');
    let match2 = p.indexOf('sqrt(');
    if (match1 === -1 && match2 === -1) break;
    
    let isSymbol = match1 !== -1 && (match2 === -1 || match1 < match2);
    let startIdx = isSymbol ? match1 : match2;
    let prefixLen = isSymbol ? 2 : 5; // '√(' or 'sqrt('
    
    let openCount = 1;
    let endIdx = -1;
    for (let j = startIdx + prefixLen; j < p.length; j++) {
      if (p[j] === '(') openCount++;
      if (p[j] === ')') openCount--;
      if (openCount === 0) {
        endIdx = j;
        break;
      }
    }
    
    if (endIdx !== -1) {
      let inner = p.substring(startIdx + prefixLen, endIdx);
      p = p.substring(0, startIdx) + M_START + '\\sqrt{' + inner + '}' + M_END + p.substring(endIdx + 1);
    } else {
      // Unmatched, just replace the rest
      p = p.substring(0, startIdx) + M_START + '\\sqrt{' + p.substring(startIdx + prefixLen) + '}' + M_END;
      break;
    }
  }
  
  // Simple √N without parentheses
  p = p.replace(/√([a-zA-Z0-9.\-]+)/g, M_START + '\\sqrt{$1}' + M_END);

  // 1. simple a/b without parentheses (using lookarounds to not break existing \frac)
  p = p.replace(SIMPLE_FRACTION, (all, a, b, at, whole) => (
    isFraction(a, b, whole.slice(0, at)) ? `${M_START}\\frac{${a}}{${b}}${M_END}` : all));
  
  // 2. a / (B)
  p = p.replace(/(?<![a-zA-Z0-9])([a-zA-Z0-9.\-]+)\s*\/\s*\(([^()]+)\)/g, fraction);
  
  // 3. (A) / b
  p = p.replace(/\(([^()]+)\)\s*\/\s*([a-zA-Z0-9.\-]+)(?![a-zA-Z0-9])/g, fraction);

  // 4. (A) / (B) - loop to handle nesting
  let prev;
  do {
    prev = p;
    p = p.replace(/\(([^()]+)\)\s*\/\s*\(([^()]+)\)/g, fraction);
  } while(p !== prev);

  // Exponents
  p = p.replace(/\b([a-zA-Z0-9]+)\^\(([^()]+)\)/g, M_START + '$1^{$2}' + M_END);
  p = p.replace(/\b([a-zA-Z0-9]+)\^([a-zA-Z0-9.\-]+)\b/g, M_START + '$1^{$2}' + M_END);

  // Multiplication
  p = p.replace(/·/g, M_START + '\\cdot' + M_END);
  p = p.replace(/(\d+)\s*\*\s*(\d+)/g, M_START + '$1 \\cdot $2' + M_END);
  p = p.replace(/(\d+)\s*\*\s*([a-zA-Z]+)/g, M_START + '$1 \\cdot $2' + M_END);
  p = p.replace(/([a-zA-Z)]+)\s*\*\s*([0-9a-zA-Z(]+)/g, M_START + '$1 \\cdot $2' + M_END);

  // Raw LaTeX commands (supports 1 level of nested braces for complex subscripts like \log_{\frac{1}{5}})
  const nb = '(?:\\{(?:[^{}]|\\{[^{}]*\\})*\\})';
  const cmdRegex = new RegExp(`(\\\\(?:frac|sqrt|sin|cos|tan|cot|log|ln|lim|int|sum|alpha|beta|gamma|theta|pi|infty|mu|lambda|sigma|Delta|Omega|degree|circ)\\b(?:_[a-zA-Z0-9]+|_${nb})?(?:\\^[a-zA-Z0-9]+|\\^${nb})?${nb}*)`, 'g');
  p = p.replace(cmdRegex, M_START + '$1' + M_END);

  // Absolute values | ... |
  p = p.replace(/\|([^|]+)\|/g, (all, inner) => (hasProse(inner) ? all : `${M_START}|${inner}|${M_END}`));

  // Resolve M_START and M_END into $ $
  let tokens = p.split(new RegExp(`(${M_START}|${M_END})`));
  let mathDepth = 0;
  let finalStr = '';
  for (let t of tokens) {
    if (t === M_START) {
      if (mathDepth === 0) finalStr += '$';
      mathDepth++;
    } else if (t === M_END) {
      mathDepth--;
      if (mathDepth === 0) finalStr += '$';
    } else {
      finalStr += t;
    }
  }
  return finalStr;
}

// Heuristic to wrap bare LaTeX in $ $
function fixMissingDollarSigns(text) {
  if (!text) return '';
  if (text.includes('$')) return text; 
  
  const mathRegex = /(\\int|\\frac|\\sum|\\sqrt|\\lim|\\log|\\alpha|\\beta|\\gamma|\\theta|\\[a-zA-Z]+_[a-zA-Z0-9]+|\\\^\{?[a-zA-Z0-9.\-]+\}?|\^[0-9]+|\\cdot)/;
  if (mathRegex.test(text)) {
    if (text.length < 50 && !text.includes('?')) {
      return `$${text}$`;
    }
    // Attempt to wrap the math part before common Uzbek text
    let replaced = text.replace(/((?:\\int|\\lim|\\sum|\\frac|\\log|\\sqrt).*?)(?=\s+(?:integralni|funksiyaning|ni|qiymatini|toping|hisoblang|bo'lsa|qanday|qaysi|$))/i, '$$$1$$');
    if (replaced !== text) return replaced;
  }
  return text;
}

// "$...$" is math unless it is two currency signs around prose ("5$ va 10$").
function isMathContent(s) {
  return s.includes('\\') || !/^[\s,;:!?]|\s$/.test(s) || (/[\p{L}\d]/u.test(s) && !/\p{L}{2,}/u.test(s));
}

function splitDelimited(text) {
  const out = [];
  let plain = '';
  let rest = text;
  for (;;) {
    const m = /\$\$([\s\S]*?)\$\$|\$([\s\S]*?)\$/.exec(rest);
    if (!m) break;
    if (m[1] === undefined && !isMathContent(m[2])) {
      plain += rest.slice(0, m.index + 1);
      rest = rest.slice(m.index + 1);
      continue;
    }
    out.push({ type: 'text', value: plain + rest.slice(0, m.index) });
    out.push(m[1] === undefined ? { type: 'inline', value: m[2] } : { type: 'block', value: m[1] });
    plain = '';
    rest = rest.slice(m.index + m[0].length);
  }
  out.push({ type: 'text', value: plain + rest });
  return out;
}

export function toMathSegments(text) {
  const source = String(text ?? '');
  const segments = splitDelimited(source).flatMap((s) => {
    if (s.type !== 'text') return [s];
    // A literal currency sign is put aside so it cannot pair with a generated "$".
    return splitDelimited(autoFormatMath(s.value.replaceAll('$', '\uE002')))
      .map((x) => ({ ...x, value: x.value.replaceAll('\uE002', x.type === 'text' ? '$' : '\\$') }));
  });
  if (segments.some((s) => s.type !== 'text')) return segments.filter((s) => s.value !== '');
  const plain = segments.map((s) => s.value).join('');
  return splitDelimited(plain.includes('$') ? plain : fixMissingDollarSigns(plain)).filter((s) => s.value !== '');
}

// Replaces the delimited formulas of a Markdown text with inline code marks and returns the
// formulas by number. Code and currency signs are left alone. Used by MathMarkdown.jsx.
export const MATH_MARK = /^\uE010(\d+)$/;
export function extractMath(source) {
  const formulas = [];
  const text = String(source ?? '').replace(
    /```[\s\S]*?```|`[^`\n]*`|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g,
    (all, dollars, brackets, parens, inline) => {
      const block = dollars ?? brackets;
      const value = block ?? parens ?? inline;
      if (value === undefined || (inline !== undefined && !isMathContent(inline))) return all;
      formulas.push({ value: value.trim(), block: block !== undefined });
      return `\`\uE010${formulas.length - 1}\``;
    });
  return { text, formulas };
}
