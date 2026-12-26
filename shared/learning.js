// Learning rules used by both the API and the browser: subjects, exam systems, score ranges,
// goal validation and what each plan includes. No answers and no student data here.

export const MAX_PRACTICE_COUNT = 50; // the most questions one set takes

// Keys match public.learning_subject_key() (migration 014). A subject that is not listed keeps
// the name an admin gave it.
export const SUBJECT_LABELS = Object.freeze({
  matematika: { uz: 'Matematika', ru: 'Математика' },
  ona_tili: { uz: 'Ona tili va adabiyot', ru: 'Родной язык и литература' },
  tarix: { uz: 'Tarix', ru: 'История' },
  ingliz_tili: { uz: 'Ingliz tili', ru: 'Английский язык' },
  rus_tili: { uz: 'Rus tili', ru: 'Русский язык' },
  fizika: { uz: 'Fizika', ru: 'Физика' },
  kimyo: { uz: 'Kimyo', ru: 'Химия' },
  biologiya: { uz: 'Biologiya', ru: 'Биология' },
  geografiya: { uz: 'Geografiya', ru: 'География' },
});
export function subjectLabel(key, lang = 'uz') {
  if (!key) return lang === 'ru' ? 'Другое' : 'Boshqa';
  const known = SUBJECT_LABELS[key];
  if (known) return known[lang === 'ru' ? 'ru' : 'uz'];
  return key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, ' ');
}

// Russian names of the topics in the question bank. Topic names are written in Uzbek; one
// without a translation is shown as written.
const TOPICS_RU = {
  algebra: 'Алгебра', arifmetika: 'Арифметика', 'ehtimollar nazariyasi': 'Теория вероятностей', funksiyalar: 'Функции',
  geometriya: 'Геометрия', kombinatorika: 'Комбинаторика', 'matematik analiz': 'Математический анализ', 'matnli masalalar': 'Текстовые задачи',
  'sonlar nazariyasi': 'Теория чисел', statistika: 'Статистика', stereometriya: 'Стереометрия', trigonometriya: 'Тригонометрия',
};
export function topicLabel(key, label, lang = 'uz') {
  if (!key) return lang === 'ru' ? 'Без темы' : 'Mavzusi belgilanmagan';
  if (lang === 'ru' && TOPICS_RU[key]) return TOPICS_RU[key];
  return label || key.charAt(0).toUpperCase() + key.slice(1);
}

// Score scale of each exam system: what a target may be. compulsory: subjects that are in the
// exam whatever the student chooses. pair: the student chooses two main subjects, in order.
export const EXAM_SYSTEMS = Object.freeze({
  dtm: { uz: 'DTM', ru: 'ДТМ', min: 1, max: 189, step: 0.1, suggestions: [120, 150, 170, 189], compulsory: ['ona_tili', 'matematika', 'tarix'], pair: true },
  milliy_sertifikat: { uz: 'Milliy sertifikat', ru: 'Национальный сертификат', min: 1, max: 75, step: 0.1, suggestions: [46, 55, 65, 70], compulsory: [] },
  sat: { uz: 'SAT', ru: 'SAT', min: 400, max: 1600, step: 10, suggestions: [1200, 1350, 1450, 1550], compulsory: [] },
  ielts: { uz: 'IELTS', ru: 'IELTS', min: 1, max: 9, step: 0.5, suggestions: [5.5, 6, 6.5, 7], compulsory: [] },
  alevel: { uz: 'A-Level', ru: 'A-Level', min: 1, max: 100, step: 1, unit: '%', suggestions: [60, 70, 80, 90], compulsory: [] },
  ap: { uz: 'AP', ru: 'AP', min: 1, max: 5, step: 1, suggestions: [3, 4, 5], compulsory: [] },
});
// 'constructor' and the like are not exam systems.
export const isExamSystem = (key) => typeof key === 'string' && Object.hasOwn(EXAM_SYSTEMS, key);
export const examSystemLabel = (key, lang = 'uz') => EXAM_SYSTEMS[key]?.[lang === 'ru' ? 'ru' : 'uz'] || key || '';

export const MINUTE_CHOICES = Object.freeze([15, 30, 45, 60, 90]);
export const PRACTICE_COUNTS = Object.freeze([5, 10, 20]);
export const PREMIUM_PRACTICE_COUNTS = Object.freeze([5, 10, 20, 30, 50]);
export const REVIEW_STAGE_DAYS = Object.freeze([1, 3, 7, 21]); // public.learning_review_days()

// Subjects of a goal including the compulsory ones of its exam.
export function goalSubjects(goal) {
  if (!goal?.examSystem) return [];
  return [...new Set([...(goal.subjects || []), ...(EXAM_SYSTEMS[goal.examSystem]?.compulsory || [])])];
}

const isoDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const score = (v) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : null;
};
export function scoreProblem(examSystem, value) {
  const s = isExamSystem(examSystem) ? EXAM_SYSTEMS[examSystem] : null;
  const n = score(value);
  if (!s || n === null) return 'score_invalid';
  if (n < s.min || n > s.max) return 'score_range';
  return Math.abs(n / s.step - Math.round(n / s.step)) > 1e-6 ? 'score_step' : null;
}

// Checks a (partial) goal update. Returns { errors: {field: code}, value } where value is what
// learning_save_goals() takes. today: 'YYYY-MM-DD' in Tashkent. current: the saved goal.
export function validateGoal(input, { today, current = {} } = {}) {
  const errors = {}; const value = {};
  const has = (k) => input !== null && typeof input === 'object' && Object.prototype.hasOwnProperty.call(input, k);
  const wanted = has('examSystem') ? input.examSystem : current.examSystem;
  const system = isExamSystem(wanted) ? wanted : null;
  if (has('examSystem')) {
    if (!system) errors.examSystem = 'required'; else value.examSystem = input.examSystem;
  }
  if (has('subjects')) {
    const list = Array.isArray(input.subjects) ? [...new Set(input.subjects)] : [];
    if (!list.every((s) => typeof s === 'string' && s.trim() && s.length <= 60) || list.length > 8) errors.subjects = 'invalid';
    else if (list.length === 0) errors.subjects = 'required';
    else if (EXAM_SYSTEMS[system]?.pair && list.length !== 2) errors.subjects = 'pair';
    else value.subjects = list;
  }
  if (has('targetScore')) {
    if (input.targetScore === null || input.targetScore === '') value.targetScore = null;
    else { const p = scoreProblem(system, input.targetScore); if (p) errors.targetScore = p; else value.targetScore = String(score(input.targetScore)); }
  }
  if (has('currentLevel')) {
    if (input.currentLevel === null || input.currentLevel === '') value.currentLevel = null;
    else {
      const n = score(input.currentLevel);
      if (n === null || n < 0 || n > (EXAM_SYSTEMS[system]?.max ?? 0)) errors.currentLevel = 'score_range'; else value.currentLevel = n;
    }
  }
  if (has('examDateKind')) {
    value.examDateKind = input.examDateKind;
    if (input.examDateKind === 'unknown') { value.examDate = null; value.examPeriod = null; }
    else if (input.examDateKind === 'exact') {
      if (!isoDay(input.examDate)) errors.examDate = 'required';
      else if (today && input.examDate < today) errors.examDate = 'past';
      else if (today && Date.parse(input.examDate) - Date.parse(today) > 1100 * 86_400_000) errors.examDate = 'too_far';
      else { value.examDate = input.examDate; value.examPeriod = null; }
    } else if (input.examDateKind === 'approximate') {
      if (typeof input.examPeriod !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(input.examPeriod)) errors.examDate = 'required';
      else if (today && input.examPeriod < today.slice(0, 7)) errors.examDate = 'past';
      else if (today && Number(input.examPeriod.slice(0, 4)) > Number(today.slice(0, 4)) + 3) errors.examDate = 'too_far';
      else {
        value.examPeriod = input.examPeriod;
        // Counted from the first day of the month, or from today when that month has begun.
        value.examDate = today && `${input.examPeriod}-01` < today ? today : `${input.examPeriod}-01`;
      }
    } else errors.examDate = 'required';
  }
  if (has('minutesPerDay')) {
    const n = Number(input.minutesPerDay);
    if (!Number.isInteger(n) || n < 10 || n > 300) errors.minutesPerDay = 'required'; else value.minutesPerDay = n;
  }
  if (has('studyDays')) {
    const days = Array.isArray(input.studyDays) ? [...new Set(input.studyDays.map(Number))] : [];
    if (days.length === 0 || !days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) errors.studyDays = 'required';
    else value.studyDays = days.sort((a, b) => a - b);
  }
  // The subjects of another exam are other subjects (DTM needs a pair).
  if (value.examSystem && current.examSystem && value.examSystem !== current.examSystem && !has('subjects')) errors.subjects = 'required';
  // A new exam makes an old target meaningless unless a new one came with it.
  if (value.examSystem && value.examSystem !== current.examSystem && !has('targetScore') && current.targetScore
      && (current.examSystem || scoreProblem(value.examSystem, current.targetScore))) value.targetScore = null;
  if (value.examSystem && value.examSystem !== current.examSystem && !has('currentLevel') && current.currentLevel != null) value.currentLevel = null;
  if (has('status')) { if (['skipped', 'completed'].includes(input.status)) value.status = input.status; else errors.status = 'invalid'; }
  if (value.status === 'completed') {
    if (!(value.examSystem || current.examSystem)) errors.examSystem = 'required';
    if (!(value.subjects || current.subjects)?.length) errors.subjects = errors.subjects || 'required';
  }
  return { errors, value };
}

// The calendar day in Tashkent (UTC+5, no daylight saving).
export const tashkentDay = (date = new Date()) => new Date(date.getTime() + 5 * 3600_000).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
export const isoWeekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7; // Monday 1 ... Sunday 7
