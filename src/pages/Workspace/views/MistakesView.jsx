// /mistakes: every question answered wrong at least once, on its way to being learnt. A question
// comes back 1, 3, 7 and 21 days after the last success; four successes in a row and it is done.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw } from 'lucide-react';
import { EmptyState, ErrorState, PageHead } from '../../../components/ui/States';
import StartProblem, { learningErrorText, resetText } from '../../../components/learning/StartProblem';
import { QuestionBody } from '../../../components/learning/practice/AnswerReview';
import { historyText, plural, questionsText, stageText, whenText } from '../../../components/learning/practice/text';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { formatDay } from '../../../lib/format';
import { MAX_PRACTICE_COUNT, REVIEW_STAGE_DAYS, subjectLabel, topicLabel } from '../../../../shared/learning.js';
import '../../../components/learning/practice/practice.css';

const PAGE = 20;
const SET_SIZE = 20; // questions in one revision set, as the server cuts it
const TABS = [['due', 'Bugun', 'Сегодня'], ['upcoming', 'Kutilmoqda', 'Впереди'], ['mastered', 'O‘zlashtirilgan', 'Усвоено'], ['all', 'Hammasi', 'Все']];

function Item({ item, lang, picked, onPick, onRetry, busy }) {
  const ru = lang === 'ru';
  const [open, setOpen] = useState(false);
  const place = [subjectLabel(item.subject, lang), item.topic && topicLabel(item.topic, item.topicLabel, lang), item.testTitle].filter(Boolean).join(', ');
  return (
    <li className="item">
      <div className="item__top">
        {item.available ? (
          <label className="item__pick">
            <input type="checkbox" checked={picked} onChange={() => onPick(item.questionId)} aria-label={ru ? 'Выбрать вопрос' : 'Savolni tanlash'} />
            <span className="t-xs t-muted">{place}</span>
          </label>
        ) : <span className="t-xs t-muted">{place}</span>}
        {item.wrongCount > 1 && <span className="tag">{ru ? `${item.wrongCount} ${plural(item.wrongCount, 'ошибка', 'ошибки', 'ошибок')}` : `${item.wrongCount} marta xato`}</span>}
      </div>
      {item.text && <QuestionBody question={item} lang={lang} />}
      {!item.available && (
        <p className="notice">{item.locked
          ? (ru ? 'Этот вопрос входит в экзамен, который ещё не закончился. Он откроется после его окончания.' : 'Bu savol hali tugamagan imtihonda bor. Imtihon tugagach ochiladi.')
          : (ru ? 'Вопрос сейчас исправляют или он убран из базы, решить его нельзя.' : 'Bu savol hozir tahrirda yoki bazadan olingan, uni ishlab bo‘lmaydi.')}</p>
      )}
      <div className="item__foot">
        <p className="t-small"><span className={item.state === 'due' ? 't-strong' : ''}>{stageText(item, lang)}</span></p>
        <div className="cluster">
          {item.history?.length > 0 && <button type="button" className="link t-small item__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? (ru ? 'Скрыть' : 'Yashirish') : (ru ? 'История ответов' : 'Javoblar tarixi')}</button>}
          {item.available && <button type="button" className="btn btn--sm" disabled={busy} onClick={() => onRetry([item.questionId])}>{ru ? 'Решить' : 'Ishlash'}</button>}
        </div>
      </div>
      {open && (
        <ul className="item__history">
          {item.history.map((h, i) => <li key={i}>{formatDay(h.day, lang)}: {historyText(h, lang)}</li>)}
        </ul>
      )}
    </li>
  );
}

export default function MistakesView({ lang, onNavigate }) {
  const ru = lang === 'ru';
  const [filter, setFilter] = useState({ status: 'due', subject: '', topic: '' });
  const [picked, setPicked] = useState(() => new Set());
  const [more, setMore] = useState({ loading: false, error: null, done: false });
  const { data, error, loading, reload, setData } = useLearningData(() => learningApi.reviews({ ...filter, limit: PAGE }), [filter]);
  const { start, busy, problem } = useStartSet();
  const change = (patch) => { setFilter((f) => ({ ...f, ...patch })); setPicked(new Set()); setMore({ loading: false, error: null, done: false }); };
  const current = useRef(filter);
  useEffect(() => { current.current = filter; }, [filter]);

  async function loadMore() {
    const asked = filter;
    setMore({ loading: true, error: null, done: false });
    try {
      const next = await learningApi.reviews({ ...asked, limit: PAGE, offset: data.items.length });
      if (current.current !== asked) return; // the filter was changed meanwhile
      setData((d) => ({ ...next, items: [...d.items, ...next.items.filter((n) => !d.items.some((x) => x.questionId === n.questionId))] }));
      setMore({ loading: false, error: null, done: next.items.length < PAGE });
    } catch (err) { if (current.current === asked) setMore({ loading: false, error: err, done: false }); }
  }
  const pick = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const days = `${REVIEW_STAGE_DAYS.slice(0, -1).join(', ')} ${ru ? 'и' : 'va'} ${REVIEW_STAGE_DAYS.at(-1)}`;
  const head = (action) => (
    <PageHead title={ru ? 'Работа над ошибками' : 'Xatolar ustida ishlash'} actions={action}
      lead={ru ? `После ошибки вопрос возвращается с перерывами в ${days} день. Четыре верных повторения подряд, и он усвоен.` : `Xatodan keyin savol ${days} kun oralab qaytadi. Ketma-ket to‘rt marta to‘g‘ri takrorlasangiz, u o‘zlashtirilgan bo‘ladi.`} />
  );
  if (!data) {
    return (
      <div className="page">
        {head()}
        {error
          ? <ErrorState title={ru ? 'Не удалось загрузить ошибки' : 'Xatolarni yuklab bo‘lmadi'} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
          : <div className="stack" role="status"><span className="visually-hidden">{ru ? 'Загрузка…' : 'Yuklanmoqda…'}</span><div className="skeleton practice-wait" /><div className="skeleton practice-wait" /></div>}
      </div>
    );
  }

  const { counts, usage, topics } = data;
  if (counts.total === 0) {
    return (
      <div className="page fade-in">
        {head()}
        <EmptyState title={ru ? 'Ошибок пока нет' : 'Hozircha xato yo‘q'}
          body={ru ? 'Вопросы, где вы ошибётесь в тесте или практике, появятся здесь и вернутся по графику.' : 'Test yoki mashqda xato qilgan savollaringiz shu yerda chiqadi va jadval bo‘yicha qaytadi.'}
          action={<button type="button" className="btn btn--primary" onClick={() => onNavigate('practice')}>{ru ? 'Начать практику' : 'Mashqni boshlash'}</button>} />
      </div>
    );
  }

  const subjects = [...new Set(topics.map((t) => t.subject))].filter(Boolean);
  const inSubject = topics.filter((t) => t.topic && t.subject === filter.subject);
  const matching = topics.filter((t) => (!filter.subject || t.subject === filter.subject) && (!filter.topic || t.topic === filter.topic));
  const due = matching.reduce((n, t) => n + t.due, 0);
  const left = usage.review.remaining; // null: no limit
  const set = Math.min(due, left ?? due, SET_SIZE);
  const mayHaveMore = !more.done && data.items.length > 0 && data.items.length % PAGE === 0;
  const startReview = (
    <button type="button" className="btn btn--primary btn--lg" disabled={!!busy} onClick={() => start('review', { subject: filter.subject || undefined, topic: filter.topic || undefined })}>
      <RotateCcw size={16} aria-hidden="true" /> {ru ? `Начать повторение (${set})` : `Takrorlashni boshlash (${set})`}
    </button>
  );
  const count = { due: counts.due, upcoming: counts.upcoming, mastered: counts.mastered, all: counts.total };
  const onTabKey = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const i = (TABS.findIndex(([id]) => id === filter.status) + step + TABS.length) % TABS.length;
    e.preventDefault(); change({ status: TABS[i][0] });
    document.getElementById(`mistakes-${TABS[i][0]}`)?.focus();
  };
  const emptyText = {
    due: counts.nextDueOn ? (ru ? `Следующее повторение ${whenText(counts.nextDueOn, lang)}.` : `Keyingi takrorlash ${whenText(counts.nextDueOn, lang)}.`) : '',
    upcoming: ru ? 'Нет вопросов, запланированных на следующие дни.' : 'Keyingi kunlarga rejalangan savol yo‘q.',
    mastered: ru ? 'Вопрос попадёт сюда после четырёх верных повторений подряд.' : 'Savol ketma-ket to‘rt marta to‘g‘ri takrorlangach shu yerga o‘tadi.',
    all: '',
  }[filter.status];

  return (
    <div className="page fade-in">
      {head(set > 0 ? startReview : null)}
      <StartProblem problem={problem} lang={lang} />
      {!usage.premium && (
        <p className={left === 0 && due > 0 ? 'notice notice--warning' : 't-small t-muted'}>
          <span>
            {left === 0
              ? (ru ? 'Бесплатные повторения на сегодня закончились. ' : 'Bugungi bepul takrorlashlar tugadi. ') + resetText(lang)
              : (ru ? `Сегодня бесплатно ещё ${questionsText(left, lang)} из ${usage.review.limit}.` : `Bugun ${usage.review.limit} tadan yana ${left} ta savolni bepul takrorlaysiz.`)}{' '}
            <Link className="link" to="/pricing" state={{ from: '/mistakes' }}>{ru ? 'С Pro без лимита' : 'Pro bilan limitsiz'}</Link>
          </span>
        </p>
      )}

      <div className="tabs section-tight" role="tablist" aria-label={ru ? 'Какие ошибки показать' : 'Qaysi xatolar'} onKeyDown={onTabKey}>
        {TABS.map(([id, uz, r]) => (
          <button key={id} id={`mistakes-${id}`} type="button" role="tab" className="tab" aria-selected={filter.status === id} aria-controls="mistakes-panel" tabIndex={filter.status === id ? 0 : -1} onClick={() => change({ status: id })}>
            {ru ? r : uz} <span className="fig">{count[id]}</span>
          </button>
        ))}
      </div>
      {topics.length > 1 && (
        <div className="filters">
          {subjects.length > 1 && (
            <div className="field">
              <label className="label" htmlFor="mistakes-subject">{ru ? 'Предмет' : 'Fan'}</label>
              <select id="mistakes-subject" className="select" value={filter.subject} onChange={(e) => change({ subject: e.target.value, topic: '' })}>
                <option value="">{ru ? 'Все предметы' : 'Barcha fanlar'}</option>
                {subjects.map((s) => <option key={s} value={s}>{subjectLabel(s, lang)}</option>)}
              </select>
            </div>
          )}
          {filter.subject && inSubject.length > 0 && (
            <div className="field">
              <label className="label" htmlFor="mistakes-topic">{ru ? 'Тема' : 'Mavzu'}</label>
              <select id="mistakes-topic" className="select" value={filter.topic} onChange={(e) => change({ topic: e.target.value })}>
                <option value="">{ru ? 'Все темы' : 'Barcha mavzular'}</option>
                {inSubject.map((t) => <option key={t.topic} value={t.topic}>{topicLabel(t.topic, t.label, lang)} ({t.count})</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      {counts.repeated > 0 && <p className="t-small t-muted">{ru ? `Ошибались больше одного раза: ${questionsText(counts.repeated, lang)}.` : `Bir martadan ko‘p xato qilingan: ${questionsText(counts.repeated, lang)}.`}</p>}

      <div id="mistakes-panel" role="tabpanel" aria-labelledby={`mistakes-${filter.status}`} aria-busy={loading}>
        {error ? <ErrorState title={ru ? 'Не удалось загрузить ошибки' : 'Xatolarni yuklab bo‘lmadi'} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
          : loading && !more.loading ? <div className="skeleton practice-wait section-tight" />
            : data.items.length === 0 ? <EmptyState title={filter.status === 'due' ? (ru ? 'На сегодня повторений нет' : 'Bugun takrorlash uchun savol yo‘q') : (ru ? 'Здесь пока пусто' : 'Bu yerda hozircha savol yo‘q')} body={emptyText} />
              : (
                <>
                  <ul className="list-plain divided">
                    {data.items.map((m) => <Item key={m.questionId} item={m} lang={lang} busy={!!busy} picked={picked.has(m.questionId)} onPick={pick} onRetry={(ids) => start('retry', { questionIds: ids })} />)}
                  </ul>
                  {more.error && <p className="notice notice--error" role="alert">{learningErrorText(more.error, lang)}</p>}
                  {mayHaveMore && <button type="button" className="btn section-tight" disabled={more.loading} onClick={loadMore}>{more.loading ? (ru ? 'Загрузка…' : 'Yuklanmoqda…') : (ru ? 'Показать ещё' : 'Yana ko‘rsatish')}</button>}
                </>
              )}
      </div>

      {picked.size > 0 && (
        <div className="pick-bar" role="region" aria-label={ru ? 'Выбранные вопросы' : 'Tanlangan savollar'}>
          <p className="t-small t-strong">{ru ? `Выбрано: ${picked.size}` : `${picked.size} ta tanlandi`}</p>
          <div className="cluster">
            <button type="button" className="btn btn--ghost" onClick={() => setPicked(new Set())}>{ru ? 'Снять выбор' : 'Bekor qilish'}</button>
            <button type="button" className="btn btn--primary" disabled={!!busy} onClick={() => start('retry', { questionIds: [...picked].slice(0, MAX_PRACTICE_COUNT) })}>{ru ? 'Решить выбранные' : 'Tanlanganni ishlash'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
