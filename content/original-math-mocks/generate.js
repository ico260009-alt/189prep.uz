// Generator for 189prep's original mathematics mock tests (Milliy sertifikat style,
// Uzbek, multiple choice A–D).
//
// Every question comes from a parameterised template written for 189prep (no third-party
// or past-paper content). The generator computes the answer key exactly (integer /
// rational arithmetic). It is checked separately by verify.js, which re-solves each
// question by a different method (substitution, brute force, enumeration, numeric
// evaluation) from the parameters and, where possible, from the displayed text, and
// parses the displayed options back to numbers.
//
// Deterministic: the same seed always yields the same tests, ids included.
import crypto from 'node:crypto';

// ---------------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const nonZero = (rng, lo, hi) => { let v = 0; while (v === 0) v = randInt(rng, lo, hi); return v; };
function shuffle(rng, arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------------------------------------------------------------------------------
// Exact values: rational, rational·π, k·√s, degrees
// ---------------------------------------------------------------------------------
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
export function Q(n, d = 1) {
  // Not a valid rational (zero denominator, non-integer parts): marked invalid. A
  // distractor like this is skipped; a template whose answer is invalid is rejected.
  if (d === 0 || !Number.isInteger(n) || !Number.isInteger(d)) return { t: 'q', n: NaN, d: NaN };
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d) || 1;
  return { t: 'q', n: n / g, d: d / g };
}
const PI = (n, d = 1) => ({ ...Q(n, d), t: 'pi' });
const SQRT = (k, s) => ({ t: 'sqrt', k, s });
const DEG = (n) => ({ t: 'deg', n, d: 1 });
const add = (a, b) => Q(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a, b) => Q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => Q(a.n * b.n, a.d * b.d);
export const isValid = (v) => (v.t === 'sqrt' ? Number.isInteger(v.k) && v.k > 0 && Number.isInteger(v.s) && v.s > 0 : Number.isInteger(v.n) && Number.isInteger(v.d) && v.d > 0);
const key = (v) => `${v.t}:${v.n ?? v.k}:${v.d ?? v.s}`;

function fracTex(n, d) {
  if (d === 1) return String(n);
  return `${n < 0 ? '-' : ''}\\frac{${Math.abs(n)}}{${d}}`;
}
export function valueTex(v) {
  if (v.t === 'q') return `$${fracTex(v.n, v.d)}$`;
  if (v.t === 'deg') return `$${v.n}^\\circ$`;
  if (v.t === 'sqrt') return `$${v.k === 1 ? '' : v.k}\\sqrt{${v.s}}$`;
  if (v.t === 'pi') {
    if (v.d === 1) return `$${v.n === 1 ? '' : v.n === -1 ? '-' : v.n}\\pi$`;
    return `$${fracTex(v.n, v.d)}\\pi$`;
  }
  throw new Error(`unknown value type ${v.t}`);
}

// Polynomial a_k x^k + ... + a_0 as LaTeX (coeffs from the highest power down).
export function polyTex(coeffs, v = 'x') {
  const deg = coeffs.length - 1;
  let out = '';
  coeffs.forEach((c, i) => {
    if (c === 0) return;
    const p = deg - i;
    const mon = p === 0 ? '' : p === 1 ? v : `${v}^${p}`;
    const abs = Math.abs(c);
    const coef = p !== 0 && abs === 1 ? '' : String(abs);
    if (out === '') out = `${c < 0 ? '-' : ''}${coef}${mon}`;
    else out += ` ${c < 0 ? '-' : '+'} ${coef}${mon}`;
  });
  return out === '' ? '0' : out;
}
const signed = (n) => (n < 0 ? `- ${-n}` : `+ ${n}`);

// Four distinct options: the key plus three distinct wrong values from the candidates,
// topped up with nearby values if the candidates collapse. Returns options + key index.
function makeOptions(rng, answer, candidates) {
  const seen = new Set([key(answer)]);
  const wrong = [];
  for (const c of candidates) {
    if (!c || wrong.length === 3) continue;
    if (!isValid(c)) continue;
    if (!seen.has(key(c))) { seen.add(key(c)); wrong.push(c); }
  }
  let step = 1;
  while (wrong.length < 3) {
    const base = answer;
    for (const s of [step, -step]) {
      let c;
      if (base.t === 'sqrt') c = SQRT(Math.max(1, base.k + s), base.s);
      else if (base.t === 'deg') c = DEG(base.n + 10 * s);
      else c = { ...Q(base.n + s * base.d, base.d), t: base.t };
      if (wrong.length < 3 && !seen.has(key(c))) { seen.add(key(c)); wrong.push(c); }
    }
    step++;
  }
  const all = shuffle(rng, [answer, ...wrong]);
  return { values: all, options: all.map(valueTex), correctIndex: all.findIndex((v) => key(v) === key(answer)) };
}

