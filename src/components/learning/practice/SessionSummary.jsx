// The end of a practice set: figures, what to do next, and every question again with its answer.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle, ChevronDown, Minus, RotateCcw, XCircle } from 'lucide-react';
import { useStartSet } from '../../../lib/useLearning';
import { formatDay } from '../../../lib/format';
import ExplainPanel from '../ExplainPanel';
import StartProblem from '../StartProblem';
import { AnswerMarks, Explanation, QuestionBody } from './AnswerReview';
import NextStep from './NextStep';
import { configText, durationText, kindLabel, plural } from './text';

function Row({ q, n, lang, sessionId }) {
  const ru = lang === 'ru';
  const [open, setOpen] = useState(false);
  const state = !q.answered ? 'none' : q.result.isCorrect ? 'correct' : 'wrong';
  const Icon = { none: Minus, correct: CheckCircle, wrong: XCircle }[state];
  const word = { none: ru ? 'без ответа' : 'javobsiz', correct: ru ? 'верно' : 'to‘g‘ri', wrong: ru ? 'неверно' : 'noto‘g‘ri' }[state];
  return (
    <li className="result-row" data-result={state}>
      <button type="button" className="result-row__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={18} aria-hidden="true" />
        <span className="t-strong">{ru ? `Вопрос ${n}` : `${n}-savol`}<span className="t-muted">, {word}</span></span>
        <ChevronDown size={18} aria-hidden="true" className="result-row__chevron" />
      </button>
      {!open && <div className="result-row__text"><QuestionBody question={{ text: q.text }} lang={lang} /></div>}
      {open && (
        <div className="stack result-row__body">
          <QuestionBody question={q} lang={lang} className="t-strong" />
          {q.answered && <AnswerMarks question={q} lang={lang} />}
          {q.answered && <Explanation question={q} lang={lang} Heading="h3" />}
          {q.answered && !q.result.locked && <ExplainPanel lang={lang} question={q} sessionId={sessionId} />}
        </div>
      )}
    </li>
  );
}

function Group({ title, rows, lang, sessionId, closed = false }) {
  const [open, setOpen] = useState(!closed);
  if (rows.length === 0) return null;
  return (
    <section className="section-tight stack">
      <div className="cluster cluster-between">
        <h2 className="t-title">{title}</h2>
        {closed && <button type="button" className="btn btn--sm btn--ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? (lang === 'ru' ? 'Скрыть' : 'Yashirish') : (lang === 'ru' ? 'Показать' : 'Ko‘rsatish')}</button>}
      </div>
      {open && <ol className="list-plain divided">{rows.map(({ q, n }) => <Row key={q.id} q={q} n={n} lang={lang} sessionId={sessionId} />)}</ol>}
    </section>
  );
}

export default function SessionSummary({ session, lang, note }) {
  const ru = lang === 'ru';
  const { summary: s } = session;
  const { start, busy, problem } = useStartSet();
  const heading = useRef(null);
  useEffect(() => { window.scrollTo(0, 0); heading.current?.focus({ preventScroll: true }); }, []);
  const rows = session.questions.map((q, i) => ({ q, n: i + 1 }));
  const wrong = rows.filter(({ q }) => q.answered && !q.result.isCorrect);
  const right = rows.filter(({ q }) => q.answered && q.result.isCorrect);
  const left = rows.filter(({ q }) => !q.answered);
  const about = [kindLabel(session.kind, lang), configText(session.config, lang), session.completedAt && formatDay(session.completedAt, lang)].filter(Boolean).join(', ');

  return (
    <div className="player player--summary">
      <main className="player__main stack stack-lg">
        <header className="stack stack-sm">
          <h1 ref={heading} tabIndex={-1} className="t-page">{s.answered ? (ru ? 'Практика завершена' : 'Mashq yakunlandi') : (ru ? 'В этой практике нет ответов' : 'Bu mashqda javob berilmagan')}</h1>
          <p className="t-muted">{about}</p>
          {note && <p className="notice">{note}</p>}
        </header>

        {s.answered > 0 && (
          <section className="panel stack" aria-label={ru ? 'Результат' : 'Natija'}>
            <dl className="stats">
              <div className="stat"><dt className="stat__label">{ru ? 'Верно' : 'To‘g‘ri'}</dt><dd className="stat__value">{s.correct}</dd></div>
              <div className="stat"><dt className="stat__label">{ru ? 'Неверно' : 'Noto‘g‘ri'}</dt><dd className="stat__value">{s.incorrect}</dd></div>
              <div className="stat"><dt className="stat__label">{ru ? 'Точность' : 'Aniqlik'}</dt><dd className="stat__value">{Math.round(s.accuracy * 100)}%</dd></div>
              <div className="stat"><dt className="stat__label">{ru ? 'Время' : 'Sarflangan vaqt'}</dt><dd className="stat__value stat__value--text">{durationText(s.seconds, lang)}</dd></div>
            </dl>
            {s.recovered > 0 && (
              <p className="notice notice--success"><CheckCircle size={18} aria-hidden="true" />
                {ru ? `${s.recovered} ${plural(s.recovered, 'вопрос', 'вопроса', 'вопросов')}, где раньше была ошибка, теперь ${s.recovered === 1 ? 'решён' : 'решены'} верно.` : `Avval xato qilingan ${s.recovered} ta savolga endi to‘g‘ri javob berdingiz.`}
              </p>
            )}
            {left.length > 0 && <p className="t-small t-muted">{ru ? `Без ответа: ${left.length} из ${s.total}. Точность считается по отвеченным.` : `Javobsiz: ${s.total} tadan ${left.length} tasi. Aniqlik javob berilganlar bo‘yicha.`}</p>}
          </section>
        )}

        <div className="cluster">
          {wrong.length > 0 && (
            <button type="button" className="btn btn--lg" disabled={!!busy} onClick={() => start('retry', { sessionId: session.id })}>
              <RotateCcw size={16} aria-hidden="true" /> {ru ? `Решить ошибки ещё раз (${wrong.length})` : `Xatolarni qayta ishlash (${wrong.length})`}
            </button>
          )}
          <Link className="btn btn--ghost btn--lg" to="/practice">{ru ? 'К практике' : 'Mashqlarga qaytish'}</Link>
        </div>
        <StartProblem problem={problem} lang={lang} />
        <NextStep lang={lang} />

        <Group title={ru ? `Ошибки (${wrong.length})` : `Xatolar (${wrong.length})`} rows={wrong} lang={lang} sessionId={session.id} />
        <Group title={ru ? `Верные ответы (${right.length})` : `To‘g‘ri javoblar (${right.length})`} rows={right} lang={lang} sessionId={session.id} closed={wrong.length > 0} />
        <Group title={ru ? `Без ответа (${left.length})` : `Javobsiz savollar (${left.length})`} rows={left} lang={lang} sessionId={session.id} closed />
      </main>
    </div>
  );
}
