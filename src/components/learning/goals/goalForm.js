// The study goal as a form: what the fields start with, what each step sends, error texts, and
// how a saved goal is written out. Pure, so it is tested without a browser. The rules themselves
// are in shared/learning.js (validateGoal), used by the browser and the API alike.
import { EXAM_SYSTEMS, addDays, examSystemLabel, scoreProblem, tashkentDay, validateGoal } from '../../../../shared/learning.js';
import { formatDay } from '../../../lib/format.js';
import { plural } from '../practice/text.js';

export const STEP_FIELDS = [['examSystem', 'subjects'], ['targetScore', 'currentLevel', 'examDate'], ['minutesPerDay', 'studyDays']];
export const WEEKDAYS = { uz: ['Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha', 'Ya'], ru: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] };
const WEEKDAY_NAMES = {
  uz: ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'],
  ru: ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'],
};
export const weekdayName = (day, lang) => WEEKDAY_NAMES[lang === 'ru' ? 'ru' : 'uz'][day - 1];

export const scoreText = (n) => String(Math.round(Number(n) * 10) / 10).replace('.', ',');

// ---------- options ----------

// Main subjects a DTM student may choose, in order, from the pairs there are papers for.
// Without any paper every subject of the bank may be combined.
export const firstMains = (exam) => [...new Set(exam.pairs.length ? exam.pairs.map((p) => p[0]) : exam.subjects)].filter(Boolean).sort();
export const secondMains = (exam, first) => [...new Set(exam.pairs.length ? exam.pairs.filter((p) => p[0] === first).map((p) => p[1]) : exam.subjects.filter((s) => s !== first))].filter(Boolean).sort();

// The exams to offer. The goal's own exam, subjects and pair stay on the list even when their
// last paper was taken down, so that an edit does not silently change them.
export function examChoices(options, goal) {
  const exams = (options?.exams || []).map((e) => ({ ...e, subjects: e.subjects.filter(Boolean), pairs: [...e.pairs] })).filter((e) => e.subjects.length > 0);
  if (!goal?.examSystem || !goal.subjects?.length) return exams;
  let own = exams.find((e) => e.system === goal.examSystem);
  if (!own) { own = { system: goal.examSystem, subjects: [], pairs: [], mocks: 0 }; exams.push(own); }
  own.subjects = [...new Set([...own.subjects, ...goal.subjects])];
  if (EXAM_SYSTEMS[own.system]?.pair && own.pairs.length && !own.pairs.some((p) => p[0] === goal.subjects[0] && p[1] === goal.subjects[1])) own.pairs.push([...goal.subjects]);
  return exams;
}

// Months from this one on, as 'YYYY-MM'; a saved later one is added.
export function monthChoices(today = tashkentDay(), saved = null, count = 24) {
  const [y, m] = today.split('-').map(Number);
  const list = Array.from({ length: count }, (_, i) => { const n = y * 12 + m - 1 + i; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; });
  return saved && saved > list[list.length - 1] ? [...list, saved] : list;
}
export function monthText(period, lang) {
  const day = new Date(`${period}-01T00:00:00`);
  if (lang === 'ru') return day.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(/\s*г\.$/, '');
  return formatDay(day, 'uz', { year: true }).replace(/^1-/, '');
}

// ---------- the form ----------

export const datePassed = (goal, today) => (goal.examDateKind === 'approximate' ? !!goal.examPeriod && goal.examPeriod < today.slice(0, 7) : !!goal.examDate && goal.examDate < today);

// First set-up starts with suggested study days and time; an edit shows only what was saved.
export function goalToForm(goal, { exams = [], today = tashkentDay(), edit = false } = {}) {
  const passed = datePassed(goal, today);
  const form = {
    examSystem: goal.examSystem || '', subjects: [...(goal.subjects || [])],
    targetScore: goal.targetScore === null || goal.targetScore === undefined ? '' : scoreText(goal.targetScore),
    currentLevel: goal.currentLevel === null || goal.currentLevel === undefined ? '' : scoreText(goal.currentLevel),
    // A date that has passed is not offered again; the form says so (passedDate).
    examDateKind: passed ? 'unknown' : goal.examDateKind || 'unknown',
    examDate: !passed && goal.examDateKind === 'exact' ? goal.examDate || '' : '',
    examPeriod: !passed && goal.examDateKind === 'approximate' ? goal.examPeriod || '' : '',
    passedDate: passed ? goal.examDate : null,
    minutesPerDay: goal.minutesPerDay || (edit ? null : 30),
    studyDays: goal.studyDays?.length ? [...goal.studyDays] : edit ? [] : [1, 2, 3, 4, 5, 6],
  };
  return !form.examSystem && exams.length === 1 ? chooseExam(form, exams[0], goal) : form;
}