// ---------------------------------------------------------------------------------
// Templates. Each returns { kind, spec, text, answer, wrong, explanation, topic,
// subtopic, difficulty }. Texts keep all mathematics inside $...$ so that the app's
// MathText auto-formatter never rewrites the Uzbek prose.
// ---------------------------------------------------------------------------------
export const TEMPLATES = {
  frac_arith(rng) {
    const b = randInt(rng, 2, 9); const d = randInt(rng, 2, 12);
    const a = randInt(rng, 1, b * 2); const c = randInt(rng, 1, d * 2);
    const op = pick(rng, ['+', '-']);
    const x = Q(a, b); const y = Q(c, d);
    if (x.d === 1 || y.d === 1 || x.d === y.d) return null;
    const ans = op === '+' ? add(x, y) : sub(x, y);
    return {
      kind: 'frac_arith', spec: { a, b, c, d, op }, difficulty: 'easy', topic: 'Arifmetika', subtopic: 'Kasrlar',
      text: `Hisoblang: $\\frac{${a}}{${b}} ${op} \\frac{${c}}{${d}}$`,
      answer: ans,
      wrong: [Q(op === '+' ? a + c : a - c, b + d), op === '+' ? sub(x, y) : add(x, y), Q(op === '+' ? a + c : a - c, b * d), mul(x, y)],
      explanation: (() => {
        const L = (b * d) / gcd(b, d);
        return `Umumiy maxraj $${L}$: $\\frac{${a}}{${b}} ${op} \\frac{${c}}{${d}} = \\frac{${(a * L) / b}}{${L}} ${op} \\frac{${(c * L) / d}}{${L}} = ${fracTex(ans.n, ans.d)}$.`;
      })(),
    };
  },

  percent(rng) {
    const P = randInt(rng, 2, 40) * 10000; const p = randInt(rng, 1, 8) * 5; const q = randInt(rng, 1, 8) * 5;
    if (p === q) return null;
    const ans = Q(P * (100 + p) * (100 - q), 10000);
    if (ans.d !== 1) return null;
    return {
      kind: 'percent', spec: { P, p, q }, difficulty: 'easy', topic: 'Arifmetika', subtopic: 'Foizlar',
      text: `Mahsulot narxi $${P}$ so'm edi. Narx avval $${p}\\%$ ga oshirildi, so'ngra yangi narx $${q}\\%$ ga kamaytirildi. Mahsulotning oxirgi narxini (so'mda) toping.`,
      answer: ans,
      wrong: [Q(P * (100 + p - q), 100), Q(P * (100 + p), 100), Q(P * (100 - q), 100), Q(P * (100 - p) * (100 + q), 10000)],
      explanation: `Oshirilgandan keyin $${P} \\cdot ${String((100 + p) / 100).replace('.', '{,}')} = ${(P * (100 + p)) / 100}$ so'm, kamaytirilgandan keyin $${(P * (100 + p)) / 100} \\cdot ${String((100 - q) / 100).replace('.', '{,}')} = ${ans.n}$ so'm.`,
    };
  },

  linear_eq(rng) {
    const x = randInt(rng, -12, 12); const a = nonZero(rng, -9, 9); let c = nonZero(rng, -9, 9);
    if (a === c) c = a + 1 === 0 ? a + 2 : a + 1;
    const b = randInt(rng, -20, 20); const d = a * x + b - c * x;
    return {
      kind: 'linear_eq', spec: { a, b, c, d, lhs: [a, b], rhs: [c, d] }, difficulty: 'easy', topic: 'Algebra', subtopic: 'Chiziqli tenglamalar',
      text: `Tenglamani yeching: $${polyTex([a, b])} = ${polyTex([c, d])}$`,
      answer: Q(x),
      wrong: [Q(-x), Q(d - b, a + c), Q(d + b, a - c), Q(x + 1)],
      explanation: `$${a - c}x = ${d - b}$, bundan $x = ${x}$.`,
    };
  },

  quad_root(rng) {
    let r1 = randInt(rng, -9, 9); let r2 = randInt(rng, -9, 9);
    if (r1 === r2 || r1 === -r2) return null;
    if (r1 > r2) [r1, r2] = [r2, r1];
    const a = pick(rng, [1, 1, 2, 3]);
    const coeffs = [a, -a * (r1 + r2), a * r1 * r2];
    const askMax = rng() < 0.5;
    return {
      kind: 'quad_root', spec: { coeffs, askMax }, difficulty: 'easy', topic: 'Algebra', subtopic: 'Kvadrat tenglamalar',
      text: `$${polyTex(coeffs)} = 0$ tenglamaning ${askMax ? 'katta' : 'kichik'} ildizini toping.`,
      answer: Q(askMax ? r2 : r1),
      wrong: [Q(askMax ? r1 : r2), Q(askMax ? -r2 : -r1), Q(r1 + r2), Q(r1 * r2)],
      explanation: `Ildizlar: $x_1 = ${r1}$, $x_2 = ${r2}$. ${askMax ? 'Katta' : 'Kichik'} ildiz $${askMax ? r2 : r1}$.`,
    };
  },

  system2(rng) {
    const x = randInt(rng, -8, 8); const y = randInt(rng, -8, 8);
    const a = nonZero(rng, -6, 6); const b = nonZero(rng, -6, 6); const c = nonZero(rng, -6, 6); const d = nonZero(rng, -6, 6);
    if (a * d - b * c === 0) return null;
    const e = a * x + b * y; const f = c * x + d * y;
    const askProduct = rng() < 0.5;
    const lhs = (p, q) => `${p === 1 ? '' : p === -1 ? '-' : p}x ${q < 0 ? '-' : '+'} ${Math.abs(q) === 1 ? '' : Math.abs(q)}y`;
    return {
      kind: 'system2', spec: { a, b, c, d, e, f, askProduct }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Tenglamalar sistemasi',
      text: `Tenglamalar sistemasini yeching va $${askProduct ? 'x \\cdot y' : 'x + y'}$ ni toping: $\\begin{cases} ${lhs(a, b)} = ${e} \\\\ ${lhs(c, d)} = ${f} \\end{cases}$`,
      answer: Q(askProduct ? x * y : x + y),
      wrong: [Q(askProduct ? x + y : x * y), Q(x - y), Q(askProduct ? -x * y : -(x + y)), Q(e + f)],
      explanation: `Sistemaning yechimi $x = ${x}$, $y = ${y}$; shuning uchun $${askProduct ? 'x \\cdot y' : 'x + y'} = ${askProduct ? x * y : x + y}$.`,
    };
  },

  ap_sum(rng) {
    const a1 = randInt(rng, -10, 15); const d = nonZero(rng, -5, 6); const n = randInt(rng, 6, 20);
    const an = a1 + (n - 1) * d; const S = (n * (a1 + an)) / 2;
    return {
      kind: 'ap_sum', spec: { a1, d, n }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Arifmetik progressiya',
      text: `Arifmetik progressiyada $a_1 = ${a1}$, $d = ${d}$. Progressiyaning dastlabki $${n}$ ta hadi yig'indisini toping.`,
      answer: Q(S),
      wrong: [Q(n * (a1 + an)), Q(an), Q(((n - 1) * (a1 + a1 + (n - 2) * d)) / 2), Q((n * (a1 + a1 + n * d)) / 2)],
      explanation: `$a_{${n}} = ${a1} ${signed((n - 1) * d)} = ${an}$, $S_{${n}} = \\frac{(${a1} ${signed(an)}) \\cdot ${n}}{2} = ${S}$.`,
    };
  },

  ap_term(rng) {
    const a1 = randInt(rng, -15, 15); const d = nonZero(rng, -6, 6);
    const i = randInt(rng, 2, 5); const j = i + randInt(rng, 2, 6); const k = j + randInt(rng, 2, 8);
    const t = (m) => a1 + (m - 1) * d;
    return {
      kind: 'ap_term', spec: { i, j, k, ai: t(i), aj: t(j) }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Arifmetik progressiya',
      text: `Arifmetik progressiyada $a_{${i}} = ${t(i)}$ va $a_{${j}} = ${t(j)}$. $a_{${k}}$ ni toping.`,
      answer: Q(t(k)),
      wrong: [Q(t(k) + d), Q(t(k) - d), Q(t(j) + (k - j) * (t(j) - t(i))), Q(t(i) + t(j))],
      explanation: `$d = \\frac{${t(j)} - (${t(i)})}{${j - i}} = ${d}$, $a_{${k}} = a_{${j}} + ${k - j}d = ${t(k)}$.`,
    };
  },

  gp_term(rng) {
    const b1 = nonZero(rng, -5, 5); const q = pick(rng, [2, 3, -2, -3]); const n = randInt(rng, 4, q === 2 || q === -2 ? 8 : 6);
    const bn = b1 * q ** (n - 1);
    return {
      kind: 'gp_term', spec: { b1, q, n }, difficulty: 'easy', topic: 'Algebra', subtopic: 'Geometrik progressiya',
      text: `Geometrik progressiyada $b_1 = ${b1}$, $q = ${q}$. $b_{${n}}$ ni toping.`,
      answer: Q(bn),
      wrong: [Q(b1 * q ** n), Q(b1 * q ** (n - 2)), Q(-bn), Q(b1 * q * (n - 1))],
      explanation: `$b_{${n}} = b_1 q^{${n - 1}} = ${b1} \\cdot (${q})^{${n - 1}} = ${bn}$.`,
    };
  },

  gp_sum(rng) {
    const b1 = randInt(rng, 1, 9); const q = pick(rng, [2, 3, 4, -2]); const n = randInt(rng, 3, q === 2 || q === -2 ? 8 : 5);
    const S = (b1 * (q ** n - 1)) / (q - 1);
    return {
      kind: 'gp_sum', spec: { b1, q, n }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Geometrik progressiya',
      text: `Geometrik progressiyada $b_1 = ${b1}$, $q = ${q}$. Dastlabki $${n}$ ta hadi yig'indisini toping.`,
      answer: Q(S),
      wrong: [Q(b1 * q ** (n - 1)), Q((b1 * (q ** (n + 1) - 1)) / (q - 1)), Q((b1 * (q ** (n - 1) - 1)) / (q - 1)), Q(b1 * q ** n)],
      explanation: `$S_{${n}} = \\frac{b_1 (q^{${n}} - 1)}{q - 1} = \\frac{${b1} \\cdot (${q ** n} - 1)}{${q - 1}} = ${S}$.`,
    };
  },

  log_diff(rng) {
    // log_b(b^k · m) - log_b(m) = k, with m not a power of b.
    const base = pick(rng, [2, 3, 4, 5, 6, 8, 9]);
    const m = pick(rng, [3, 5, 6, 7, 10, 11, 13].filter((v) => v % base !== 0 && base % v !== 0));
    const k = randInt(rng, 1, base <= 3 ? 5 : 3);
    const x = base ** k * m;
    return {
      kind: 'log_diff', spec: { base, x, y: m }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Logarifmlar',
      text: `Hisoblang: $\\log_{${base}} ${x} - \\log_{${base}} ${m}$`,
      answer: Q(k),
      wrong: [Q(k + 1), Q(k - 1), Q(base * k), Q(k * m)],
      explanation: `$\\log_{${base}} ${x} - \\log_{${base}} ${m} = \\log_{${base}} \\frac{${x}}{${m}} = \\log_{${base}} ${base ** k} = ${k}$.`,
    };
  },

  exp_eq(rng) {
    const c = pick(rng, [2, 3, 4, 5]); const s = randInt(rng, 1, c === 2 ? 3 : 2); const x = randInt(rng, 1, c === 2 ? 7 : c === 3 ? 5 : 3);
    const plus = rng() < 0.6;
    const factor = plus ? c ** s + 1 : c ** s - 1;
    const N = factor * c ** x;
    return {
      kind: 'exp_eq', spec: { c, s, N, plus }, difficulty: 'medium', topic: 'Algebra', subtopic: "Ko'rsatkichli tenglamalar",
      text: `Tenglamani yeching: $${c}^{x + ${s}} ${plus ? '+' : '-'} ${c}^{x} = ${N}$`,
      answer: Q(x),
      wrong: [Q(x + 1), Q(x - 1), Q(x + s), Q(-x)],
      explanation: `$${c}^{x}(${c}^{${s}} ${plus ? '+' : '-'} 1) = ${N}$, $${c}^{x} = ${c ** x}$, $x = ${x}$.`,
    };
  },

  derivative(rng) {
    const a = nonZero(rng, -4, 4); const b = randInt(rng, -6, 6); const c = randInt(rng, -9, 9); const d = randInt(rng, -9, 9);
    const x0 = nonZero(rng, -3, 3);
    const val = 3 * a * x0 * x0 + 2 * b * x0 + c;
    const f = a * x0 ** 3 + b * x0 ** 2 + c * x0 + d;
    return {
      kind: 'derivative', spec: { coeffs: [a, b, c, d], x0 }, difficulty: 'medium', topic: 'Matematik analiz', subtopic: 'Hosila',
      text: `$f(x) = ${polyTex([a, b, c, d])}$ bo'lsa, $f'(${x0})$ ni toping.`,
      answer: Q(val),
      wrong: [Q(f), Q(a * x0 * x0 + b * x0 + c), Q(3 * a * x0 * x0 + 2 * b * x0), Q(3 * a * x0 + 2 * b + c)],
      explanation: `$f'(x) = ${polyTex([3 * a, 2 * b, c])}$, $f'(${x0}) = ${val}$.`,
    };
  },

  integral(rng) {
    const a = 3 * nonZero(rng, -2, 3); const b = 2 * randInt(rng, -3, 3); const c = randInt(rng, -5, 6); const t = randInt(rng, 1, 4);
    const val = (a / 3) * t ** 3 + (b / 2) * t ** 2 + c * t;
    return {
      kind: 'integral', spec: { coeffs: [a, b, c], t }, difficulty: 'hard', topic: 'Matematik analiz', subtopic: 'Aniq integral',
      text: `Integralni hisoblang: $\\int_{0}^{${t}} (${polyTex([a, b, c])})\\,dx$`,
      answer: Q(val),
      wrong: [Q(a * t ** 3 + b * t ** 2 + c * t), Q(2 * a * t + b), Q(val + c), Q((a / 3) * t ** 3 + (b / 2) * t ** 2)],
      explanation: `Boshlang'ich funksiya $F(x) = ${polyTex([a / 3, b / 2, c, 0])}$; $F(${t}) - F(0) = ${val}$.`,
    };
  },

  right_triangle(rng) {
    const [p, q, r] = pick(rng, [[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [20, 21, 29], [9, 40, 41], [12, 35, 37], [11, 60, 61], [28, 45, 53], [33, 56, 65], [16, 63, 65], [48, 55, 73]]);
    const k = randInt(rng, 1, p === 3 ? 8 : p < 10 ? 3 : 2);
    const [p1, q1] = rng() < 0.5 ? [p, q] : [q, p];
    const askArea = rng() < 0.5;
    if (askArea) {
      return {
        kind: 'right_triangle', spec: { leg: p1 * k, hyp: r * k, ask: 'area' }, difficulty: 'medium', topic: 'Geometriya', subtopic: "To'g'ri burchakli uchburchak",
        text: `To'g'ri burchakli uchburchakning gipotenuzasi $${r * k}$ ga, bir kateti $${p1 * k}$ ga teng. Uchburchakning yuzini toping.`,
        answer: Q(p1 * k * q1 * k, 2),
        wrong: [Q(p1 * k * q1 * k), Q(p1 * k * r * k, 2), Q((p1 * k * q1 * k) / 2 + p1 * k), Q(p1 * k + q1 * k + r * k)],
        explanation: `Ikkinchi katet $\\sqrt{${(r * k) ** 2} - ${(p1 * k) ** 2}} = ${q1 * k}$; yuz $\\frac{${p1 * k} \\cdot ${q1 * k}}{2} = ${(p1 * k * q1 * k) / 2}$.`,
      };
    }
    return {
      kind: 'right_triangle', spec: { a: p1 * k, b: q1 * k, ask: 'hyp' }, difficulty: 'easy', topic: 'Geometriya', subtopic: "To'g'ri burchakli uchburchak",
      text: `To'g'ri burchakli uchburchakning katetlari $${p1 * k}$ va $${q1 * k}$ ga teng. Gipotenuzani toping.`,
      answer: Q(r * k),
      wrong: [Q(p1 * k + q1 * k), Q(r * k + 1), Q(q1 * k + 1), Q((p1 * k * q1 * k) / 2)],
      explanation: `$c = \\sqrt{${(p1 * k) ** 2} + ${(q1 * k) ** 2}} = ${r * k}$.`,
    };
  },

  circle(rng) {
    const r = randInt(rng, 2, 30);
    if (rng() < 0.5) {
      return {
        kind: 'circle', spec: { r, given: 'C' }, difficulty: 'easy', topic: 'Geometriya', subtopic: 'Aylana va doira',
        text: `Aylananing uzunligi $${2 * r}\\pi$ ga teng. Shu aylana bilan chegaralangan doiraning yuzini toping.`,
        answer: PI(r * r),
        wrong: [PI(4 * r * r), PI(2 * r), PI(r), PI(2 * r * r)],
        explanation: `$2\\pi r = ${2 * r}\\pi$, $r = ${r}$; $S = \\pi r^2 = ${r * r}\\pi$.`,
      };
    }
    return {
      kind: 'circle', spec: { r, given: 'S' }, difficulty: 'easy', topic: 'Geometriya', subtopic: 'Aylana va doira',
      text: `Doiraning yuzi $${r * r}\\pi$ ga teng. Shu doirani chegaralovchi aylananing uzunligini toping.`,
      answer: PI(2 * r),
      wrong: [PI(r), PI(r * r), PI(4 * r), PI(2 * r * r)],
      explanation: `$\\pi r^2 = ${r * r}\\pi$, $r = ${r}$; $C = 2\\pi r = ${2 * r}\\pi$.`,
    };
  },

  quad_ineq(rng) {
    const p = randInt(rng, -8, 4); const q = p + randInt(rng, 3, 10);
    const coeffs = [1, -(p + q), p * q];
    const strict = rng() < 0.6;
    const count = strict ? q - p - 1 : q - p + 1;
    return {
      kind: 'quad_ineq', spec: { coeffs, strict }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Tengsizliklar',
      text: `$${polyTex(coeffs)} ${strict ? '<' : '\\le'} 0$ tengsizlikning nechta butun yechimi bor?`,
      answer: Q(count),
      wrong: [Q(strict ? count + 2 : count - 2), Q(count + 1), Q(q - p), Q(p + q === count ? count + 3 : Math.abs(p + q))],
      explanation: `Ildizlar $${p}$ va $${q}$; yechim $${strict ? `(${p};\\ ${q})` : `[${p};\\ ${q}]`}$, butun yechimlar soni $${count}$.`,
    };
  },

  abs_eq(rng) {
    const a = nonZero(rng, -9, 9); const b = randInt(rng, 1, 12);
    const askProduct = rng() < 0.5;
    const val = askProduct ? (a - b) * (a + b) : 2 * a;
    const inner = a === 0 ? 'x' : `x ${a > 0 ? '-' : '+'} ${Math.abs(a)}`;
    return {
      kind: 'abs_eq', spec: { a, b, askProduct }, difficulty: 'easy', topic: 'Algebra', subtopic: 'Modulli tenglamalar',
      text: `$\\left|${inner}\\right| = ${b}$ tenglama ildizlarining ${askProduct ? "ko'paytmasini" : "yig'indisini"} toping.`,
      answer: Q(val),
      wrong: [Q(askProduct ? 2 * a : (a - b) * (a + b)), Q(a + b), Q(-val), Q(askProduct ? -(a * a) - b * b : 2 * b)],
      explanation: `$x = ${a} \\pm ${b}$, ya'ni $x_1 = ${a - b}$, $x_2 = ${a + b}$; ${askProduct ? "ko'paytma" : "yig'indi"} $${val}$.`,
    };
  },

  gcd_lcm(rng) {
    const g = randInt(rng, 2, 12); let m = randInt(rng, 2, 9); let n = randInt(rng, 2, 9);
    if (m === n || gcd(m, n) !== 1) return null;
    const a = g * m; const b = g * n; const l = g * m * n;
    const askSum = rng() < 0.5;
    return {
      kind: 'gcd_lcm', spec: { a, b, askSum }, difficulty: 'easy', topic: 'Arifmetika', subtopic: 'EKUB va EKUK',
      text: `$${a}$ va $${b}$ sonlarining EKUB va EKUK ${askSum ? "yig'indisini" : 'nisbatini (EKUK : EKUB)'} toping.`,
      answer: askSum ? Q(g + l) : Q(l, g),
      wrong: askSum ? [Q(a * b), Q(l), Q(g + a * b), Q(l - g)] : [Q(l), Q(g), Q(a * b, g * g * 2), Q(m + n)],
      explanation: `EKUB $= ${g}$, EKUK $= ${l}$; ${askSum ? `yig'indi $${g + l}$` : `nisbat $${fracTex(Q(l, g).n, Q(l, g).d)}$`}.`,
    };
  },

  trig_values(rng) {
    const table = [
      ['\\sin 30^\\circ', Q(1, 2)], ['\\cos 60^\\circ', Q(1, 2)], ['\\tan 45^\\circ', Q(1)], ['\\sin 90^\\circ', Q(1)],
      ['\\cos 0^\\circ', Q(1)], ['\\cos 180^\\circ', Q(-1)], ['\\sin 150^\\circ', Q(1, 2)], ['\\cos 120^\\circ', Q(-1, 2)],
      ['\\tan 135^\\circ', Q(-1)], ['\\sin 270^\\circ', Q(-1)],
    ];
    const terms = shuffle(rng, table).slice(0, 3).map(([tex, v]) => ({ tex, v, k: nonZero(rng, -6, 6) }));
    const valTex = (v) => fracTex(v.n, v.d);
    let expr = ''; let sum = Q(0);
    terms.forEach(({ tex, v, k }, i) => {
      const abs = Math.abs(k); const co = abs === 1 ? '' : String(abs);
      expr += i === 0 ? `${k < 0 ? '-' : ''}${co}${tex}` : ` ${k < 0 ? '-' : '+'} ${co}${tex}`;
      sum = add(sum, mul(Q(k), v));
    });
    return {
      kind: 'trig_values', spec: { terms: terms.map(({ tex, k }) => ({ tex, k })) }, difficulty: 'easy', topic: 'Trigonometriya', subtopic: 'Asosiy qiymatlar',
      text: `Hisoblang: $${expr}$`,
      answer: sum,
      wrong: [add(sum, Q(1)), sub(sum, Q(1)), Q(-sum.n, sum.d), add(sum, Q(1, 2))],
      explanation: `${terms.map(({ tex, v }) => `$${tex} = ${valTex(v)}$`).join(', ')}; demak $${terms.map(({ v, k }) => `${k} \\cdot ${v.n < 0 || v.d !== 1 ? `\\left(${valTex(v)}\\right)` : valTex(v)}`).join(' + ').replace(/\+ -/g, '- ')} = ${fracTex(sum.n, sum.d)}$.`,
    };
  },

  combinations(rng) {
    const n = randInt(rng, 5, 18); const k = randInt(rng, 2, Math.min(5, n - 2));
    const C = (nn, kk) => { let r = 1; for (let i = 1; i <= kk; i++) r = (r * (nn - kk + i)) / i; return r; };
    const ordered = rng() < 0.4;
    if (ordered) {
      return {
        kind: 'combinations', spec: { n, k: 2, ordered: true }, difficulty: 'easy', topic: 'Kombinatorika', subtopic: "O'rinlashtirishlar",
        text: `Sinfda $${n}$ nafar o'quvchi bor. Ulardan sardor va uning o'rinbosarini necha xil usulda tanlash mumkin?`,
        answer: Q(n * (n - 1)),
        wrong: [Q(C(n, 2)), Q(n * n), Q(2 * n), Q(n * (n - 1) * (n - 2))],
        explanation: `$A_{${n}}^{2} = ${n} \\cdot ${n - 1} = ${n * (n - 1)}$.`,
      };
    }
    return {
      kind: 'combinations', spec: { n, k, ordered: false }, difficulty: 'medium', topic: 'Kombinatorika', subtopic: 'Guruhlashlar',
      text: `$${n}$ nafar o'quvchidan $${k}$ kishilik guruhni necha xil usulda tanlash mumkin?`,
      answer: Q(C(n, k)),
      wrong: [Q(C(n, k) * [1, 1, 2, 6, 24, 120][k]), Q(n * k), Q(C(n, k - 1)), Q(C(n, k) + n)],
      explanation: `$C_{${n}}^{${k}} = ${C(n, k)}$.`,
    };
  },

  dice(rng) {
    const outcomes = [];
    for (let x = 1; x <= 6; x++) for (let y = 1; y <= 6; y++) outcomes.push([x, y]);
    const variant = pick(rng, ['sum', 'atleast', 'product', 'diff', 'greater', 'one']);
    let cond; let phrase;
    if (variant === 'sum') { const v = randInt(rng, 2, 12); cond = ([x, y]) => x + y === v; phrase = `Tushgan ochkolar yig'indisi $${v}$ ga teng bo'lish`; }
    if (variant === 'atleast') { const v = randInt(rng, 4, 12); cond = ([x, y]) => x + y >= v; phrase = `Tushgan ochkolar yig'indisi $${v}$ dan kichik bo'lmaslik`; }
    if (variant === 'product') {
      const v = pick(rng, [...new Set(outcomes.map(([x, y]) => x * y))]);
      cond = ([x, y]) => x * y === v; phrase = `Tushgan ochkolar ko'paytmasi $${v}$ ga teng bo'lish`;
    }
    if (variant === 'greater') { const v = randInt(rng, 2, 11); cond = ([x, y]) => x + y > v; phrase = `Tushgan ochkolar yig'indisi $${v}$ dan katta bo'lish`; }
    if (variant === 'one') { const v = randInt(rng, 1, 6); cond = ([x, y]) => x === v || y === v; phrase = `Hech bo'lmaganda bitta soqqada $${v}$ ochko tushish`; }
    if (variant === 'diff') { const v = randInt(rng, 0, 5); cond = ([x, y]) => Math.abs(x - y) === v; phrase = `Tushgan ochkolar ayirmasining moduli $${v}$ ga teng bo'lish`; }
    const count = outcomes.filter(cond).length;
    const ans = Q(count, 36);
    return {
      kind: 'dice', spec: { variant }, difficulty: 'medium', topic: 'Ehtimollar nazariyasi', subtopic: 'Klassik ehtimol',
      text: `Ikkita o'yin soqqasi bir vaqtda tashlandi. ${phrase} ehtimolini toping.`,
      answer: ans,
      wrong: [Q(count, 6), Q(count, 12), Q(count + 1, 36), Q(36 - count, 36), Q(1, 11)],
      explanation: `Jami $36$ ta teng imkoniyatli natija, qulaylari $${count}$ ta: $P = \\frac{${count}}{36} = ${fracTex(ans.n, ans.d)}$.`,
    };
  },

  composite(rng) {
    const a = nonZero(rng, -5, 5); const b = randInt(rng, -9, 9); const c = randInt(rng, -9, 9); const k = randInt(rng, -4, 4);
    const g = k * k + c; const val = a * g + b;
    return {
      kind: 'composite', spec: { a, b, c, k }, difficulty: 'medium', topic: 'Funksiyalar', subtopic: 'Murakkab funksiya',
      text: `$f(x) = ${polyTex([a, b])}$ va $g(x) = ${polyTex([1, 0, c])}$ bo'lsa, $f(g(${k}))$ ni toping.`,
      answer: Q(val),
      wrong: [Q((a * k + b) ** 2 + c), Q(a * k * k + b + c), Q(val + c), Q(g)],
      explanation: `$g(${k}) = ${g}$, $f(${g}) = ${val}$.`,
    };
  },

  mean_median(rng) {
    const n = pick(rng, [5, 7, 9]);
    const xs = Array.from({ length: n }, () => randInt(rng, 1, 40));
    const sum = xs.reduce((s, v) => s + v, 0);
    const askMedian = rng() < 0.5;
    const sorted = [...xs].sort((p, q) => p - q);
    if (!askMedian && sum % n !== 0) return null;
    const val = askMedian ? sorted[(n - 1) / 2] : sum / n;
    if (askMedian && new Set(xs).size !== n) return null;
    return {
      kind: 'mean_median', spec: { xs, ask: askMedian ? 'median' : 'mean' }, difficulty: 'easy', topic: 'Statistika', subtopic: askMedian ? 'Mediana' : "O'rta arifmetik",
      text: `$${xs.join(';\\ ')}$ sonlar to'plamining ${askMedian ? 'medianasini' : "o'rta arifmetigini"} toping.`,
      answer: Q(val),
      wrong: askMedian ? [Q(xs[(n - 1) / 2]), Q(sum, n), Q(sorted[(n - 1) / 2 + 1]), Q(sorted[(n - 1) / 2 - 1])] : [Q(sorted[(n - 1) / 2]), Q(sum, n - 1), Q(val + 1), Q(sum)],
      explanation: askMedian ? `Tartiblangan qator: $${sorted.join(';\\ ')}$; o'rtadagi son $${val}$.` : `Yig'indi $${sum}$, $\\frac{${sum}}{${n}} = ${val}$.`,
    };
  },

  cylinder(rng) {
    const r = randInt(rng, 1, 9); const h = randInt(rng, 2, 15);
    return {
      kind: 'cylinder', spec: { r, h }, difficulty: 'easy', topic: 'Stereometriya', subtopic: 'Silindr',
      text: `Silindrning asos radiusi $${r}$ ga, balandligi $${h}$ ga teng. Silindrning hajmini toping.`,
      answer: PI(r * r * h),
      wrong: [PI(2 * r * h), PI(r * h), PI(2 * r * r * h), PI((r * r * h) / 3 === Math.floor((r * r * h) / 3) ? (r * r * h) / 3 : r * r * h + 1)],
      explanation: `$V = \\pi r^2 h = \\pi \\cdot ${r * r} \\cdot ${h} = ${r * r * h}\\pi$.`,
    };
  },

  mod_power(rng) {
    const a = randInt(rng, 2, 13); const n = randInt(rng, 20, 99); const m = pick(rng, [3, 4, 5, 7, 9, 10, 11]);
    if (a % m === 0) return null;
    let r = 1; for (let i = 0; i < n; i++) r = (r * a) % m;
    // Remainders of a^1, a^2, ... until one repeats: pre-period + cycle.
    const seq = []; const firstAt = new Map(); let cur = a % m; let i = 1;
    while (!firstAt.has(cur)) { firstAt.set(cur, i); seq.push(cur); cur = (cur * a) % m; i++; }
    const start = firstAt.get(cur); const L = i - start;
    const pos = n < start ? n : start + ((n - start) % L);
    if (seq[pos - 1] !== r) return null; // never: both are a^n mod m
    return {
      kind: 'mod_power', spec: { a, n, m }, difficulty: 'hard', topic: 'Sonlar nazariyasi', subtopic: 'Qoldiqlar',
      text: `$${a}^{${n}}$ sonini $${m}$ ga bo'lgandagi qoldiqni toping.`,
      answer: Q(r),
      wrong: [Q((r + 1) % m), Q((r + m - 1) % m), Q(a % m), Q((r + 2) % m)],
      explanation: `$${a}^{1}, ${a}^{2}, ${a}^{3}, \\ldots$ ning $${m}$ ga bo'lgandagi qoldiqlari: $${seq.join(',\\ ')}, \\ldots$; ${start === 1 ? '' : `$${start}$-darajadan boshlab `}qoldiqlar $${L}$ ta davr bilan takrorlanadi. $${a}^{${n}}$ ning qoldig'i ketma-ketlikning $${pos}$-hadi, ya'ni $${r}$.`,
    };
  },

  sqrt_simplify(rng) {
    const s = pick(rng, [2, 3, 5, 6, 7]); const k1 = randInt(rng, 1, 6); const k2 = randInt(rng, 2, 7);
    if (k1 === k2) return null;
    const op = pick(rng, ['+', '-']);
    const k = op === '+' ? k1 + k2 : k2 - k1;
    if (k <= 0) return null;
    const [x, y] = op === '+' ? [k1 * k1 * s, k2 * k2 * s] : [k2 * k2 * s, k1 * k1 * s];
    return {
      kind: 'sqrt_simplify', spec: { x, y, op, s }, difficulty: 'medium', topic: 'Algebra', subtopic: 'Ildizlar',
      text: `Soddalashtiring: $\\sqrt{${x}} ${op} \\sqrt{${y}}$`,
      answer: SQRT(k, s),
      wrong: [SQRT(1, op === '+' ? x + y : x - y), SQRT(k + 1, s), SQRT(op === '+' ? Math.abs(k2 - k1) || k + 2 : k1 + k2, s), SQRT(k, s * 2)],
      explanation: `$\\sqrt{${x}} = ${op === '+' ? k1 : k2}\\sqrt{${s}}$, $\\sqrt{${y}} = ${op === '+' ? k2 : k1}\\sqrt{${s}}$; natija $${k === 1 ? '' : k}\\sqrt{${s}}$.`,
    };
  },

  vertex(rng) {
    const a = pick(rng, [1, 2, 3, -1, -2]); const h = randInt(rng, -5, 5); const k = randInt(rng, -12, 12);
    const coeffs = [a, -2 * a * h, a * h * h + k];
    return {
      kind: 'vertex', spec: { coeffs }, difficulty: 'hard', topic: 'Funksiyalar', subtopic: 'Kvadrat funksiya',
      text: `$y = ${polyTex(coeffs)}$ funksiyaning eng ${a > 0 ? 'kichik' : 'katta'} qiymatini toping.`,
      answer: Q(k),
      wrong: [Q(h), Q(coeffs[2]), Q(-k), Q(k + a)],
      explanation: `Uchining abssissasi $x_0 = -\\frac{b}{2a} = ${h}$; $y(${h}) = ${k}$.`,
    };
  },

  meeting(rng) {
    const v1 = randInt(rng, 4, 18) * 5; const v2 = randInt(rng, 4, 18) * 5; const t2 = randInt(rng, 2, 10); // t = t2/2 hours
    const S = ((v1 + v2) * t2) / 2;
    if (!Number.isInteger(S)) return null;
    return {
      kind: 'meeting', spec: { S, v1, v2 }, difficulty: 'easy', topic: 'Matnli masalalar', subtopic: 'Harakat',
      text: `Ikki shahar orasidagi masofa $${S}$ km. Ikki avtomobil bir vaqtda shu shaharlardan bir-biriga qarab yo'lga chiqdi. Ularning tezliklari $${v1}\\text{ km/soat}$ va $${v2}\\text{ km/soat}$. Necha soatdan keyin ular uchrashadi?`,
      answer: Q(t2, 2),
      wrong: [Q(S, Math.abs(v1 - v2) || v1 + v2 + 5), Q(t2), Q(S, v1), Q(S, v2)],
      explanation: `Yaqinlashish tezligi $${v1 + v2}\\text{ km/soat}$; $t = \\frac{${S}}{${v1 + v2}} = ${fracTex(Q(t2, 2).n, Q(t2, 2).d)}$ soat.`,
    };
  },

  polygon_angle(rng) {
    const variant = pick(rng, ['interior', 'exterior', 'sum', 'diagonals']);
    if (variant === 'interior' || variant === 'exterior') {
      const n = pick(rng, [5, 6, 8, 9, 10, 12, 15, 18, 20, 24, 30, 36]);
      const interior = (180 * (n - 2)) / n; const exterior = 360 / n;
      const isInt = variant === 'interior';
      return {
        kind: 'polygon_angle', spec: { n, variant }, difficulty: 'easy', topic: 'Geometriya', subtopic: "Ko'pburchaklar",
        text: `Muntazam $${n}$ burchakli ko'pburchakning bitta ${isInt ? 'ichki' : 'tashqi'} burchagini toping.`,
        answer: DEG(isInt ? interior : exterior),
        wrong: [DEG(isInt ? exterior : interior), DEG(180 * (n - 2)), DEG(180 / n === Math.floor(180 / n) ? 180 / n : exterior + 10), DEG((isInt ? interior : exterior) + 5)],
        explanation: isInt
          ? `Ichki burchaklar yig'indisi $180^\\circ \\cdot ${n - 2}$; bittasi $\\frac{180^\\circ \\cdot ${n - 2}}{${n}} = ${interior}^\\circ$.`
          : `Tashqi burchaklar yig'indisi $360^\\circ$; bittasi $\\frac{360^\\circ}{${n}} = ${exterior}^\\circ$.`,
      };
    }
    const n = randInt(rng, 5, 40);
    if (variant === 'sum') {
      return {
        kind: 'polygon_angle', spec: { n, variant }, difficulty: 'easy', topic: 'Geometriya', subtopic: "Ko'pburchaklar",
        text: `Qavariq $${n}$ burchakli ko'pburchakning ichki burchaklari yig'indisini toping.`,
        answer: DEG(180 * (n - 2)),
        wrong: [DEG(180 * n), DEG(180 * (n - 1)), DEG(360 * (n - 2)), DEG(180 * (n - 3))],
        explanation: `$180^\\circ \\cdot (${n} - 2) = ${180 * (n - 2)}^\\circ$.`,
      };
    }
    return {
      kind: 'polygon_angle', spec: { n, variant }, difficulty: 'medium', topic: 'Geometriya', subtopic: "Ko'pburchaklar",
      text: `Qavariq $${n}$ burchakli ko'pburchakning nechta diagonali bor?`,
      answer: Q((n * (n - 3)) / 2),
      wrong: [Q(n * (n - 3)), Q((n * (n - 1)) / 2), Q(n - 3), Q((n * (n - 2)) / 2)],
      explanation: `Diagonallar soni $\\frac{n(n - 3)}{2} = \\frac{${n} \\cdot ${n - 3}}{2} = ${(n * (n - 3)) / 2}$.`,
    };
  },
};

// Order of a 30-question test: easy first, hardest last. Every test covers all 29
// templates once, plus one extra (rotating) for 30.
const ORDER = [
  'frac_arith', 'percent', 'linear_eq', 'gcd_lcm', 'abs_eq', 'quad_root', 'gp_term', 'trig_values', 'mean_median',
  'right_triangle', 'circle', 'polygon_angle', 'cylinder', 'meeting', 'combinations',
  'system2', 'ap_sum', 'ap_term', 'gp_sum', 'log_diff', 'exp_eq', 'quad_ineq', 'composite', 'sqrt_simplify', 'dice',
  'derivative', 'integral', 'vertex', 'mod_power',
];
const EXTRA = ['system2', 'quad_ineq', 'derivative', 'log_diff', 'combinations', 'right_triangle', 'ap_term', 'vertex'];

export function uuidFrom(name) {
  const h = crypto.createHash('sha1').update(`189prep-original-math-mocks:${name}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function buildMocks({ count = 20, seed = 189 } = {}) {
  const rng = mulberry32(seed);
  const seenTexts = new Set();
  const mocks = [];
  for (let m = 1; m <= count; m++) {
    const kinds = [...ORDER];
    kinds.splice(15 + (m % 10), 0, EXTRA[(m - 1) % EXTRA.length]);
    const questions = kinds.map((kind, i) => {
      for (let attempt = 0; attempt < 500; attempt++) {
        const q = TEMPLATES[kind](rng);
        if (!q || !isValid(q.answer) || seenTexts.has(q.text)) continue;
        seenTexts.add(q.text);
        const { options, correctIndex } = makeOptions(rng, q.answer, q.wrong);
        return {
          id: uuidFrom(`mock-${m}-q-${i + 1}`),
          order_num: i + 1,
          kind: q.kind,
          spec: q.spec,
          text: q.text,
          options,
          correct_option_index: correctIndex,
          answer: q.answer,
          explanation_uz: q.explanation,
          topic: q.topic,
          subtopic: q.subtopic,
          difficulty: q.difficulty,
        };
      }
      throw new Error(`template ${kind} could not produce a unique question`);
    });
    mocks.push({
      id: uuidFrom(`mock-${m}`),
      title: `Matematika: 189prep mualliflik varianti ${String(m).padStart(2, '0')}`,
      subject: 'Matematika',
      exam_system: 'milliy_sertifikat',
      duration_minutes: 90,
      question_count: questions.length,
      questions,
    });
  }
  return mocks;
}
