// Wording and small calculations of the practice screens. Pure functions, no JSX: they are
// tested in tests/unit/practice-text.test.js.
import { addDays, daysBetween, subjectLabel, tashkentDay, topicLabel, examSystemLabel } from '../../../../shared/learning.js';

export const letter = (i) => String.fromCharCode(65 + Number(i));

// Russian plural: plural(3, 'вопрос', 'вопроса', 'вопросов').
export function plural(n, one, few, many) {
  const d = Math.abs(n) % 100;
  if (d > 10 && d < 20) return many;
  return d % 10 === 1 ? one : d % 10 >= 2 && d % 10 <= 4 ? few : many;
}
export const questionsText = (n, lang) => (lang === 'ru' ? `${n} ${plural(n, 'вопрос', 'вопроса', 'вопросов')}` : `${n} ta savol`);

// The daily set: half reviews (1 minute), half new questions (1.5). The same figures as the study
// plan (lib/learning/planner.js), so that both screens promise the same time.
export const estimateMinutes = (questions, perQuestion = 1.2) => Math.max(1, Math.round(questions * perQuestion));

export function durationText(seconds, lang) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(s / 60); const h = Math.floor(m / 60);
  const [hour, min, sec] = lang === 'ru' ? ['ч', 'мин', 'с'] : ['soat', 'daq', 'soniya'];
  if (h) return `${h} ${hour} ${m % 60} ${min}`;
  if (m) return s % 60 && m < 10 ? `${m} ${min} ${s % 60} ${sec}` : `${m} ${min}`;
  return `${s} ${sec}`;
}

// "bugun", "ertaga", "3 kundan keyin" for a day in the revision schedule.
export function whenText(day, lang, today = tashkentDay()) {
  const n = daysBetween(today, day);
  if (lang === 'ru') return n <= 0 ? 'сегодня' : n === 1 ? 'завтра' : `через ${n} ${plural(n, 'день', 'дня', 'дней')}`;
  return n <= 0 ? 'bugun' : n === 1 ? 'ertaga' : `${n} kundan keyin`;
}

// Where a question is on its way to being learnt: four revisions in all.
export function stageText({ state, stage, dueOn }, lang, today = tashkentDay()) {
  const ru = lang === 'ru';
  if (state === 'mastered' || !dueOn) return ru ? 'Усвоено' : 'O‘zlashtirildi';
  return ru ? `${stage + 1}-е повторение из 4: ${whenText(dueOn, lang, today)}` : `4 ta takrorlashdan ${stage + 1}-si: ${whenText(dueOn, lang, today)}`;
}

// What an answer changed in the revision schedule. review: from the answer API, null when the
// question was never a mistake.
export function reviewText(review, lang, today = tashkentDay()) {
  if (!review) return '';
  const ru = lang === 'ru';
  const when = review.dueOn ? whenText(review.dueOn, lang, today) : '';
  switch (review.result) {
    case 'added': return ru ? `Вопрос добавлен в ошибки. Повторение ${when}.` : `Savol xatolarga qo‘shildi. Takrorlash ${when}.`;
    case 'reset': return ru ? `Повторения начнутся заново: первое ${when}.` : `Takrorlash boshidan boshlanadi: birinchisi ${when}.`;
    case 'advanced': return ru ? `Следующее повторение ${when}.` : `Keyingi takrorlash ${when}.`;
    case 'mastered': return ru ? 'Вопрос усвоен, повторять его больше не нужно.' : 'Savol o‘zlashtirildi, uni boshqa takrorlash shart emas.';
    default:
      if (!review.dueOn) return '';
      // Correct and due, but not counted: the free revisions of today are used up.
      if (review.dueOn <= today) return ru ? 'Бесплатные повторения на сегодня закончились, поэтому график не изменился.' : 'Bugungi bepul takrorlashlar tugagan, shuning uchun jadval o‘zgarmadi.';
      return ru ? `Повторение по графику ${when}.` : `Jadval bo‘yicha takrorlash ${when}.`;
  }
}

export function historyText(entry, lang) {
  const ru = lang === 'ru';
  return ({
    added: ru ? 'первая ошибка' : 'birinchi xato', reset: ru ? 'снова ошибка, начали заново' : 'yana xato, boshidan boshlandi',
    advanced: ru ? `верно, повторение ${entry.stage} из 4` : `to‘g‘ri, 4 tadan ${entry.stage}-takrorlash`, mastered: ru ? 'верно, вопрос усвоен' : 'to‘g‘ri, savol o‘zlashtirildi',
  })[entry.result] || '';
}

const KINDS = {
  daily: ['Bugungi 10', 'Десятка дня'], topic: ['Mavzu mashqi', 'Практика по теме'],
  review: ['Takrorlash', 'Повторение'], retry: ['Qayta ishlash', 'Повторное решение'],
};
export const kindLabel = (kind, lang) => (KINDS[kind] || ['Mashq', 'Практика'])[lang === 'ru' ? 1 : 0];

