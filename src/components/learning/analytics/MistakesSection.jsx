// Mistakes and how far their revision has come. Not limited to the chosen period.
import { Link } from 'react-router-dom';
import { subjectLabel } from '../../../../shared/learning.js';
import { questionsText } from '../practice/text.js';
import { nameOf } from './format';

export default function MistakesSection({ mistakes: m, lang }) {
  const ru = lang === 'ru';
  if (m.total === 0) {
    return (
      <section className="panel stack stack-sm" aria-labelledby="an-mistakes">
        <h2 id="an-mistakes" className="t-title t-strong">{ru ? 'Ошибки' : 'Xatolar'}</h2>
        <p className="t-muted">{ru ? 'Ошибок пока нет. Вопросы с неверным ответом появятся здесь вместе с графиком повторения.' : 'Hozircha xato yo‘q. Xato javob berilgan savollar takrorlash jadvali bilan shu yerda chiqadi.'}</p>
      </section>
    );
  }
  const stats = [[ru ? 'Всего вопросов с ошибкой' : 'Xato qilingan savollar', m.total], [ru ? 'Ошибались больше одного раза' : 'Bir martadan ko‘p xato', m.repeated], [ru ? 'Исправлены при повторении' : 'Takrorlashda tuzatilgan', m.corrected], [ru ? 'Усвоены полностью' : 'To‘liq o‘zlashtirilgan', m.mastered]];
  return (
    <section className="panel stack" aria-labelledby="an-mistakes">
      <h2 id="an-mistakes" className="t-title t-strong">{ru ? 'Ошибки' : 'Xatolar'} <span className="t-small t-muted">{ru ? 'за всё время' : 'butun davr'}</span></h2>
      <dl className="an-stats">{stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="fig">{value}</dd></div>)}</dl>
      <div className="stack stack-sm">
        <div className="meter" aria-hidden="true"><span style={{ '--v': m.corrected / m.total }} /></div>
        <p className="t-small t-muted">{ru ? `Исправлено ${Math.round((m.corrected / m.total) * 100)}% вопросов. Вопрос усвоен после четырёх верных повторений по графику.` : `Savollarning ${Math.round((m.corrected / m.total) * 100)}% i tuzatilgan. Jadval bo‘yicha to‘rt marta to‘g‘ri javob berilgan savol o‘zlashtirilgan hisoblanadi.`}</p>
      </div>
      {m.topics.length > 0 && (
        <div className="stack stack-sm">
          <h3 className="t-small t-strong">{ru ? 'Темы, где ошибок больше всего' : 'Eng ko‘p xato qilingan mavzular'}</h3>
          <ul className="list-plain an-bars">
            {m.topics.map((t) => <li key={`${t.subject}|${t.topic}`}><span>{nameOf(t, lang)} <span className="t-xs t-muted">{subjectLabel(t.subject, lang)}</span></span><span className="an-bar" aria-hidden="true"><span style={{ width: `${Math.round((t.mistakes / m.topics[0].mistakes) * 100)}%` }} /></span><span className="fig">{t.mistakes}</span></li>)}
          </ul>
        </div>
      )}
      <p className="t-small">{m.due > 0 ? (ru ? `Сегодня к повторению: ${questionsText(m.due, lang)}. ` : `Bugun takrorlash uchun ${questionsText(m.due, lang)} bor. `) : (ru ? 'На сегодня повторений нет. ' : 'Bugun takrorlash yo‘q. ')}<Link className="link" to="/mistakes">{ru ? 'Открыть ошибки' : 'Xatolarni ochish'}</Link></p>
    </section>
  );
}
