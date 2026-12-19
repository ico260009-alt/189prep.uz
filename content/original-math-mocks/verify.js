// Independent checker for the generated mock tests (generate.js).
//
// It does not reuse the generator's answer computation. For every question it reads the
// problem back from the DISPLAYED text (the LaTeX a student sees), solves it by a
// different method (substitution into the equation, brute-force search, enumeration of
// outcomes, numeric evaluation), parses the four displayed options back to numbers, and
// requires exactly one option to equal the solution: the one marked correct.
//
// It also checks what the student sees renders: every $...$ segment of the text, the
// options and the explanation must compile with KaTeX in strict mode, and the prose
// outside $...$ must not contain characters that the app's MathText auto-formatter
// would rewrite (/, ^, *, |, ·, \, and the words log, ln, sin, cos, tan, cot, lim).
import katex from 'katex';

const EPS = 1e-9;
const close = (a, b) => Math.abs(a - b) <= EPS * Math.max(1, Math.abs(a), Math.abs(b));

// ---------------------------------------------------------------------------------
// Parsing what is displayed
// ---------------------------------------------------------------------------------
const inner = (tex) => {
  const m = /^\$([^$]+)\$$/.exec(tex.trim());
  if (!m) throw new Error(`option is not a single $...$ segment: ${tex}`);
  return m[1];
};

// A displayed option → { v: number, unit: ''|'pi'|'deg' }. √ options are numbers.
export function parseOption(tex) {
  const s = inner(tex);
  let m;
  if ((m = /^(-?)\\frac\{(\d+)\}\{(\d+)\}(\\pi|\^\\circ)?$/.exec(s))) {
    const v = (m[1] ? -1 : 1) * Number(m[2]) / Number(m[3]);
    return m[4] === '\\pi' ? { v: v * Math.PI, unit: 'pi' } : { v, unit: m[4] ? 'deg' : '' };
  }
  if ((m = /^(\d+)?\\sqrt\{(\d+)\}$/.exec(s))) return { v: Number(m[1] ?? 1) * Math.sqrt(Number(m[2])), unit: '' };
  if ((m = /^(-?)(\d+)?(\\pi|\^\\circ)?$/.exec(s)) && (m[2] !== undefined || m[3] === '\\pi')) {
    const v = (m[1] ? -1 : 1) * Number(m[2] ?? 1);
    if (m[3] === '\\pi') return { v: v * Math.PI, unit: 'pi' };
    return { v, unit: m[3] ? 'deg' : '' };
  }
  throw new Error(`unparseable option: ${tex}`);
}

// "3x^3 - x^2 + 7" → [{c: 3, p: 3}, {c: -1, p: 2}, {c: 7, p: 0}] → evaluator.
export function parsePoly(src, v = 'x') {
  const s = src.replace(/\s+/g, '');
  const re = new RegExp(`([+-]?)(\\d*)(${v}(?:\\^(\\d+))?)?`, 'y');
  const terms = [];
  let i = 0;
  while (i < s.length) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m || m[0] === '' || (m[2] === '' && !m[3])) throw new Error(`cannot parse polynomial "${src}" at ${i}`);
    const c = (m[1] === '-' ? -1 : 1) * (m[2] === '' ? 1 : Number(m[2]));
    const p = m[3] ? (m[4] ? Number(m[4]) : 1) : 0;
    terms.push({ c, p });
    i = re.lastIndex;
  }
  const f = (x) => terms.reduce((acc, t) => acc + t.c * x ** t.p, 0);
  f.terms = terms;
  f.degree = Math.max(...terms.map((t) => t.p));
  return f;
}

function must(re, text, what) {
  const m = re.exec(text);
  if (!m) throw new Error(`cannot read ${what} from: ${text}`);
  return m;
}
const N = Number;
const range = (lo, hi) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);

