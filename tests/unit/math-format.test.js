// What MathText turns into formulas, and what it must leave as typed (audit P0-9).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { toMathSegments } from '../../src/components/mathFormat.js';

const math = (t) => toMathSegments(t).filter((s) => s.type !== 'text').map((s) => s.value);
const back = (t) => toMathSegments(t).map((s) => s.value).join('');

describe('prose stays as typed', () => {
  for (const t of [
    'Tezligi 60 km/soat', 'Tezlik 20 m/s', '60km/h', 'zichlik 5 kg/m', 'va/yoki', 'ha/yo‘q', "ha/yo'q", 'o‘g‘il/qiz',
    'Sana: 12/05/2024', '01.05.2024/02.05.2024', '2024/2025 o‘quv yili', '2024/25 o‘quv yili', 'tan olish', 'tan o‘lchovi',
    'narxi 5$ va 10$ edi', '5$ va 10$, keyin 3$', 'ha | yo‘q | bilmayman', 'yo‘l/(vaqt birligi)', 'Toshkent/Samarqand',
  ]) test(t, () => { assert.deepEqual(math(t), []); assert.equal(back(t), t); });
});

describe('math is still formatted', () => {
  for (const [t, expected] of [
    ['1/2', ['\\frac{1}{2}']], ['a/b', ['\\frac{a}{b}']], ['3x/4', ['\\frac{3x}{4}']], ['AB/CD', ['\\frac{AB}{CD}']],
    ['0,5/2', ['\\frac{0,5}{2}']], ['-1/2', ['\\frac{-1}{2}']], ['x-1/x', ['\\frac{1}{x}']], ['1/2.', ['\\frac{1}{2}']],
    ['2 / 3 qismi', ['\\frac{2}{3}']], ['(x+1)/(x-1)', ['\\frac{x+1}{x-1}']], ['5/(a+b)', ['\\frac{5}{a+b}']], ['(a+b)/2', ['\\frac{a+b}{2}']],
    ['sin x', ['\\sin']], ['cos(2x)', ['\\cos']], ['log_2 8', ['\\log_{2} 8']], ['√16', ['\\sqrt{16}']], ['√(x+1)', ['\\sqrt{x+1}']],
    ['x^2 + 1', ['x^{2}']], ['|x-3|', ['|x-3|']], ['3*4', ['3 \\cdot 4']], ['Hisoblang: $\\frac{1}{2}$ va $x$', ['\\frac{1}{2}', 'x']],
    ['$$x^2$$', ['x^2']], ['2000/2500', ['\\frac{2000}{2500}']], ['narxi 5$ va $x^2$', ['x^2']],
  ]) test(t, () => {
    assert.deepEqual(math(t), expected);
    for (const m of math(t)) assert.doesNotMatch(katex.renderToString(m, { throwOnError: false }), /katex-error/);
  });
});

test('empty and non-text values', () => {
  assert.deepEqual(toMathSegments(''), []);
  assert.deepEqual(toMathSegments(null), []);
  assert.equal(back(7), '7');
});
