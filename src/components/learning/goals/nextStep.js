// The next action of the dashboard (nextAction of GET /summary, lib/learning/nextAction.js) in
// words, and what its button does. Pure, so that every kind is tested.
//
// Returns { title, body, cta, run, done? }. done: { id, label } of a plan task the student ticks off.
// run: { type: 'exam', testId } | { type: 'open', to } |
// { type: 'start', kind, body } (useStartSet) | null when there is nothing to start.
// The daily set has its own card (practice/DailyCard.jsx) and is not described here.
import { subjectLabel, topicLabel } from '../../../../shared/learning.js';
import { estimateMinutes, kindLabel, plural, questionsText } from '../practice/text.js';
import { practiceBody } from './weakPractice.js';

const MAX_FREE_SET = 20;

export function nextStep(action, { lang, premium = false, examSystem = null } = {}) {
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  const minutes = (n) => (n > 0 ? t(`${n} daqiqa`, `${n} ${plural(n, 'минута', 'минуты', 'минут')}`) : '');
  switch (action?.kind) {
    case 'continue_exam':
      return { title: t('Boshlangan testni davom ettiring', 'Продолжите начатый тест'), body: t(`${action.title}. Vaqt ketyapti, javoblaringiz saqlangan.`, `${action.title}. Время идёт, ваши ответы сохранены.`),
        cta: t('Davom ettirish', 'Продолжить'), run: { type: 'exam', testId: action.testId } };
    case 'continue_practice':
      return { title: t('Boshlangan mashqni tugating', 'Закончите начатую практику'), body: t(`${kindLabel(action.practiceKind, lang)}: ${action.total} tadan ${action.answered} tasi yechildi.`, `${kindLabel(action.practiceKind, lang)}: решено ${action.answered} из ${action.total}.`),
        cta: t('Davom ettirish', 'Продолжить'), run: { type: 'open', to: `/practice/session/${action.sessionId}` } };
    case 'plan_task': return planStep(action.task, { lang, t, premium, examSystem, minutes });
    case 'review':
      return { title: t(`Takrorlash: ${questionsText(action.count, lang)}`, `Повторение: ${questionsText(action.count, lang)}`), body: t('Avval xato qilgan savollaringiz. Bugun qaytarsangiz, uzoqroq eslab qolasiz.', 'Вопросы, в которых вы ошибались. Если повторить сегодня, запомнятся надолго.'),
        cta: t('Takrorlash', 'Повторить'), run: { type: 'start', kind: 'review', body: {} } };
    case 'weak_topic': {
      const w = action.topic; const name = topicLabel(w.topic, w.label, lang);
      return { title: t(`Eng zaif mavzu: ${name}`, `Самая слабая тема: ${name}`), body: t(`${subjectLabel(w.subject, lang)}. ${w.total} tadan ${w.correct} tasi to‘g‘ri. 10 ta savol, taxminan ${estimateMinutes(10, 1.5)} daqiqa.`, `${subjectLabel(w.subject, lang)}. Верно ${w.correct} из ${w.total}. 10 вопросов, примерно ${estimateMinutes(10, 1.5)} мин.`),
        cta: t('Mashq qilish', 'Тренировать'), run: { type: 'start', kind: 'practice', body: practiceBody(w, 'dashboard') } };
    }
    case 'mock': {
      const body = [action.title, minutes(action.minutes)].filter(Boolean).join(', ');
      // A paper this account cannot open is not a next step: the student picks one that is open.
      if (action.premium && !premium) return { title: t('O‘zingizni mock testda sinang', 'Проверьте себя на пробном тесте'), body: t('Imtihon formatidagi testlardan birini tanlang.', 'Выберите один из тестов в формате экзамена.'), cta: t('Test tanlash', 'Выбрать тест'), run: { type: 'open', to: '/mocks' } };
      return { title: t('O‘zingizni mock testda sinang', 'Проверьте себя на пробном тесте'), body, cta: t('Mock testni boshlash', 'Начать пробный тест'), run: { type: 'exam', testId: action.testId } };
    }
    default:
      return { title: t('Bugungi ishlar bajarildi', 'На сегодня всё сделано'), body: t('Yaxshi ishladingiz. Yangi savollar ertaga chiqadi, hozir esa dam olsangiz ham bo‘ladi.', 'Хорошая работа. Новые вопросы появятся завтра, а сейчас можно отдохнуть.'), cta: null, run: null };
  }
}

function planStep(task, { lang, t, premium, examSystem, minutes }) {
  const p = task.payload || {}; const link = task.id ? { planTaskId: task.id } : {};
  const count = Math.min(task.questionCount || 10, premium ? 50 : MAX_FREE_SET);
  const scope = { ...(p.examSystem || examSystem ? { examSystem: p.examSystem || examSystem } : {}), ...(task.subject ? { subject: task.subject } : {}) };
  const lead = (what) => [t('Bugungi reja', 'План на сегодня'), what, minutes(task.minutes)].filter(Boolean).join(', ');
  const start = (kind, body) => ({ type: 'start', kind, body: { ...body, ...link } });
  const begin = t('Boshlash', 'Начать');
  switch (task.kind) {
    case 'daily': return { title: kindLabel('daily', lang), body: lead(), cta: begin, run: start('daily', {}) };
    case 'review': return { title: t('Xatolarni takrorlash', 'Повторение ошибок'), body: lead(task.subject && subjectLabel(task.subject, lang)), cta: begin,
      run: start('review', { ...(task.subject ? { subject: task.subject } : {}), ...(task.topic ? { topic: task.topic } : {}), ...(task.questionCount ? { count: task.questionCount } : {}) }) };
    case 'topic': return { title: topicLabel(task.topic, task.label, lang), body: lead(subjectLabel(task.subject, lang)), cta: begin, run: start('practice', { ...scope, topics: [task.topic], count, source: 'plan' }) };
    case 'mock': return { title: t('Mock test', 'Пробный тест'), body: lead(p.title), cta: begin, run: p.testId ? { type: 'exam', testId: p.testId } : { type: 'open', to: '/mocks' } };
    case 'analysis': return { title: t('Mock test tahlili', 'Разбор пробного теста'), body: lead(p.title), cta: t('Natijalarni ochish', 'Открыть результаты'), run: { type: 'open', to: p.sessionId ? `/results/${p.sessionId}` : '/results' },
      // Reading a result leaves no trace, so the student says when it is done.
      done: task.id ? { id: task.id, label: t('Tahlil qilindi', 'Разбор сделан') } : null };
    default: return { title: t('Aralash mashq', 'Смешанная практика'), body: lead(task.subject && subjectLabel(task.subject, lang)), cta: begin, run: start('practice', { ...scope, count, source: 'plan' }) };
  }
}
