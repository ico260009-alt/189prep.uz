// "Bugungi 10": today's set on the dashboard and the practice page. daily is the part of the
// same name of GET /summary; onStart creates today's set or opens the one that exists.
// quiet: the screen has another main action.
import { Link } from 'react-router-dom';
import { estimateMinutes } from './text';
import './practice.css';

export default function DailyCard({ daily, lang, onStart, busy = false, quiet = false }) {
  const ru = lang === 'ru';
  if (!daily) return null;
  const { status, answered = 0, total = 10, correct, sessionId } = daily;
  const done = status === 'completed';
  const started = status === 'in_progress' && answered > 0;
  const minutes = estimateMinutes(total - answered);
  const text = done
    ? (ru ? `Верно ${correct ?? 0} из ${total}. Новая десятка появится завтра.` : `${total} tadan ${correct ?? 0} tasi to‘g‘ri. Yangi o‘ntalik ertaga chiqadi.`)
    : daily.available === false
      ? (ru ? 'По предметам вашей цели пока нет вопросов. Измените цель или выберите тему сами.' : 'Maqsadingizdagi fanlar bo‘yicha hozircha savol yo‘q. Maqsadni o‘zgartiring yoki mavzuni o‘zingiz tanlang.')
      : started
        ? (ru ? `Осталось ${total - answered}, примерно ${minutes} мин.` : `${total - answered} ta qoldi, taxminan ${minutes} daqiqa.`)
        : (ru ? `Повторение ошибок, слабые темы и новые вопросы. Примерно ${minutes} мин.` : `Xatolarni takrorlash, zaif mavzular va yangi savollar. Taxminan ${minutes} daqiqa.`);
  return (
    <section className="panel daily-card" aria-labelledby="daily-card-title">
      <div className="daily-card__head">
        <h2 id="daily-card-title" className="t-title">{ru ? 'Десятка дня' : 'Bugungi 10'}</h2>
        <span className="fig t-strong">
          <span className="visually-hidden">{ru ? 'Решено: ' : 'Bajarildi: '}</span>{answered}/{total}
        </span>
      </div>
      {total > 0 && total <= 20
        ? <span className="daily-card__slots" aria-hidden="true">{Array.from({ length: total }, (_, i) => <span key={i} className={i < answered ? 'is-done' : undefined} />)}</span>
        : <span className="meter" aria-hidden="true"><span style={{ '--v': total ? answered / total : 0 }} /></span>}
      <div className="daily-card__foot">
        <p className="t-small t-muted">{text}</p>
        {done
          ? <Link className="btn" to={`/practice/session/${sessionId}`}>{ru ? 'Посмотреть результат' : 'Natijani ko‘rish'}</Link>
          : daily.available === false
            ? <Link className="btn" to="/onboarding">{ru ? 'Изменить цель' : 'Maqsadni o‘zgartirish'}</Link>
            : (
              <button type="button" className={`btn ${quiet ? '' : 'btn--primary btn--lg'}`} onClick={onStart} disabled={busy}>
                {busy ? (ru ? 'Открываем…' : 'Ochilmoqda…') : started ? (ru ? 'Продолжить' : 'Davom ettirish') : (ru ? 'Начать' : 'Boshlash')}
              </button>
            )}
      </div>
    </section>
  );
}
