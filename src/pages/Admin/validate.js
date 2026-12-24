import { questionProblem } from '../../../shared/questionKey.js';
import { examProblem, isServed, isUsable } from '../../../shared/examQuestions.js';

// IPv4 (each octet 0-255) or an IPv6 literal; the blacklist is matched against the request IP.
export function isValidIp(ip) {
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) return v4.slice(1).every((o) => Number(o) <= 255);
  return /^[0-9a-fA-F:]+$/.test(ip) && ip.includes(':') && ip.length <= 39;
}

// <input type="datetime-local"> works in local time without a zone. Convert both ways so
// a test set to open at 09:00 in Tashkent is stored as 04:00Z, not 09:00Z.
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const KEY_ERROR = {
  no_key: {
    numeric: 'To‘g‘ri javob son bo‘lishi kerak (masalan: 2,5).',
    multi_select: 'Kamida bitta to‘g‘ri variantni belgilang.',
    written: 'To‘g‘ri javobni yozing.',
    multipart_ab: 'A va B qismlarining to‘g‘ri javobini yozing.',
  },
  key_range: 'To‘g‘ri variantlar ro‘yxati noto‘g‘ri.',
  tolerance: 'Xatolik chegarasi 0 yoki musbat son bo‘lishi kerak.',
  ambiguous_key: 'To‘g‘ri javobdagi son ikki xil o‘qiladi: “1,250” 1250 ham, 1.25 ham bo‘lishi mumkin. 1250 yoki 1.25 deb yozing. Bir nechta javobni vergul va bo‘shliq bilan ajrating.',
  no_text: 'Savol matnini yozing yoki rasm biriktiring.',
  empty_correct: 'To‘g‘ri deb belgilangan variant bo‘sh.',
  empty_option: 'Bo‘sh variant bor. Uni to‘ldiring yoki olib tashlang.',
  duplicate_options: 'Ikki variant bir xil.',
};

// Checks a question before an admin saves or approves it: its key and its content. Returns an
// error message in Uzbek, or null. The rule is shared with grading and the database.
// pdf: the test has a PDF paper (hasPdf), so the question itself may be blank.
export function questionError(q, { pdf = false } = {}) {
  const problem = questionProblem(q, { pdf });
  if (!problem) return null;
  if (problem === 'options') return q?.question_type === 'true_false' ? 'To‘g‘ri/noto‘g‘ri savolida ikkita variant bo‘ladi.' : 'Kamida ikkita variant kerak.';
  return problem === 'no_key' ? KEY_ERROR.no_key[q?.question_type] || 'To‘g‘ri variantni belgilang.' : KEY_ERROR[problem];
}

const DTM_SECTIONS = '90 savolli DTM testida 1–30 majburiy fanlar, 31–60 va 61–90 ikki xil asosiy fan bo‘ladi. Test sozlamasida ikki xil asosiy fanni tanlang';
// Why students cannot start a test, in Uzbek, or null. The database applies the same rule.
export function examProblemText(questions, test) {
  const problem = examProblem(questions, test);
  if (!problem) return null;
  const usable = questions.filter((q) => isUsable(q, test)).length;
  const incomplete = questions.filter(isServed).length - usable;
  const hint = incomplete ? ` (${incomplete} ta tasdiqlangan savolni to‘g‘rilash kerak)` : '';
  return {
    empty: `tasdiqlangan savol yo‘q${hint}`,
    no_declared_count: 'savollar soni ko‘rsatilmagan',
    count: `e’lon qilingan ${test.question_count} ta savol o‘rniga ${usable} ta yaroqli tasdiqlangan savol bor${hint}`,
    order: `savol raqamlari 1 dan ${test.question_count} gacha uzluksiz emas`,
    sections: DTM_SECTIONS,
    unapproved: `ayrim savollar hali tasdiqlanmagan yoki to‘liq emas${hint}`,
  }[problem];
}

// Per-test scoring options (mock_tests.scoring_config), as the database accepts them.
export function normalizeScoringConfigInput({ multiSelect, negativeMarking }) {
  const out = {};
  if (multiSelect === 'strict' || multiSelect === 'partial') out.multiSelect = multiSelect;
  const n = Number(negativeMarking);
  if (Number.isFinite(n) && n > 0) out.negativeMarking = Math.min(1, Math.round(n * 100) / 100);
  return out;
}
