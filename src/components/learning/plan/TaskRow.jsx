// One task of the plan: what, how long, and what can be done with it now.
//   onStart(task)            today's tasks (and the preview of a free account)
//   onStatus(task, status)   skip, bring back, or tick off (reading one's results only)
//   compact: in the calendar, without the line that explains what a daily set or a review is
//   busy: a request is running; starting: it is this task that opens
import { Link } from 'react-router-dom';
import { Check, Loader2 } from 'lucide-react';
import { taskNote, taskSize, taskTitle } from './planText';

export default function TaskRow({ task, lang, primary = false, compact = false, busy = false, starting = false, onStart, onStatus }) {
  const ru = lang === 'ru';
  const title = taskTitle(task, lang);
  const pending = task.status === 'pending';
  const done = task.status === 'completed';
  const state = { completed: ru ? 'Сделано' : 'Bajarildi', missed: ru ? 'Не сделано' : 'Bajarilmadi', skipped: ru ? 'Пропущено' : 'O‘tkazib yuborildi' }[task.status];
  const results = task.sessionId && (task.kind === 'mock' ? `/results/${task.sessionId}` : `/practice/session/${task.sessionId}`);
  const label = task.open ? (ru ? 'Продолжить' : 'Davom ettirish') : task.kind === 'analysis' ? (ru ? 'Открыть результат' : 'Natijani ochish') : (ru ? 'Начать' : 'Boshlash');
  return (
    <li className="plan-task" data-status={task.status}>
      <span className="plan-task__mark" aria-hidden="true">{done && <Check size={14} strokeWidth={3} />}</span>
      <div className="plan-task__text">
        <p className="t-strong">{title}{state && <span className="visually-hidden"> ({state})</span>}</p>
        {!(compact && ['daily', 'review'].includes(task.kind)) && <p className="t-small t-muted">{taskNote(task, lang)}</p>}
        <p className="t-small t-muted plan-task__size">
          {task.open && pending ? (ru ? `решено ${task.open.answered} из ${task.open.total}` : `${task.open.total} tadan ${task.open.answered} tasi yechildi`) : taskSize(task, lang)}
          {!done && state ? <span aria-hidden="true">{` · ${state}`}</span> : null}
        </p>
        {task.payload?.long && pending && (
          <p className="t-small plan-task__long">{ru ? 'Длинный день: тест займёт столько же времени, сколько настоящий экзамен.' : 'Uzunroq kun: test haqiqiy imtihondagidek vaqt oladi.'}</p>
        )}
      </div>
      <div className="plan-task__actions">
        {pending && onStart && (
          <button type="button" className={`btn ${primary ? 'btn--primary' : ''}`} disabled={busy} onClick={() => onStart(task)} aria-label={`${label}: ${title}`}>
            {starting && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{label}
          </button>
        )}
        {pending && task.kind === 'analysis' && onStatus && onStart && (
          <button type="button" className="btn" disabled={busy} onClick={() => onStatus(task, 'completed')}>{ru ? 'Разбор сделан' : 'Tahlil qilindi'}</button>
        )}
        {pending && task.kind !== 'analysis' && onStatus && (
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => onStatus(task, 'skipped')} aria-label={`${ru ? 'Пропустить' : 'O‘tkazib yuborish'}: ${title}`}>{ru ? 'Пропустить' : 'O‘tkazib yuborish'}</button>
        )}
        {task.status === 'skipped' && onStatus && (
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => onStatus(task, 'pending')} aria-label={`${ru ? 'Вернуть' : 'Qaytarish'}: ${title}`}>{ru ? 'Вернуть' : 'Qaytarish'}</button>
        )}
        {done && results && <Link className="link t-small plan-task__result" to={results} aria-label={`${ru ? 'Результат' : 'Natija'}: ${title}`}>{ru ? 'Результат' : 'Natija'}</Link>}
      </div>
    </li>
  );
}
