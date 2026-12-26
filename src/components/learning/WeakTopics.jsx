// The student's weakest topics, or what is missing to name them. One component for the dashboard,
// practice, results and progress, so the same data always reads the same way.
//
// weak: `weak` of GET summary, or GET weak-topics. It draws no heading and no panel.
// onPractise(topic): start a set on that topic; onPractise(null): a mixed set without a topic
// (the short diagnostic, or more practice when nothing is weak).
// busyKey: the running useStartSet() key. goals/weakPractice.js has both the key and the request:
//   onPractise={(t) => start('practice', practiceBody(t), weakKey(t))}
// onMock: optional, offered when all is strong.
// compact: no closing line about the period the answers are from.
import { Loader2 } from 'lucide-react';
import { subjectLabel, topicLabel } from '../../../shared/learning.js';
import { weakKey } from './goals/weakPractice.js';
import './WeakTopics.css';

const CATEGORY = { weak: ['Zaif', 'Слабая'], medium: ['O‘rtacha', 'Средняя'] };

export default function WeakTopics({ weak, lang, windowDays, onPractise, onMock, busyKey = null, compact = false }) {
  const ru = lang === 'ru';
  if (!weak) return null;
  const spin = (key) => busyKey === key && <Loader2 size={14} className="animate-spin" aria-hidden="true" />;
  const mixed = (label) => (
    <button type="button" className="btn" disabled={busyKey !== null} onClick={() => onPractise(null)}>{spin(weakKey(null))}{label}</button>
  );

  if (weak.status === 'insufficient') {
    const n = weak.needed;
    return (
      <div className="stack stack-sm weak-note">
        <p>{ru ? 'Пока рано называть слабые темы.' : 'Zaif mavzularni aytishga hali erta.'}</p>
        <p className="t-small t-muted">{ru
          ? `Чтобы оценить тему, нужно не меньше ${weak.minSample} ответов по ней. До первой оценки осталось ответов: ${n}.`
          : `Mavzuni baholash uchun undan kamida ${weak.minSample} ta javob kerak. Birinchi bahogacha yana ${n} ta javob qoldi.`}</p>
        <div className="cluster">{mixed(ru ? 'Короткая проверка: 10 вопросов' : 'Qisqa sinov: 10 ta savol')}</div>
      </div>
    );
  }
  if (weak.status === 'untagged') {
    return (
      <div className="stack stack-sm weak-note">
        <p>{ru ? 'Вопросы, на которые вы ответили, пока не разбиты по темам.' : 'Siz javob bergan savollar hali mavzularga ajratilmagan.'}</p>
        <p className="t-small t-muted">{ru ? 'Поэтому слабые темы не назвать. Ошибки можно повторить в разделе «Ошибки».' : 'Shuning uchun zaif mavzuni aytib bo‘lmaydi. Xatolaringizni «Xatolar» bo‘limida takrorlang.'}</p>
        <div className="cluster">{mixed(ru ? 'Решать: 10 вопросов' : 'Mashq: 10 ta savol')}</div>
      </div>
    );
  }
  if (weak.status === 'strong') {
    return (
      <div className="stack stack-sm weak-note">
        <p>{ru ? 'Слабых тем не видно: в проверенных темах вы отвечаете уверенно.' : 'Zaif mavzu ko‘rinmayapti: tekshirilgan mavzularda ishonchli javob beryapsiz.'}</p>
        <p className="t-small t-muted">{ru ? 'Проверьте себя на пробном тесте или порешайте вопросы из разных тем.' : 'O‘zingizni mock testda sinang yoki turli mavzulardan savol yeching.'}</p>
        <div className="cluster">
          {onMock && <button type="button" className="btn" onClick={onMock}>{ru ? 'Пробный тест' : 'Mock test'}</button>}
          {mixed(ru ? 'Разные темы: 10 вопросов' : 'Aralash mavzular: 10 ta savol')}
        </div>
      </div>
    );
  }
  return (
    <div className="stack stack-sm">
      <ul className="list-plain divided">
        {weak.topics.slice(0, 3).map((t) => {
          const key = weakKey(t); const name = topicLabel(t.topic, t.label, lang);
          return (
            <li key={key} className="weak-row">
              <div className="weak-row__text">
                <p className="t-strong">{name}</p>
                <p className="t-small t-muted">
                  {subjectLabel(t.subject, lang)}, {t.correct}/{t.total} {ru ? 'верно' : 'to‘g‘ri'}{t.accuracy !== null && <> ({Math.round(t.accuracy * 100)}%)</>}
                </p>
                <p className="t-xs weak-row__level" data-level={t.category}>
                  {CATEGORY[t.category]?.[ru ? 1 : 0]}{t.reliability === 'provisional' && <span className="t-muted">, {ru ? 'предварительно' : 'dastlabki baho'}</span>}
                </p>
              </div>
              {t.available === 0 ? <span className="t-xs t-muted">{ru ? 'Вопросов для практики пока нет' : 'Mashq savollari hozircha yo‘q'}</span> : <button type="button" className="btn" disabled={busyKey !== null} onClick={() => onPractise(t)} aria-label={ru ? `Решать вопросы по теме: ${name}` : `Mashq qilish: ${name}`}>
                {spin(key)}{ru ? 'Решать' : 'Mashq'}
              </button>}
            </li>
          );
        })}
      </ul>
      {!compact && windowDays > 0 && (
        <p className="t-xs t-muted">{ru ? `По первым ответам на вопросы за последние ${windowDays} дней.` : `Oxirgi ${windowDays} kunda savollarga bergan birinchi javoblaringiz bo‘yicha.`}</p>
      )}
    </div>
  );
}
