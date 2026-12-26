// Recommendations of the analytics: what to do next, each with the screen where it is done.
import { Loader2 } from 'lucide-react';
import { subjectLabel } from '../../../../shared/learning.js';
import { questionsText } from '../practice/text.js';
import { weakKey, practiceBody } from '../goals/weakPractice.js';
import { answersText, daysText, nameOf, rightOf } from './format';

// Weak topics rest on the learner's own window, whatever period the page shows, so it is named.
function describe(r, lang, windowDays) {
  const ru = lang === 'ru';
  switch (r.kind) {
    case 'review': return [ru ? `Повторите ошибки: сегодня ${questionsText(r.count, lang)}` : `Xatolarni takrorlang: bugun ${questionsText(r.count, lang)}`, ru ? 'Повторение по графику закрепляет исправленное.' : 'Jadval bo‘yicha takrorlash tuzatilgan xatoni mustahkamlaydi.', ru ? 'Повторить' : 'Takrorlash'];
    case 'topic': return [ru ? `Потренируйте тему «${nameOf(r, lang)}»` : `${nameOf(r, lang)} mavzusini mashq qiling`, `${subjectLabel(r.subject, lang)}, ${ru ? `за ${windowDays} дней` : `${windowDays} kunda`} ${rightOf(r, lang)}`, ru ? '10 вопросов' : '10 ta savol'];
    case 'more_answers': return [ru ? 'Решите ещё немного вопросов' : 'Yana biroz savol yeching', ru ? `До первой оценки темы осталось: ${answersText(r.needed, lang)}.` : `Mavzuga birinchi baho berish uchun yana ${answersText(r.needed, lang)} kerak.`, ru ? '10 вопросов' : '10 ta savol'];
    case 'mock': return [ru ? 'Пройдите пробный тест' : 'Mock test ishlang', r.daysAgo === null ? (ru ? 'Без него нельзя увидеть балл в условиях экзамена.' : 'Usiz imtihon sharoitidagi ballingizni ko‘rib bo‘lmaydi.') : (ru ? `С последнего прошло ${daysText(r.daysAgo, lang)}.` : `Oxirgisidan ${daysText(r.daysAgo, lang)} o‘tdi.`), ru ? 'К тестам' : 'Testlarga o‘tish'];
    case 'unanswered': return [ru ? 'Оставляйте меньше вопросов без ответа' : 'Kamroq savolni javobsiz qoldiring', ru ? `В пробных тестах без ответа ${r.count} из ${r.total}. Потренируйте распределение времени.` : `Mock testlarda ${r.total} tadan ${r.count} tasi javobsiz qolgan. Vaqtni taqsimlashni mashq qiling.`, ru ? 'К тестам' : 'Testlarga o‘tish'];
    case 'points': return [ru ? 'Посмотрите, где взять больше баллов' : 'Qayerdan ko‘proq ball olish mumkinligini ko‘ring', ru ? `Первой в карте баллов стоит «${nameOf(r, lang)}».` : `Ball xaritasida birinchi o‘rinda: ${nameOf(r, lang)}.`, ru ? 'Карта баллов' : 'Ball xaritasi'];
    case 'plan': return [ru ? 'Сверьтесь с личным планом' : 'Shaxsiy rejangizga qarang', ru ? 'В нём занятия по дням до экзамена.' : 'Unda imtihongacha kunlik mashg‘ulotlar bor.', ru ? 'Открыть план' : 'Rejani ochish'];
    default: return [ru ? 'Поставьте цель' : 'Maqsad qo‘ying', ru ? 'Советы станут точнее, когда известны экзамен, предметы и дата.' : 'Imtihon, fanlar va sana ma’lum bo‘lsa, maslahatlar aniqroq bo‘ladi.', ru ? 'Поставить цель' : 'Maqsad qo‘yish'];
  }
}

export default function NextSteps({ items, windowDays, lang, start, busy, navigate }) {
  const ru = lang === 'ru';
  const keyOf = (r) => (r.kind === 'topic' ? weakKey(r) : r.kind === 'more_answers' ? weakKey(null) : r.kind);
  const run = (r) => {
    if (r.kind === 'review') start('review', {}, 'review');
    else if (r.kind === 'topic') start('practice', practiceBody(r, 'analytics'), weakKey(r));
    else if (r.kind === 'more_answers') start('practice', practiceBody(null), weakKey(null));
    else navigate({ mock: '/mocks', unanswered: '/mocks', points: '/points', plan: '/plan', goal: '/onboarding' }[r.kind]);
  };
  return (
    <section className="panel stack" aria-labelledby="an-next">
      <h2 id="an-next" className="t-title t-strong">{ru ? 'Что делать дальше' : 'Keyingi qadamlar'}</h2>
      <ol className="list-plain divided">
        {items.map((r, i) => {
          const [title, why, action] = describe(r, lang, windowDays); const key = keyOf(r);
          return (
            <li key={`${key}${i}`} className="an-step">
              <div className="an-step__text"><p className="t-strong">{title}</p><p className="t-small t-muted">{why}</p></div>
              <button type="button" className={`btn ${i === 0 ? 'btn--primary' : ''}`} disabled={busy !== null} onClick={() => run(r)} aria-label={`${action}: ${title}`}>
                {busy === key && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{action}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
