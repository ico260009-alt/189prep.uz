// Wording of the study plan and what starting a task sends. Pure functions, no JSX.
import { EXAM_SYSTEMS, daysBetween, examSystemLabel, isoWeekday, subjectLabel, topicLabel } from '../../../../shared/learning.js';
import { formatDay } from '../../../lib/format.js';
import { plural, questionsText } from '../practice/text.js';

const pick = (pair, lang) => pair?.[lang === 'ru' ? 1 : 0] || '';
const SHORT = [['Du', 'Пн'], ['Se', 'Вт'], ['Cho', 'Ср'], ['Pa', 'Чт'], ['Ju', 'Пт'], ['Sha', 'Сб'], ['Ya', 'Вс']];
const LONG = [['dushanba', 'понедельник'], ['seshanba', 'вторник'], ['chorshanba', 'среда'], ['payshanba', 'четверг'], ['juma', 'пятница'], ['shanba', 'суббота'], ['yakshanba', 'воскресенье']];
export const weekdayShort = (day, lang) => pick(SHORT[isoWeekday(day) - 1], lang);
export const weekdayLong = (day, lang) => pick(LONG[isoWeekday(day) - 1], lang);
// Noon, so that the time zone of the device does not move the date.
export const dateText = (day, lang) => formatDay(`${day}T12:00:00`, lang);
export function rangeText(from, to, lang) {
  if (lang === 'ru' && from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${dateText(to, lang)}`;
  return `${dateText(from, lang)} – ${dateText(to, lang)}`;
}
export const dayName = (day, today, lang) => {
  const n = daysBetween(today, day);
  if (n === 0) return pick(['Bugun', 'Сегодня'], lang);
  if (n === 1) return pick(['Ertaga', 'Завтра'], lang);
  if (n === -1) return pick(['Kecha', 'Вчера'], lang);
  const w = weekdayLong(day, lang);
  return w.charAt(0).toUpperCase() + w.slice(1);
};
export const daysText = (n, lang) => (lang === 'ru' ? `${n} ${plural(n, 'день', 'дня', 'дней')}` : `${n} kun`);
export function minutesText(n, lang) {
  if (n >= 60) { const h = Math.floor(n / 60); const m = n % 60; return lang === 'ru' ? `${h} ч${m ? ` ${m} мин` : ''}` : `${h} soat${m ? ` ${m} daqiqa` : ''}`; }
  return lang === 'ru' ? `${n} мин` : `${n} daqiqa`;
}

export function taskTitle(t, lang) {
  switch (t.kind) {
    case 'daily': return pick(['Bugungi 10', 'Десятка дня'], lang);
    case 'review': return pick(['Xatolarni takrorlash', 'Повторение ошибок'], lang);
    case 'topic': return topicLabel(t.topic, t.label, lang);
    case 'mock': return pick(['Mock test', 'Пробный тест'], lang);
    case 'analysis': return pick(['Mock test tahlili', 'Разбор пробного теста'], lang);
    default: return t.subject ? subjectLabel(t.subject, lang) : pick(['Aralash mashq', 'Смешанная практика'], lang);
  }
}
// What the task is about, before its size.
export function taskNote(t, lang) {
  switch (t.kind) {
    case 'daily': return pick(['xatolar, zaif mavzular va yangi savollar', 'ошибки, слабые темы и новые вопросы'], lang);
    case 'review': return pick(['bugungacha qaytarilishi kerak bo‘lgan savollar', 'вопросы, которые пора повторить'], lang);
    case 'topic': return subjectLabel(t.subject, lang);
    case 'mock': return [t.payload.title, t.payload.retake && pick(['qayta ishlash', 'ещё раз'], lang)].filter(Boolean).join(', ');
    case 'analysis': return [t.payload.title, pick(['xatolar sababini ko‘rib chiqing', 'разберите, почему ошиблись'], lang)].filter(Boolean).join(': ');
    default: return pick(['turli mavzulardan savollar', 'вопросы из разных тем'], lang);
  }
}
export const taskSize = (t, lang) => [`${lang === 'ru' ? 'примерно' : 'taxminan'} ${minutesText(t.minutes, lang)}`, t.questionCount && t.kind !== 'daily' ? questionsText(t.questionCount, lang) : null].filter(Boolean).join(', ');

// The request that starts a task: [kind, body] for useStartSet().
export function taskStart(t, examSystem) {
  const link = t.id ? { planTaskId: t.id } : {};
  if (t.kind === 'daily') return ['daily', {}];
  if (t.kind === 'review') return ['review', { count: t.questionCount, ...link }];
  return ['practice', { ...(examSystem ? { examSystem } : {}), ...(t.subject ? { subject: t.subject } : {}), ...(t.topic ? { topics: [t.topic] } : {}), count: t.questionCount, source: 'plan', ...link }];
}

const REASONS = {
  new: ['Reja maqsadingiz, vaqtingiz va javoblaringiz asosida tuzildi.', 'План составлен по вашей цели, времени и ответам.'],
  date_changed: ['Imtihon sanasi o‘zgardi, reja yangi sanaga moslandi.', 'Дата экзамена изменилась, план подстроен под неё.'],
  goal_changed: ['Maqsadingiz o‘zgardi, reja shunga qarab yangilandi.', 'Ваша цель изменилась, план обновлён под неё.'],
  time_changed: ['Kunlik vaqt yoki o‘quv kunlari o‘zgardi, vazifalar qayta taqsimlandi.', 'Изменилось время или дни занятий, задания распределены заново.'],
  mock_completed: ['Mock test natijasi rejaga qo‘shildi: tahlil va kerakli mavzular kiritildi.', 'Учли результат пробного теста: добавили разбор и нужные темы.'],
  missed_day: ['Bajarilmay qolgan ishlar keyingi kunlarga taqsimlandi. Kunlik vaqt oshmadi.', 'Несделанное распределено по следующим дням. Больше времени в день не потребуется.'],
  returned: ['Qaytganingizdan xursandmiz. Reja bugundan boshlab qayta tuzildi, qolib ketgan ishlar ustiga qo‘shilmadi.', 'Рады, что вы вернулись. План составлен заново с сегодняшнего дня, пропущенное не накопилось.'],
  content_changed: ['Rejadagi ayrim savollar yoki testlar yangilandi, shuning uchun reja ham o‘zgardi.', 'Часть вопросов или тестов в плане обновилась, поэтому изменился и план.'],
  reviews_changed: ['Takrorlanadigan savollar soni o‘zgardi, reja shunga moslandi.', 'Число вопросов на повторение изменилось, план подстроен.'],
  topics_changed: ['Mavzular bo‘yicha natijangiz o‘zgardi. Ertadan boshlab reja shunga mos.', 'Ваши результаты по темам изменились. С завтрашнего дня план это учитывает.'],
  extended: ['Rejaga keyingi kunlar qo‘shildi.', 'В план добавлены следующие дни.'],
  focus_added: ['Tanlagan mavzuingiz ertadan boshlab rejaga kiritildi.', 'Выбранная тема включена в план с завтрашнего дня.'],
  focus_removed: ['Mavzu tanlanganlardan olib tashlandi, reja ertadan boshlab yangilandi.', 'Тема убрана из выбранных, план обновлён с завтрашнего дня.'],
  rebuild: ['Reja bugundan boshlab qayta tuzildi.', 'План составлен заново с сегодняшнего дня.'],
};
// What changed and why; nothing once it is old news. today: 'YYYY-MM-DD'.
export function reasonText(reason, today, lang) {
  if (!reason || !REASONS[reason.code] || (reason.on && daysBetween(reason.on, today) > 1)) return '';
  const lighter = ['missed_day', 'returned'].includes(reason.code) && reason.lighter
    ? pick([' Oxirgi kunlarda ko‘p ish qolib ketgani uchun kunlik hajm biroz kamaytirildi.', ' В последние дни многое осталось несделанным, поэтому объём на день немного уменьшен.'], lang) : '';
  return pick(REASONS[reason.code], lang) + lighter;
}

// The line under the page title: how far the exam is.
export function examText({ exam, goal }, lang) {
  const ru = lang === 'ru'; const name = EXAM_SYSTEMS[goal.examSystem] ? examSystemLabel(goal.examSystem, lang) : '';
  switch (exam.state) {
    case 'ahead': return exam.exact
      ? (ru ? `До экзамена ${name}: ${daysText(exam.daysLeft, lang)}, ${dateText(exam.date, lang)}.` : `${name} imtihonigacha ${daysText(exam.daysLeft, lang)}, ${dateText(exam.date, lang)}.`)
      : (ru ? `До экзамена ${name} не меньше ${exam.daysLeft} дн. Точная дата пока не указана.` : `${name} imtihonigacha kamida ${daysText(exam.daysLeft, lang)}. Aniq sana hali kiritilmagan.`);
    case 'month': return ru ? `Экзамен ${name} в этом месяце. Точная дата пока не указана.` : `${name} imtihoni shu oyda. Aniq sana hali kiritilmagan.`;
    case 'tomorrow': return ru ? `Экзамен ${name} завтра. Сегодня только лёгкое повторение.` : `${name} imtihoni ertaga. Bugun faqat yengil takrorlash.`;
    case 'today': return ru ? `Экзамен ${name} сегодня. Удачи!` : `${name} imtihoni bugun. Omad!`;
    case 'passed': return ru ? 'Дата экзамена прошла.' : 'Imtihon sanasi o‘tdi.';
    default: return ru ? `Подготовка к экзамену ${name}. Дата пока не указана.` : `${name} imtihoniga tayyorgarlik. Sana hali kiritilmagan.`;
  }
}