// Choosing another exam: its subjects are different and so is its scale. A target that was set
// on the profile before goals existed is a DTM score.
export function chooseExam(form, exam, goal) {
  if (form.examSystem === exam.system) return form;
  const back = goal?.examSystem === exam.system;
  const keepScore = exam.system === (goal?.examSystem || 'dtm') && !!goal;
  const pair = EXAM_SYSTEMS[exam.system]?.pair;
  let subjects = back ? [...goal.subjects] : !pair && exam.subjects.length === 1 ? [...exam.subjects] : [];
  if (pair && !back) { const firsts = firstMains(exam); if (firsts.length === 1) subjects = chooseFirst(exam, firsts[0]); }
  return {
    ...form, examSystem: exam.system, subjects,
    targetScore: keepScore && goal.targetScore !== null && !scoreProblem(exam.system, goal.targetScore) ? scoreText(goal.targetScore) : '',
    currentLevel: back && goal.currentLevel !== null ? scoreText(goal.currentLevel) : '',
  };
}
export function chooseFirst(exam, first, second = null) {
  const seconds = secondMains(exam, first);
  return seconds.includes(second) ? [first, second] : seconds.length === 1 ? [first, seconds[0]] : [first];
}

// What one step (0, 1, 2) sends. The first also sends the scores when the exam changed, so that a
// score on the old exam's scale cannot stay behind if the student leaves here.
export function stepPayload(step, form, goal) {
  if (step === 0) {
    const changed = form.examSystem !== goal?.examSystem;
    return { examSystem: form.examSystem, subjects: form.subjects.filter(Boolean), ...(changed ? { targetScore: form.targetScore || null, currentLevel: form.currentLevel || null } : {}) };
  }
  if (step === 1) return {
    targetScore: form.targetScore.trim() || null, currentLevel: form.currentLevel.trim() || null, examDateKind: form.examDateKind,
    ...(form.examDateKind === 'exact' ? { examDate: form.examDate } : {}), ...(form.examDateKind === 'approximate' ? { examPeriod: form.examPeriod } : {}),
  };
  return { minutesPerDay: form.minutesPerDay, studyDays: form.studyDays };
}
export function checkForm(payload, form, today = tashkentDay()) {
  const { errors } = validateGoal(payload, { today, current: { examSystem: form.examSystem } });
  if (errors.examSystem) delete errors.subjects; // one thing at a time
  return errors;
}
// Fields (as errors name them) that differ between two states of the form.
export function changedFields(before, after) {
  const keys = Object.keys(after).filter((k) => before[k] !== after[k]);
  return keys.map((k) => (k.startsWith('exam') && k !== 'examSystem' ? 'examDate' : k));
}
// The step a student who left half way continues from.
export const resumeStep = (goal) => (!goal.examSystem || !goal.subjects?.length ? 0 : goal.minutesPerDay ? 2 : 1);

export function goalErrorText(field, code, examSystem, lang) {
  const ru = lang === 'ru'; const s = EXAM_SYSTEMS[examSystem];
  const range = s ? `${s.min}–${s.max}` : '';
  const text = {
    'examSystem.required': ['Imtihonni tanlang.', 'Выберите экзамен.'],
    'subjects.required': s?.pair ? ['Ikkita asosiy fanni tanlang.', 'Выберите два профильных предмета.'] : ['Kamida bitta fanni tanlang.', 'Выберите хотя бы один предмет.'],
    'subjects.pair': ['Ikkala asosiy fanni ham tanlang.', 'Выберите оба профильных предмета.'],
    'targetScore.score_invalid': ['Ballni raqam bilan yozing.', 'Введите балл цифрами.'],
    'targetScore.score_range': [`Ball ${range} oralig‘ida bo‘lishi kerak.`, `Балл должен быть в пределах ${range}.`],
    'targetScore.score_step': s?.step === 1 ? ['Butun son yozing.', 'Введите целое число.']
      : s?.step === 0.5 ? ['Ballni 0,5 qadam bilan yozing, masalan 6,5.', 'Укажите балл с шагом 0,5, например 6,5.']
        : [`Bu imtihonda ball ${scoreText(s?.step)} qadam bilan beriladi.`, `В этом экзамене балл идёт с шагом ${scoreText(s?.step)}.`],
    'currentLevel.score_range': [`0 dan ${s?.max} gacha bo‘lgan ballni yozing yoki maydonni bo‘sh qoldiring.`, `Введите балл от 0 до ${s?.max} или оставьте поле пустым.`],
    'examDate.required': ['Sanani tanlang. Hali bilmasangiz, «Hali bilmayman»ni belgilang.', 'Укажите дату. Если её пока нет, выберите «Пока не знаю».'],
    'examDate.past': ['Bu sana o‘tib ketgan. Oldindagi sanani tanlang.', 'Эта дата уже прошла. Выберите будущую.'],
    'examDate.too_far': ['Sana juda uzoq. Uch yildan yaqinrog‘ini tanlang.', 'Слишком далёкая дата. Выберите ближе трёх лет.'],
    'minutesPerDay.required': ['Kuniga qancha vaqt ajratishingizni tanlang.', 'Выберите, сколько времени в день вы готовы заниматься.'],
    'studyDays.required': ['Kamida bitta kunni tanlang.', 'Выберите хотя бы один день.'],
  }[`${field}.${code}`] || ['Bu maydonni tekshiring.', 'Проверьте это поле.'];
  return text[ru ? 1 : 0];
}

