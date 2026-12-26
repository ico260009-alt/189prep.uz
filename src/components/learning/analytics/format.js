// Numbers and dates of the analytics and points screens. Pure functions, no JSX.
import { plural } from '../practice/text.js';
import { subjectLabel, topicLabel } from '../../../../shared/learning.js';

export const pct = (x) => (x === null || x === undefined ? '—' : `${Math.round(x * 100)}%`);
// 12.5 -> "12,5" in both languages; no digits after the point when there are none.
export const num = (x) => (x === null || x === undefined ? '—' : String(Math.round(x * 10) / 10).replace('.', ','));
export const signed = (x) => (Math.round(x * 10) / 10 > 0 ? `+${num(x)}` : num(x).replace('-', '−'));
export const dayText = (day) => (day ? `${day.slice(8, 10)}.${day.slice(5, 7)}` : '');
// A moment as the calendar day in Tashkent.
export const dateText = (iso) => { const d = new Date(Date.parse(iso) + 5 * 3600_000).toISOString(); return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`; };
export const nameOf = (t, lang) => (t.topic ? topicLabel(t.topic, t.label, lang) : subjectLabel(t.subject, lang));

export const answersText = (n, lang) => (lang === 'ru' ? `${n} ${plural(n, 'ответ', 'ответа', 'ответов')}` : `${n} ta javob`);
export const rightOf = (t, lang) => (lang === 'ru' ? `верно ${t.correct} из ${t.total}` : `${t.total} tadan ${t.correct} tasi to‘g‘ri`);
export const daysText = (n, lang) => (lang === 'ru' ? `${n} ${plural(n, 'день', 'дня', 'дней')}` : `${n} kun`);
export const mocksText = (n, lang) => (lang === 'ru' ? `${n} ${plural(n, 'пробный тест', 'пробных теста', 'пробных тестов')}` : `${n} ta mock test`);

// 86 seconds as "1:26", for columns of times.
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

const UNITS = {
  points: { uz: 'ball', ru: 'балла', of: '189' }, milliy75: { uz: 'ball', ru: 'балла', of: '75' }, percent: { uz: '%', ru: '%', of: '' },
};
// "12,3 ball", "12,3 %": a value on the scale of the exam (scaleOf in lib/learning/analytics.js).
export const onScaleText = (value, scale, lang) => (value === null || value === undefined ? '—' : `${num(value)}${scale.unit === 'percent' ? '%' : ` ${lang === 'ru' ? pointsWord(value) : UNITS[scale.unit].uz}`}`);
export function pointsWord(value) {
  const v = Math.round(Math.abs(value) * 10) / 10;
  return Number.isInteger(v) ? plural(v, 'балл', 'балла', 'баллов') : 'балла';
}
export const outOf = (scale) => UNITS[scale?.unit]?.of || '';

export const CATEGORY = { weak: ['Zaif', 'Слабая'], medium: ['O‘rtacha', 'Средняя'], strong: ['Yaxshi', 'Хорошая'] };
export const SOURCE = { exam: ['Mock testlar', 'Пробные тесты'], practice: ['Mashq', 'Практика'] };

// Recharts writes colours as SVG attributes, where var() does not resolve: read the tokens.
export const token = (name) => (typeof window === 'undefined' ? undefined : getComputedStyle(document.documentElement).getPropertyValue(name).trim() || undefined);