// "Matematika: Geometriya", from the settings a set was started with.
export function configText(config, lang) {
  const topics = config?.topics || [];
  if (topics.length === 1) return `${subjectLabel(topics[0].subject, lang)}: ${topicLabel(topics[0].topic, topics[0].label, lang)}`;
  if (config?.subject) return subjectLabel(config.subject, lang);
  return config?.examSystem ? examSystemLabel(config.examSystem, lang) : '';
}

export function parseOptions(options) {
  if (typeof options !== 'string') return Array.isArray(options) ? options : [];
  try { const list = JSON.parse(options); return Array.isArray(list) ? list : []; } catch { return []; }
}
export const isChoice = (type) => !type || ['mcq', 'matching', 'true_false'].includes(type);
const indexes = (value) => (Array.isArray(value) ? value.map(Number) : (String(value ?? '').match(/\d+/g) || []).map(Number));
export function parseParts(value) {
  try { const p = typeof value === 'string' ? JSON.parse(value) : value; return { a: String(p?.a ?? ''), b: String(p?.b ?? '') }; } catch { return { a: '', b: '' }; }
}

// Which options are the key and which the student chose, for the types that have options.
export function optionMarks(question) {
  const r = question.result || {};
  if (question.questionType === 'multi_select') return { correct: r.locked ? [] : indexes(r.correctAnswer), chosen: indexes(r.userAnswer) };
  const key = Number.isInteger(r.correctOptionIndex) ? [r.correctOptionIndex] : [];
  return { correct: key, chosen: /^\d+$/.test(String(r.userAnswer ?? '')) ? [Number(r.userAnswer)] : [] };
}

// The answer as the server takes it (a string), or null while there is nothing to send.
export function answerPayload(question, value) {
  if (value === null || value === undefined) return null;
  if (question.questionType === 'multi_select') return Array.isArray(value) && value.length ? JSON.stringify(value) : null;
  if (question.questionType === 'multipart_ab') {
    const p = parseParts(value);
    // Half an answer is always wrong, so both parts are asked for.
    return p.a.trim() && p.b.trim() ? JSON.stringify({ a: p.a.trim(), b: p.b.trim() }) : null;
  }
  const text = String(value).trim();
  if (question.questionType === 'numeric' && !/^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d{1,3})?$/.test(text)) return null;
  return text || null;
}

// The explanation in the student's language, or in the other one. other: it is the other one.
export function explanationOf(result, lang) {
  const [own, alt] = lang === 'ru' ? [result?.explanationRu, result?.explanationUz] : [result?.explanationUz, result?.explanationRu];
  if (own?.trim()) return { text: own, other: false };
  return alt?.trim() ? { text: alt, other: true } : null;
}

// The next question without an answer after index i, then from the start; -1 when all are answered.
export function nextUnanswered(questions, i, skip = new Set()) {
  for (let k = 1; k <= questions.length; k += 1) {
    const j = (i + k) % questions.length;
    if (!questions[j].answered && !skip.has(questions[j].id)) return j;
  }
  return -1;
}

// A daily set can be finished until the end of the next day (learning_submit_answer).
export const dailyExpired = (session, today = tashkentDay()) => session.kind === 'daily' && !!session.day && session.day < addDays(today, -1);

// The practice form: what is chosen at first. A preset names an exam, a subject or a topic; one
// that has no questions is ignored. subject '' means all subjects (of the goal).
export function initialChoice({ bank, scope, preset }) {
  const has = (f) => bank.some(f);
  const wanted = preset?.examSystem || (preset?.subject && has((t) => t.examSystem === scope.examSystem && t.subject === preset.subject) ? scope.examSystem : bank.find((t) => preset?.subject && t.subject === preset.subject)?.examSystem);
  const examSystem = [wanted, scope.examSystem].find((x) => x && has((t) => t.examSystem === x)) || bank[0]?.examSystem || null;
  const subjects = [...new Set(bank.filter((t) => t.examSystem === examSystem).map((t) => t.subject))];
  const goal = examSystem === scope.examSystem ? subjects.filter((x) => scope.subjects.includes(x)) : [];
  const subject = subjects.includes(preset?.subject) ? preset.subject : subjects.length === 1 ? subjects[0] : goal.length === 1 ? goal[0] : '';
  const topics = subject && preset?.topic && has((t) => t.examSystem === examSystem && t.subject === subject && t.topic === preset.topic) ? [preset.topic] : [];
  return { examSystem, subject, topics, difficulties: [], count: 10, source: preset?.source };
}
// The choice as POST practice/start takes it.
export function practiceBody({ examSystem, subject, topics, difficulties, count, source }) {
  const weak = topics.includes('weak');
  return {
    examSystem, count, ...(source ? { source } : {}), ...(subject ? { subject } : {}), ...(difficulties.length && !weak ? { difficulties } : {}),
    ...(weak ? { focus: 'weak' } : topics.length ? { topics } : {}),
  };
}