// ---------- a saved goal in words ----------

export function goalDateText(goal, lang) {
  if (goal?.examDateKind === 'approximate' && goal.examPeriod) return lang === 'ru' ? `${monthText(goal.examPeriod, lang)}, примерно` : `${monthText(goal.examPeriod, lang)}, taxminan`;
  return goal?.examDate ? formatDay(new Date(`${goal.examDate}T00:00:00`), lang, { year: true }).replace(/\s*г\.$/, '') : null;
}
// Time left until the exam. For an approximate date only the month is known.
export function timeLeftText(goal, lang, today = tashkentDay()) {
  const ru = lang === 'ru';
  if (!goal?.examDate) return null;
  if (datePassed(goal, today)) return ru ? 'Дата экзамена прошла' : 'Imtihon sanasi o‘tgan';
  const days = Math.round((Date.parse(goal.examDate) - Date.parse(today)) / 86_400_000);
  if (goal.examDateKind === 'approximate') {
    if (goal.examPeriod === today.slice(0, 7)) return ru ? 'В этом месяце' : 'Shu oyda';
    return ru ? `Примерно ${days} ${plural(days, 'день', 'дня', 'дней')}` : `Taxminan ${days} kun`;
  }
  if (days === 0) return ru ? 'Сегодня' : 'Bugun';
  if (days === 1) return ru ? 'Завтра' : 'Ertaga';
  return ru ? `${days} ${plural(days, 'день', 'дня', 'дней')}` : `${days} kun`;
}
// Whole days to a fixed exam date still ahead, else null (no date, an approximate month, passed).
export function daysLeft(goal, today = tashkentDay()) {
  if (!goal?.examDate || goal.examDateKind === 'approximate' || datePassed(goal, today)) return null;
  return Math.round((Date.parse(goal.examDate) - Date.parse(today)) / 86_400_000);
}
export const lastDate = (today = tashkentDay()) => addDays(today, 1100);

// An exam result on the scale of the goal, or null when they cannot be compared. DTM papers use
// the real scale. National certificate and A-Level papers give raw points: their share of the
// maximum is an estimate. SAT, IELTS and AP scores do not follow from raw points at all.
export function resultOnGoalScale(exam, goal) {
  if (!exam || !goal?.examSystem || exam.examSystem !== goal.examSystem || !(exam.maxScore > 0)) return null;
  const max = EXAM_SYSTEMS[goal.examSystem].max;
  if (goal.examSystem === 'dtm') return Math.abs(exam.maxScore - max) < 0.5 ? { score: exam.score, estimate: false } : null;
  if (goal.examSystem === 'milliy_sertifikat' || goal.examSystem === 'alevel') return { score: Math.round((exam.score / exam.maxScore) * max * 10) / 10, estimate: true };
  return null;
}

// The goal's scale, the last and best results on it and the distance to the target. Shared with
// the score scale on the dashboard board. about(): "approximately" for a converted result.
export function goalProgress(goal, lastExam, exams, lang) {
  const t = (uz, r) => (lang === 'ru' ? r : uz);
  const max = EXAM_SYSTEMS[goal?.examSystem]?.max; const unit = EXAM_SYSTEMS[goal?.examSystem]?.unit || '';
  const last = resultOnGoalScale(lastExam, goal);
  const all = (exams || []).map((e) => resultOnGoalScale(e, goal)).filter(Boolean);
  const best = all.length > 1 ? all.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  const gap = last && goal.targetScore ? Math.round((goal.targetScore - last.score) * 10) / 10 : null;
  const about = (r) => (r.estimate ? t('taxminan ', 'примерно ') : '');
  const gapText = gap === null ? null : gap > 0
    ? t(`Oxirgi natijadan maqsadgacha ${about(last)}${scoreText(gap)}${unit || ' ball'}.`, `От последнего результата до цели ${about(last)}${scoreText(gap)}${unit || ` ${Number.isInteger(gap) ? plural(gap, 'балл', 'балла', 'баллов') : 'балла'}`}.`)
    : t('Oxirgi natijangiz maqsadga yetdi.', 'Последний результат достиг цели.');
  return { max, unit, last, best, gap, gapText, about };
}

// "DTM imtihonigacha 75 kun" for the dashboard board: only for a date still ahead.
export function examLeadText(goal, lang, today = tashkentDay()) {
  if (!goal?.examSystem || datePassed(goal, today)) return null;
  const left = timeLeftText(goal, lang, today);
  if (!left) return null;
  const exam = examSystemLabel(goal.examSystem, lang);
  const lower = left.charAt(0).toLowerCase() + left.slice(1);
  return lang === 'ru' ? `До экзамена ${exam}: ${lower}` : `${exam} imtihonigacha ${lower}`;
}
