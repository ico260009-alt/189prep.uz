// Today's free allowance ended inside a set. What is done stays done; this says when the rest
// opens, what Pro changes, and what is still free today.
import { useNavigate, useLocation } from 'react-router-dom';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import StartProblem, { resetText } from '../StartProblem';
import { questionsText } from './text';

export default function LimitNotice({ metric, answered, left, resumable, lang, headingRef }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data } = useLearningData(() => learningApi.summary());
  const { start, busy, problem } = useStartSet();
  const daily = data && data.daily.status !== 'completed' && data.daily.available !== false && !pathname.endsWith(data.daily.sessionId || '-');
  const reviews = metric !== 'review' && data ? Math.min(data.reviews.due, data.usage.review.remaining ?? data.reviews.due) : 0;
  return (
    <section className="exam__q" aria-labelledby="limit-title">
      <div className="stack">
        <h1 id="limit-title" ref={headingRef} tabIndex={-1} className="t-section">
          {metric === 'review'
            ? (ru ? 'Бесплатные повторения на сегодня закончились' : 'Bugungi bepul takrorlashlar tugadi')
            : (ru ? 'Бесплатные вопросы на сегодня закончились' : 'Bugungi bepul savollar tugadi')}
        </h1>
        <p>
          {answered > 0 && (ru ? `Ваши ответы сохранены: ${questionsText(answered, lang)}. ` : `Javoblaringiz saqlandi: ${questionsText(answered, lang)}. `)}
          {resetText(lang)}
          {resumable && (ru ? ` Тогда же можно продолжить этот набор: осталось ${questionsText(left, lang)}.` : ` Shu mashqni ham o‘shanda davom ettirasiz: ${questionsText(left, lang)} qoldi.`)}
        </p>
      </div>
      <div className="well stack stack-sm">
        <p className="t-strong">{metric === 'review' ? (ru ? 'С Pro повторения без дневного лимита' : 'Pro bilan takrorlash kunlik limitsiz') : (ru ? 'С Pro практика без дневного лимита' : 'Pro bilan mashq kunlik limitsiz')}</p>
        <p className="t-small t-muted">{ru ? 'Можно продолжить этот набор прямо сейчас, без ожидания.' : 'Shu mashqni kutmasdan, hoziroq davom ettirasiz.'}</p>
        <button type="button" className="btn btn--self" onClick={() => navigate('/pricing', { state: { from: pathname } })}>{ru ? 'Посмотреть Pro' : 'Pro bilan tanishish'}</button>
      </div>
      {(daily || reviews > 0) && (
        <div className="stack stack-sm">
          <h2 className="t-small t-muted">{ru ? 'Сегодня ещё бесплатно' : 'Bugun yana bepul'}</h2>
          <div className="cluster">
            {daily && <button type="button" className="btn" disabled={!!busy} onClick={() => start('daily')}>{ru ? 'Десятка дня' : 'Bugungi 10'}</button>}
            {reviews > 0 && <button type="button" className="btn" disabled={!!busy} onClick={() => start('review')}>{ru ? `Повторить ошибки (${reviews})` : `Xatolarni takrorlash (${reviews})`}</button>}
          </div>
          <StartProblem problem={problem} lang={lang} />
        </div>
      )}
    </section>
  );
}
