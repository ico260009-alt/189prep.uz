// Results by subject, and by topic with subtopics.
import { useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { subjectLabel } from '../../../../shared/learning.js';
import { questionsText } from '../practice/text.js';
import { practiceBody, weakKey } from '../goals/weakPractice.js';
import Change from './Change';
import { CATEGORY, answersText, nameOf, pct, rightOf } from './format';

export function SubjectsSection({ data, lang, days }) {
  const ru = lang === 'ru';
  const cell = (t) => (t.total === 0 ? <span className="t-muted">—</span> : <>{pct(t.accuracy)} <span className="t-xs t-muted">{t.correct}/{t.total}</span></>);
  if (data.subjects.length === 0) return null;
  // A column that would be empty for every subject is left out.
  const practised = data.subjects.some((s) => s.practice.total > 0); const compared = days > 0 && data.subjects.some((s) => s.change);
  return (
    <section className="panel stack" aria-labelledby="an-subjects">
      <h2 id="an-subjects" className="t-title t-strong">{ru ? 'Предметы' : 'Fanlar'}</h2>
      {data.strongest && (
        <p>{ru ? <>Сильнее всего: <strong>{subjectLabel(data.strongest, lang)}</strong>. Слабее всего: <strong>{subjectLabel(data.weakest, lang)}</strong>.</> : <>Eng kuchli fan: <strong>{subjectLabel(data.strongest, lang)}</strong>. Eng zaif fan: <strong>{subjectLabel(data.weakest, lang)}</strong>.</>}</p>
      )}
      <table className="table table--stack">
        <thead><tr>
          <th scope="col">{ru ? 'Предмет' : 'Fan'}</th><th scope="col" className="num">{ru ? 'Пробные тесты' : 'Mock testlar'}</th>{practised && <th scope="col" className="num">{ru ? 'Практика' : 'Mashq'}</th>}
          <th scope="col" className="num">{ru ? 'Верно' : 'To‘g‘ri'}</th><th scope="col" className="num">{ru ? 'Неверно' : 'Xato'}</th><th scope="col" className="num">{ru ? 'Без ответа' : 'Javobsiz'}</th>
          {compared && <th scope="col">{ru ? `К прошлым ${days} дням` : `Oldingi ${days} kunga nisbatan`}</th>}
        </tr></thead>
        <tbody>
          {data.subjects.map((s) => (
            <tr key={s.subject}>
              <td className="t-strong an-row-name">{subjectLabel(s.subject, lang)}</td>
              <td className="num" data-label={ru ? 'Пробные тесты' : 'Mock testlar'}><span>{cell(s.exam)}</span></td>{practised && <td className="num" data-label={ru ? 'Практика' : 'Mashq'}><span>{cell(s.practice)}</span></td>}
              <td className="num" data-label={ru ? 'Верно' : 'To‘g‘ri'}>{s.correct}</td><td className="num" data-label={ru ? 'Неверно' : 'Xato'}>{s.incorrect}</td><td className="num" data-label={ru ? 'Без ответа' : 'Javobsiz'}>{s.unanswered}</td>
              {compared && <td data-label={ru ? 'Изменение' : 'O‘zgarish'}><Change change={s.change} lang={lang} withSource /></td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="t-xs t-muted">{ru ? 'Процент не показан, если ответов меньше пяти. «Без ответа» считается только в пробных тестах.' : 'Javoblar beshtadan kam bo‘lsa, foiz ko‘rsatilmaydi. «Javobsiz» faqat mock testlarda hisoblanadi.'}{days > 0 && !compared && (ru ? ` Для сравнения с предыдущими ${days} днями ответов пока мало.` : ` Oldingi ${days} kun bilan solishtirish uchun javoblar hali kam.`)}</p>
    </section>
  );
}

const SHOWN = 6;

export function TopicsSection({ data, lang, days, start, busy, navigate }) {
  const ru = lang === 'ru';
  const [subject, setSubject] = useState('all'); const [all, setAll] = useState(false);
  const subjects = [...new Set(data.topics.map((t) => t.subject))];
  const active = subjects.includes(subject) ? subject : 'all';
  const list = data.topics.filter((t) => active === 'all' || t.subject === active);
  return (
    <section className="panel stack" aria-labelledby="an-topics">
      <div className="panel__head an-head">
        <h2 id="an-topics" className="t-title t-strong">{ru ? 'Темы' : 'Mavzular'}</h2>
        {subjects.length > 1 && (
          <div className="an-filter"><label className="visually-hidden" htmlFor="an-subject">{ru ? 'Предмет' : 'Fan'}</label>
            <select id="an-subject" className="select" value={active} onChange={(e) => { setSubject(e.target.value); setAll(false); }}>
              <option value="all">{ru ? 'Все предметы' : 'Barcha fanlar'}</option>
              {subjects.map((s) => <option key={s} value={s}>{subjectLabel(s, lang)}</option>)}
            </select></div>
        )}
      </div>
      {list.length === 0 ? (
        <p className="t-muted">{data.untagged > 0
          ? (ru ? `У вопросов, на которые вы ответили (${data.untagged}), пока не указаны темы. Результат по предмету виден выше.` : `Siz javob bergan savollarda (${data.untagged} ta) mavzu hali ko‘rsatilmagan. Fan bo‘yicha natija yuqorida.`)
          : (ru ? 'За этот период нет ответов по темам.' : 'Bu davrda mavzular bo‘yicha javob yo‘q.')}</p>
      ) : (
        <>
          <ul className="list-plain divided">
            {(all ? list : list.slice(0, SHOWN)).map((t) => <TopicRow key={`${t.subject}|${t.topic}`} t={t} lang={lang} days={days} start={start} busy={busy} navigate={navigate} />)}
          </ul>
          {list.length > SHOWN && <button type="button" className="btn btn--ghost an-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? (ru ? 'Свернуть' : 'Yig‘ish') : (ru ? `Показать все темы (${list.length})` : `Barcha mavzular (${list.length})`)}</button>}
          {data.untagged > 0 && <p className="t-xs t-muted">{ru ? `Ещё ${answersText(data.untagged, lang)} на вопросы, у которых тема не указана.` : `Yana ${answersText(data.untagged, lang)} mavzusi ko‘rsatilmagan savollarga berilgan.`}</p>}
        </>
      )}
    </section>
  );
}

function TopicRow({ t, lang, days, start, busy, navigate }) {
  const ru = lang === 'ru';
  const name = nameOf(t, lang); const key = weakKey(t);
  const level = t.category ? CATEGORY[t.category][ru ? 1 : 0] : null;
  const act = t.next === 'review' ? () => start('review', { subject: t.subject, topic: t.topic }, key) : t.next === 'keep' ? () => navigate('/mocks') : () => start('practice', practiceBody(t, 'analytics'), key);
  const label = { practise: ru ? 'Тренировать' : 'Mashq qilish', more: ru ? 'Проверить себя' : 'O‘zingizni sinang', review: ru ? 'Повторить' : 'Takrorlash' }[t.next];
  return (
    <li className="an-topic">
      <div className="an-topic__main">
        <div className="an-topic__text">
          <p><span className="t-strong">{name}</span> <span className="t-small t-muted">{subjectLabel(t.subject, lang)}</span></p>
          {t.accuracy !== null ? (
            <>
              <div className="meter an-meter" aria-hidden="true"><span style={{ '--v': t.accuracy }} /></div>
              <p className="t-small"><span className="t-strong">{pct(t.accuracy)}</span> <span className="t-muted">{rightOf(t, lang)}</span></p>
            </>
          ) : <p className="t-small t-muted">{ru ? `${rightOf(t, lang)}. Для оценки нужно ещё: ${answersText(t.needed, lang)}.` : `${rightOf(t, lang)}. Baholash uchun yana ${answersText(t.needed, lang)} kerak.`}</p>}
          {level && <p className="t-xs"><span className="an-level" data-level={t.category}>{level}</span>{t.reliability === 'provisional' && <span className="t-muted">, {ru ? 'предварительно' : 'dastlabki baho'}</span>}</p>}
        </div>
        {label && <button type="button" className="btn" disabled={busy !== null} onClick={act} aria-label={`${label}: ${name}`}>{busy === key && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{label}</button>}
      </div>
      <details className="an-details">
        <summary>{ru ? 'Подробнее' : 'Batafsil'}<ChevronDown size={16} aria-hidden="true" /></summary>
        <dl className="kv">
          {days > 0 && <><dt>{ru ? `К прошлым ${days} дням` : `Oldingi ${days} kunga nisbatan`}</dt><dd><Change change={t.change} lang={lang} withSource /></dd></>}
          <dt>{ru ? 'Ошибок к повторению' : 'Takrorlanadigan xatolar'}</dt><dd>{t.due > 0 ? questionsText(t.due, lang) : (ru ? 'нет' : 'yo‘q')}</dd>
          {t.subtopics.map((s) => <SubtopicLine key={s.label} s={s} lang={lang} />)}
        </dl>
      </details>
    </li>
  );
}
const SubtopicLine = ({ s, lang }) => <><dt>{s.label}</dt><dd>{rightOf(s, lang)}{s.accuracy !== null ? ` (${pct(s.accuracy)})` : ''}</dd></>;