// ---------------------------------------------------------------------------------
// Independent solvers. Each returns { v, unit } (a value to look for among the options)
// or { pick: fn } (a predicate an option must satisfy; exactly one may).
// ---------------------------------------------------------------------------------
const SOLVERS = {
  frac_arith(t) {
    const m = must(/\\frac\{(\d+)\}\{(\d+)\} ([+-]) \\frac\{(\d+)\}\{(\d+)\}/, t, 'fractions');
    const x = N(m[1]) / N(m[2]); const y = N(m[4]) / N(m[5]);
    return { v: m[3] === '+' ? x + y : x - y };
  },
  percent(t) {
    const m = must(/narxi \$(\d+)\$ so'm.*\$(\d+)\\%\$ ga oshirildi.*\$(\d+)\\%\$ ga kamaytirildi/, t, 'prices');
    let price = N(m[1]);
    price += price * N(m[2]) / 100; // step by step, as a shopkeeper would
    price -= price * N(m[3]) / 100;
    return { v: price };
  },
  linear_eq(t) {
    const m = must(/yeching: \$(.+) = (.+)\$$/, t, 'equation');
    const L = parsePoly(m[1]); const R = parsePoly(m[2]);
    if (L.degree > 1 || R.degree > 1) throw new Error('not linear');
    return { pick: (x) => close(L(x), R(x)) };
  },
  quad_root(t) {
    const m = must(/^\$(.+) = 0\$ tenglamaning (katta|kichik) ildizini/, t, 'quadratic');
    const f = parsePoly(m[1]);
    if (f.degree !== 2) throw new Error('not quadratic');
    const roots = range(-200, 200).filter((x) => f(x) === 0);
    // Two distinct real roots, both integers: a quadratic has at most two roots.
    if (roots.length !== 2) throw new Error(`expected two integer roots, found ${roots}`);
    return { v: m[2] === 'katta' ? Math.max(...roots) : Math.min(...roots) };
  },
  system2(t) {
    const m = must(/\$(x \+ y|x \\cdot y)\$ ni toping: \$\\begin\{cases\} (.+) = (-?\d+) \\\\ (.+) = (-?\d+) \\end\{cases\}\$/, t, 'system');
    const row = (s) => {
      const r = must(/^(-?\d*)x ([+-]) (\d*)y$/, s, 'row');
      const a = r[1] === '' ? 1 : r[1] === '-' ? -1 : N(r[1]);
      const b = (r[2] === '-' ? -1 : 1) * (r[3] === '' ? 1 : N(r[3]));
      return [a, b];
    };
    const [a, b] = row(m[2]); const [c, d] = row(m[4]); const e = N(m[3]); const f = N(m[5]);
    const sols = [];
    for (const x of range(-60, 60)) for (const y of range(-60, 60)) if (a * x + b * y === e && c * x + d * y === f) sols.push([x, y]);
    if (sols.length !== 1 || a * d - b * c === 0) throw new Error('system has no unique integer solution');
    const [x, y] = sols[0];
    return { v: m[1] === 'x + y' ? x + y : x * y };
  },
  ap_sum(t) {
    const m = must(/a_1 = (-?\d+)\$, \$d = (-?\d+)\$.*dastlabki \$(\d+)\$ ta/, t, 'progression');
    let a = N(m[1]); let s = 0;
    for (let i = 0; i < N(m[3]); i++) { s += a; a += N(m[2]); }
    return { v: s };
  },
  ap_term(t) {
    const m = must(/a_\{(\d+)\} = (-?\d+)\$ va \$a_\{(\d+)\} = (-?\d+)\$\. \$a_\{(\d+)\}\$/, t, 'terms');
    const [i, ai, j, aj, k] = [1, 2, 3, 4, 5].map((g) => N(m[g]));
    const d = (aj - ai) / (j - i);
    let a = ai;
    for (let n = i; n < k; n++) a += d;
    return { v: a };
  },
  gp_term(t) {
    const m = must(/b_1 = (-?\d+)\$, \$q = (-?\d+)\$\. \$b_\{(\d+)\}\$/, t, 'progression');
    let b = N(m[1]);
    for (let n = 1; n < N(m[3]); n++) b *= N(m[2]);
    return { v: b };
  },
  gp_sum(t) {
    const m = must(/b_1 = (-?\d+)\$, \$q = (-?\d+)\$\. Dastlabki \$(\d+)\$ ta/, t, 'progression');
    let b = N(m[1]); let s = 0;
    for (let n = 0; n < N(m[3]); n++) { s += b; b *= N(m[2]); }
    return { v: s };
  },
  log_diff(t) {
    const m = must(/\\log_\{(\d+)\} (\d+) - \\log_\{\1\} (\d+)\$/, t, 'logarithms');
    const lb = (x) => Math.log(x) / Math.log(N(m[1]));
    return { v: Math.round((lb(N(m[2])) - lb(N(m[3]))) * 1e9) / 1e9 };
  },
  exp_eq(t) {
    const m = must(/\$(\d+)\^\{x \+ (\d+)\} ([+-]) \1\^\{x\} = (\d+)\$/, t, 'equation');
    const [c, s, sign, rhs] = [N(m[1]), N(m[2]), m[3] === '+' ? 1 : -1, N(m[4])];
    // c^x (c^s ± 1) is strictly increasing in x (c^s - 1 > 0), so at most one option fits.
    if (c ** s - 1 <= 0) throw new Error('degenerate equation');
    return { pick: (x) => close(c ** (x + s) + sign * c ** x, rhs) };
  },
  derivative(t) {
    const m = must(/^\$f\(x\) = (.+)\$ bo'lsa, \$f'\((-?\d+)\)\$/, t, 'function');
    const f = parsePoly(m[1]); const x0 = N(m[2]); const h = 1e-4;
    return { v: (f(x0 + h) - f(x0 - h)) / (2 * h), tol: 1e-5 };
  },
  integral(t) {
    const m = must(/\\int_\{0\}\^\{(\d+)\} \((.+)\)\\,dx\$/, t, 'integral');
    const f = parsePoly(m[2]); const T = N(m[1]); const n = 1000; const h = T / n;
    let s = f(0) + f(T);
    for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * f(i * h);
    return { v: (s * h) / 3, tol: 1e-6 }; // Simpson's rule (exact for polynomials of degree <= 3)
  },
  right_triangle(t) {
    let m = /katetlari \$(\d+)\$ va \$(\d+)\$ ga teng\. Gipotenuzani/.exec(t);
    if (m) return { v: Math.hypot(N(m[1]), N(m[2])) };
    m = must(/gipotenuzasi \$(\d+)\$ ga, bir kateti \$(\d+)\$ ga teng\. Uchburchakning yuzini/, t, 'triangle');
    const other = Math.sqrt(N(m[1]) ** 2 - N(m[2]) ** 2);
    return { v: (N(m[2]) * other) / 2 };
  },
  circle(t) {
    let m = /^Aylananing uzunligi \$(\d+)\\pi\$ ga teng\. Shu aylana bilan chegaralangan doiraning yuzini/.exec(t);
    if (m) { const r = N(m[1]) / 2; return { v: Math.PI * r * r, unit: 'pi' }; }
    m = must(/^Doiraning yuzi \$(\d+)\\pi\$ ga teng\. Shu doirani chegaralovchi aylananing uzunligini/, t, 'circle');
    const r = Math.sqrt(N(m[1]));
    if (!Number.isInteger(r)) throw new Error('radius is not an integer');
    return { v: 2 * Math.PI * r, unit: 'pi' };
  },

  quad_ineq(t) {
    const m = must(/^\$(.+) (<|\\le) 0\$ tengsizlikning nechta butun yechimi/, t, 'inequality');
    const f = parsePoly(m[1]);
    if (f.terms.find((x) => x.p === 2)?.c <= 0) throw new Error('expected an upward parabola');
    return { v: range(-500, 500).filter((x) => (m[2] === '<' ? f(x) < 0 : f(x) <= 0)).length };
  },
  abs_eq(t) {
    const m = must(/\\left\|x(?: ([+-]) (\d+))?\\right\| = (\d+)\$ tenglama ildizlarining (ko'paytmasini|yig'indisini)/, t, 'equation');
    const a = m[1] ? (m[1] === '-' ? N(m[2]) : -N(m[2])) : 0;
    const roots = range(-500, 500).filter((x) => Math.abs(x - a) === N(m[3]));
    if (roots.length !== 2) throw new Error('expected two roots');
    return { v: m[4] === "ko'paytmasini" ? roots[0] * roots[1] : roots[0] + roots[1] };
  },
  gcd_lcm(t) {
    const m = must(/^\$(\d+)\$ va \$(\d+)\$ sonlarining EKUB va EKUK (yig'indisini|nisbatini)/, t, 'numbers');
    const a = N(m[1]); const b = N(m[2]);
    let g = Math.min(a, b); while (a % g || b % g) g--;
    let l = Math.max(a, b); while (l % a || l % b) l++;
    return { v: m[3] === "yig'indisini" ? g + l : l / g };
  },
  trig_values(t) {
    const m = must(/Hisoblang: \$(.+)\$$/, t, 'expression');
    const re = /(^|[+-]) ?(\d*)\\(sin|cos|tan) (\d+)\^\\circ/g;
    let v = 0; let count = 0; let x;
    while ((x = re.exec(m[1]))) {
      const k = (x[1] === '-' ? -1 : 1) * (x[2] === '' ? 1 : N(x[2]));
      const rad = (N(x[4]) * Math.PI) / 180;
      v += k * Math[x[3]](rad);
      count++;
    }
    if (count !== 3) throw new Error('expected three trigonometric terms');
    return { v: Math.round(v * 1e9) / 1e9 };
  },
  combinations(t) {
    let m = /^Sinfda \$(\d+)\$ nafar o'quvchi bor\. Ulardan sardor va uning o'rinbosarini/.exec(t);
    if (m) {
      const n = N(m[1]); let c = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j) c++;
      return { v: c };
    }
    m = must(/^\$(\d+)\$ nafar o'quvchidan \$(\d+)\$ kishilik guruhni/, t, 'group');
    const n = N(m[1]); const k = N(m[2]); let c = 0;
    for (let mask = 0; mask < 1 << n; mask++) {
      let bits = 0; for (let b = mask; b; b >>= 1) bits += b & 1;
      if (bits === k) c++;
    }
    return { v: c };
  },
  dice(t) {
    const conds = [
      [/yig'indisi \$(\d+)\$ ga teng bo'lish/, (v) => (x, y) => x + y === v],
      [/yig'indisi \$(\d+)\$ dan kichik bo'lmaslik/, (v) => (x, y) => !(x + y < v)],
      [/ko'paytmasi \$(\d+)\$ ga teng bo'lish/, (v) => (x, y) => x * y === v],
      [/ayirmasining moduli \$(\d+)\$ ga teng bo'lish/, (v) => (x, y) => x - y === v || y - x === v],
      [/yig'indisi \$(\d+)\$ dan katta bo'lish/, (v) => (x, y) => x + y > v],
      [/Hech bo'lmaganda bitta soqqada \$(\d+)\$ ochko tushish/, (v) => (x, y) => x === v || y === v],
    ].map(([re, mk]) => [re.exec(t), mk]).filter(([m]) => m);
    if (conds.length !== 1 || !/^Ikkita o'yin soqqasi/.test(t)) throw new Error('unknown dice event');
    const [m, mk] = conds[0]; const ok = mk(N(m[1]));
    let fav = 0;
    for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (ok(a, b)) fav++;
    return { v: fav / 36 };
  },
  composite(t) {
    const m = must(/\$f\(x\) = (.+)\$ va \$g\(x\) = (.+)\$ bo'lsa, \$f\(g\((-?\d+)\)\)\$/, t, 'functions');
    const f = parsePoly(m[1]); const g = parsePoly(m[2]);
    return { v: f(g(N(m[3]))) };
  },
  mean_median(t) {
    const m = must(/^\$(.+)\$ sonlar to'plamining (medianasini|o'rta arifmetigini)/, t, 'data');
    const xs = m[1].split(';\\ ').map(N);
    if (xs.some((x) => !Number.isFinite(x))) throw new Error('bad data');
    if (m[2] === 'medianasini') {
      const s = [...xs].sort((a, b) => a - b);
      if (s.length % 2 !== 1) throw new Error('even count');
      return { v: s[(s.length - 1) / 2] };
    }
    return { v: xs.reduce((a, b) => a + b, 0) / xs.length };
  },
  cylinder(t) {
    const m = must(/radiusi \$(\d+)\$ ga, balandligi \$(\d+)\$ ga teng/, t, 'cylinder');
    return { v: Math.PI * N(m[1]) ** 2 * N(m[2]), unit: 'pi' };
  },
  mod_power(t) {
    const m = must(/^\$(\d+)\^\{(\d+)\}\$ sonini \$(\d+)\$ ga/, t, 'power');
    return { v: Number(BigInt(m[1]) ** BigInt(m[2]) % BigInt(m[3])) };
  },
  sqrt_simplify(t) {
    const m = must(/\\sqrt\{(\d+)\} ([+-]) \\sqrt\{(\d+)\}\$/, t, 'roots');
    return { v: Math.sqrt(N(m[1])) + (m[2] === '+' ? 1 : -1) * Math.sqrt(N(m[3])) };
  },
  vertex(t) {
    const m = must(/^\$y = (.+)\$ funksiyaning eng (kichik|katta) qiymatini/, t, 'function');
    const f = parsePoly(m[1]);
    const a = f.terms.find((x) => x.p === 2)?.c;
    if (!a || (a > 0) !== (m[2] === 'kichik')) throw new Error('asked extremum does not exist');
    let best = m[2] === 'kichik' ? Infinity : -Infinity;
    for (let i = -100000; i <= 100000; i++) {
      const y = f(i / 1000);
      best = m[2] === 'kichik' ? Math.min(best, y) : Math.max(best, y);
    }
    return { v: best, tol: 1e-6 };
  },
  meeting(t) {
    const m = must(/masofa \$(\d+)\$ km\..*tezliklari \$(\d+)\\text\{ km\/soat\}\$ va \$(\d+)\\text\{ km\/soat\}\$/, t, 'trip');
    const [S, v1, v2] = [N(m[1]), N(m[2]), N(m[3])];
    return { pick: (time) => close(v1 * time + v2 * time, S) };
  },
  polygon_angle(t) {
    let m;
    if ((m = /^Muntazam \$(\d+)\$ burchakli ko'pburchakning bitta (ichki|tashqi) burchagini/.exec(t))) {
      const ext = 360 / N(m[1]); // exterior angles of any convex polygon sum to 360°
      return { v: m[2] === 'ichki' ? 180 - ext : ext, unit: 'deg' };
    }
    if ((m = /^Qavariq \$(\d+)\$ burchakli ko'pburchakning ichki burchaklari yig'indisini/.exec(t))) {
      return { v: (N(m[1]) - 2) * 180, unit: 'deg' }; // fan triangulation from one vertex
    }
    m = must(/^Qavariq \$(\d+)\$ burchakli ko'pburchakning nechta diagonali bor/, t, 'polygon');
    const n = N(m[1]); let c = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (j - i !== 1 && !(i === 0 && j === n - 1)) c++;
    return { v: c };
  },
};

// ---------------------------------------------------------------------------------
// Rendering checks
// ---------------------------------------------------------------------------------
function mathSegments(s) {
  const parts = s.split('$');
  if (parts.length % 2 !== 1) throw new Error(`unbalanced $ in: ${s}`);
  return { math: parts.filter((_, i) => i % 2 === 1), prose: parts.filter((_, i) => i % 2 === 0) };
}
const UNSAFE_PROSE = /[\\/^*|·]|\b(log|ln|sin|cos|tan|cot|lim)\b/;
function checkRender(s, where, errors) {
  let segs;
  try { segs = mathSegments(s); } catch (e) { errors.push(`${where}: ${e.message}`); return; }
  for (const m of segs.math) {
    try { katex.renderToString(m, { throwOnError: true, strict: 'error' }); }
    catch (e) { errors.push(`${where}: KaTeX cannot render "${m}": ${e.message}`); }
  }
  for (const p of segs.prose) if (UNSAFE_PROSE.test(p)) errors.push(`${where}: prose would be rewritten by MathText: "${p}"`);
}

// ---------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------
export function verifyQuestion(q) {
  const errors = [];
  const where = `${q.kind} "${q.text.slice(0, 60)}"`;
  checkRender(q.text, `${where} text`, errors);
  q.options.forEach((o, i) => checkRender(o, `${where} option ${i}`, errors));
  checkRender(q.explanation_uz, `${where} explanation`, errors);

  if (!Array.isArray(q.options) || q.options.length !== 4) errors.push(`${where}: needs exactly 4 options`);
  if (!Number.isInteger(q.correct_option_index) || q.correct_option_index < 0 || q.correct_option_index > 3) errors.push(`${where}: bad key index`);
  if (errors.length) return errors;

  let parsed;
  try { parsed = q.options.map(parseOption); } catch (e) { return [`${where}: ${e.message}`]; }
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    if (parsed[i].unit === parsed[j].unit && close(parsed[i].v, parsed[j].v)) errors.push(`${where}: options ${i} and ${j} are equal`);
  }

  const solver = SOLVERS[q.kind];
  if (!solver) return [...errors, `${where}: no independent solver`];
  let sol;
  try { sol = solver(q.text); } catch (e) { return [...errors, `${where}: ${e.message}`]; }

  const matches = parsed.map((o, i) => i).filter((i) => {
    if (sol.pick) return parsed[i].unit === '' && sol.pick(parsed[i].v);
    const tol = sol.tol ?? EPS;
    return parsed[i].unit === (sol.unit ?? '') && (Math.abs(parsed[i].v - sol.v) <= tol * Math.max(1, Math.abs(sol.v)));
  });
  if (matches.length !== 1) errors.push(`${where}: ${matches.length} options match the independent solution ${sol.v ?? '(predicate)'}`);
  else if (matches[0] !== q.correct_option_index) errors.push(`${where}: key is option ${q.correct_option_index} but the solution is option ${matches[0]}`);

  // The worked solution must end at the keyed answer.
  const keyTex = inner(q.options[q.correct_option_index]);
  if (!q.explanation_uz.includes(keyTex)) errors.push(`${where}: explanation does not state the answer ${keyTex}`);
  return errors;
}

export function verifyMocks(mocks) {
  const errors = [];
  const texts = new Set(); const ids = new Set();
  for (const mock of mocks) {
    if (ids.has(mock.id)) errors.push(`duplicate test id ${mock.id}`);
    ids.add(mock.id);
    if (mock.questions.length !== mock.question_count) errors.push(`${mock.title}: question_count mismatch`);
    mock.questions.forEach((q, i) => {
      if (q.order_num !== i + 1) errors.push(`${mock.title}: order_num gap at ${i + 1}`);
      if (texts.has(q.text)) errors.push(`${mock.title}: duplicate question text "${q.text}"`);
      if (ids.has(q.id)) errors.push(`duplicate question id ${q.id}`);
      texts.add(q.text); ids.add(q.id);
      errors.push(...verifyQuestion(q).map((e) => `${mock.title} Q${q.order_num}: ${e}`));
    });
  }
  return errors;
}
