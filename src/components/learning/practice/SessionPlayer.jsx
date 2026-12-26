// One practice set, question by question: choose, check, read the explanation, go on. The
// server grades and remembers everything; the browser only keeps an answer not sent yet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bookmark, CheckCircle, X, XCircle } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { learningApi } from '../../../lib/learningApi';
import Modal from '../../ui/Modal';
import QuestionInput from '../../exam/questionTypes/QuestionInput';
import { subjectLabel, topicLabel } from '../../../../shared/learning.js';
import ExplainPanel from '../ExplainPanel';
import { learningErrorText } from '../StartProblem';
import { AnswerMarks, Explanation, QuestionBody } from './AnswerReview';
import LimitNotice from './LimitNotice';
import { createTimer, readDrafts, withAnswer, writeDrafts } from './session';
import { answerPayload, configText, kindLabel, nextUnanswered, parseOptions, questionsText, reviewText } from './text';

const DIFFICULTY = { easy: ['oson', 'лёгкий'], medium: ['o‘rtacha', 'средний'], hard: ['qiyin', 'сложный'] };

function useSlow(active, ms = 2500) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return undefined;
    const t = setTimeout(() => setSlow(true), ms);
    return () => { clearTimeout(t); setSlow(false); };
  }, [active, ms]);
  return slow;
}

export default function SessionPlayer({ session, setSession, user, lang, note, onResult, onFinish, onClosed }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  const { questions, usage } = session;
  const total = questions.length;
  const answered = questions.filter((q) => q.answered).length;

  const [index, setIndex] = useState(() => Math.max(questions.findIndex((q) => !q.answered), 0));
  const [sealed, setSealed] = useState(() => new Set()); // questions of an exam that is still running
  const [review, setReview] = useState(null); // what the last answer changed in the revision schedule
  const [stored, setStored] = useState(false); // the server already had another answer
  const [error, setError] = useState(null); // { err, answer: true when sending the answer failed }
  const [limit, setLimit] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [bookmarkError, setBookmarkError] = useState(false);
  const slow = useSlow(submitting);

  const q = questions[index];
  const isSealed = sealed.has(q.id);

  // The allowance is known to be used up: say so before the student works on a question that
  // would be refused. (It renews at resetAt, whatever this page still remembers.)
  const spent = !session.premium && !q.answered && Date.now() < Date.parse(usage?.resetAt)
    && ((session.kind === 'topic' && usage.practice.remaining === 0) || (session.kind === 'review' && usage.review.remaining === 0));
  const limitMetric = limit || (spent ? (session.kind === 'review' ? 'review' : 'practice') : null);

  // ---------- the answer being written, and its time ----------
  const drafts = useRef(null);
  if (drafts.current === null) drafts.current = readDrafts(session.id);
  const [value, setValue] = useState(() => drafts.current[q.id]?.value ?? null);
  const timer = useRef(null);
  if (timer.current === null) timer.current = createTimer();

  const saveDraft = useCallback((id, patch) => {
    drafts.current = { ...drafts.current, [id]: { ...drafts.current[id], ...patch } };
    writeDrafts(session.id, drafts.current);
  }, [session.id]);
  const dropDraft = (id) => {
    const { [id]: _sent, ...rest } = drafts.current;
    drafts.current = rest;
    writeDrafts(session.id, rest);
  };
  const change = (v) => { setValue(v); setError(null); saveDraft(q.id, { value: v }); };

  const counting = !q.answered && !isSealed && !limitMetric;
  useEffect(() => {
    if (!counting) return undefined;
    const t = timer.current;
    t.reset(drafts.current[q.id]?.ms);
    const sync = () => {
      if (document.visibilityState === 'visible') t.start();
      else { t.stop(); if (drafts.current[q.id] || t.ms() > 1000) saveDraft(q.id, { ms: t.ms() }); }
    };
    const leave = () => { t.stop(); saveDraft(q.id, { ms: t.ms() }); };
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', leave);
    return () => { t.stop(); document.removeEventListener('visibilitychange', sync); window.removeEventListener('pagehide', leave); };
  }, [q.id, counting, saveDraft]);

  // ---------- focus ----------
  const questionHeading = useRef(null);
  const feedbackHeading = useRef(null);
  const limitHeading = useRef(null);
  const focusOn = useRef(null); // 'question' | 'feedback' | 'limit', after the next render
  useEffect(() => {
    const target = focusOn.current;
    if (!target) return;
    focusOn.current = null;
    if (target === 'feedback') {
      feedbackHeading.current?.focus({ preventScroll: true });
      feedbackHeading.current?.closest('.feedback')?.scrollIntoView({ block: 'nearest' });
    } else {
      window.scrollTo(0, 0);
      (target === 'limit' ? limitHeading : questionHeading).current?.focus({ preventScroll: true });
    }
  });

  // ---------- actions ----------
  const payload = answerPayload(q, value);
  const busy = useRef(false);

  async function submit() {
    if (!payload || busy.current || q.answered) return;
    busy.current = true; setSubmitting(true); setError(null);
    timer.current.stop();
    try {
      const res = await learningApi.answer(session.id, { questionId: q.id, answer: payload, timeMs: timer.current.ms() });
      // Sent before (another device, or a reply that got lost): the stored answer is the one that counts.
      const fresh = res.repeated ? await learningApi.session(session.id).catch(() => null) : null;
      const was = fresh?.questions.find((x) => x.id === q.id)?.result?.userAnswer;
      setStored(was !== undefined && was !== payload);
      setReview(res.review);
      dropDraft(q.id);
      focusOn.current = 'feedback';
      setSession((s) => (fresh ? { ...fresh, status: res.status } : withAnswer(s, q.id, payload, res)));
    } catch (err) {
      if (document.visibilityState === 'visible') timer.current.start();
      if (err.code === 'session_closed' || err.code === 'not_found') onClosed();
      else if (err.code === 'practice_limit' || err.code === 'review_limit') { focusOn.current = 'limit'; setLimit(err.code === 'review_limit' ? 'review' : 'practice'); }
      else if (err.code === 'answer_locked') setSealed((s) => new Set(s).add(q.id));
      else setError({ err, answer: true });
    } finally { busy.current = false; setSubmitting(false); }
  }

  const following = nextUnanswered(questions, index, sealed);
  const hasOther = following !== -1 && following !== index;
  function keepTime() { if (counting) { timer.current.stop(); saveDraft(q.id, { ms: timer.current.ms() }); } }
  function go(i) {
    keepTime();
    focusOn.current = 'question';
    setIndex(i); setValue(drafts.current[questions[i].id]?.value ?? null);
    setReview(null); setStored(false); setError(null); setBookmarkError(false);
  }
  async function finish() {
    if (finishing) return;
    setFinishing(true); setError(null);
    try { await onFinish(); } catch (err) { setLeaving(false); setError({ err }); setFinishing(false); }
  }
  const leave = () => { keepTime(); navigate('/practice'); };
  // Finishing a set without any answer would only throw it away.
  const forward = () => (hasOther ? go(following) : session.status !== 'in_progress' ? onResult() : answered > 0 ? finish() : leave());

  async function toggleBookmark() {
    const on = !q.bookmarked;
    const set = (bookmarked) => setSession((s) => ({ ...s, questions: s.questions.map((x) => (x.id === q.id ? { ...x, bookmarked } : x)) }));
    set(on); setBookmarkError(false);
    const row = { user_id: user.id, question_id: q.id };
    const { error: failed } = on ? await supabase.from('bookmarks').insert([row]) : await supabase.from('bookmarks').delete().match(row);
    // 23505: it is already saved (another tab).
    if (failed && failed.code !== '23505') { set(!on); setBookmarkError(true); }
  }

  // ---------- keyboard: 1-4 or A-D choose, Enter checks and goes on ----------
  const onKey = useRef(null);
  useEffect(() => {
    onKey.current = (e) => {
      if (leaving || limitMetric || e.repeat || e.altKey || e.metaKey || e.defaultPrevented) return;
      const el = e.target instanceof Element ? e.target : document.body;
      const typing = el.closest('input, textarea, select');
      if (e.key === 'Enter') {
        if (el.closest('textarea') && !e.ctrlKey) return;
        if (el.closest('button, a, summary') && !el.closest('[role="radio"], [role="checkbox"]')) return;
        e.preventDefault();
        if (q.answered || isSealed) forward(); else submit();
        return;
      }
      if (typing || e.ctrlKey || q.answered || submitting || e.key.length !== 1) return;
      const n = q.questionType === 'true_false' ? 2 : parseOptions(q.options).length;
      const i = '123456789'.includes(e.key) ? Number(e.key) - 1 : e.key.toUpperCase().charCodeAt(0) - 65;
      if (i < 0 || i >= n) return;
      if (q.questionType === 'multi_select') {
        const next = Array.isArray(value) ? (value.includes(i) ? value.filter((x) => x !== i) : [...value, i].sort((a, b) => a - b)) : [i];
        change(next.length ? next : null);
      } else change(i);
    };
  });
  useEffect(() => {
    const handler = (e) => onKey.current(e);
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  // ---------- screen ----------
  const place = [q.subject && subjectLabel(q.subject, lang), q.topic && topicLabel(q.topic, q.topicLabel, lang), DIFFICULTY[q.difficulty]?.[ru ? 1 : 0]].filter(Boolean).join(', ');
  const right = q.result?.isCorrect;
  const consequence = q.answered ? reviewText(review, lang) : '';

  return (
    <div className="exam player">
      <header className="player__bar">
        <button type="button" className="btn btn--ghost btn--icon" onClick={() => (answered > 0 && session.status === 'in_progress' ? setLeaving(true) : leave())} aria-label={ru ? 'Выйти из практики' : 'Mashqdan chiqish'}><X size={20} aria-hidden="true" /></button>
        <p className="player__title">
          <span className="t-strong truncate">{kindLabel(session.kind, lang)}</span>
          <span className="t-xs t-muted truncate">{configText(session.config, lang)}</span>
        </p>
        <p className="fig t-strong"><span className="visually-hidden">{ru ? 'Решено ' : 'Bajarildi '}</span>{answered}/{total}</p>
        <span className="meter player__meter" aria-hidden="true"><span style={{ '--v': answered / total }} /></span>
      </header>

      <main className="player__main">
        {note && answered === 0 && !limitMetric && <p className="notice">{note}</p>}
        {limitMetric ? (
          <LimitNotice metric={limitMetric} answered={answered} left={total - answered} resumable={session.kind !== 'daily'} lang={lang} headingRef={limitHeading} />
        ) : (
          <article className="exam__q" aria-labelledby="question-title">
            <div className="exam__q-head">
              <div>
                <h1 id="question-title" ref={questionHeading} tabIndex={-1} className="player__q-title">{ru ? `Вопрос ${index + 1} из ${total}` : `${total} tadan ${index + 1}-savol`}</h1>
                {place && <p className="t-xs t-muted">{place}</p>}
              </div>
              <button type="button" className="btn btn--ghost btn--icon" aria-pressed={q.bookmarked} onClick={toggleBookmark}
                aria-label={ru ? 'Сохранить вопрос' : 'Savolni saqlash'} title={ru ? (q.bookmarked ? 'Сохранён' : 'Сохранить вопрос') : (q.bookmarked ? 'Saqlangan' : 'Savolni saqlash')}>
                <Bookmark size={20} aria-hidden="true" fill={q.bookmarked ? 'currentColor' : 'none'} />
              </button>
            </div>
            {bookmarkError && <p className="help help--error" role="alert">{ru ? 'Не удалось сохранить. Попробуйте ещё раз.' : 'Saqlab bo‘lmadi. Qayta urinib ko‘ring.'}</p>}
            <QuestionBody question={q} lang={lang} id="question-text" className="exam__q-text t-strong" />

            {q.answered ? (
              <div className="feedback stack stack-lg">
                <AnswerMarks question={q} lang={lang} />
                {stored && <p className="notice">{ru ? 'На этот вопрос вы уже ответили раньше. Засчитан первый ответ.' : 'Bu savolga avvalroq javob bergansiz. Birinchi javob hisobga olindi.'}</p>}
                <div className="stack stack-sm">
                  <Explanation question={q} lang={lang} headingRef={feedbackHeading} />
                  {!q.result?.locked && <ExplainPanel lang={lang} question={q} sessionId={session.id} />}
                </div>
              </div>
            ) : isSealed ? (
              <p className="notice notice--warning" role="alert">{ru ? 'Этот вопрос входит в экзамен, который ещё идёт. Решить его можно будет после окончания экзамена.' : 'Bu savol hali tugamagan imtihonda bor. Uni imtihon tugagach ishlash mumkin.'}</p>
            ) : (
              <fieldset className="player__input" disabled={submitting}>
                <legend className="visually-hidden">{ru ? 'Ваш ответ' : 'Javobingiz'}</legend>
                <QuestionInput key={q.id} question={{ id: q.id, question_type: q.questionType, options: q.options }} number={index + 1} value={value} onChange={change} labelledBy="question-text" lang={lang} />
                {q.questionType === 'multipart_ab' && <p className="help">{ru ? 'Заполните обе части: ответ проверяется целиком.' : 'Ikkala qismni ham to‘ldiring: javob butunligicha tekshiriladi.'}</p>}
              </fieldset>
            )}
          </article>
        )}
      </main>

      <footer className="player__foot" data-result={q.answered ? (right ? 'correct' : 'wrong') : undefined}>
        <div className="player__foot-in">
          {error && (
            <div className="notice notice--error" role="alert">
              <p>{error.answer && error.err.code === 'network'
                ? (ru ? 'Нет соединения. Ответ сохранён на этом устройстве, отправьте его ещё раз.' : 'Internet aloqasi yo‘q. Javobingiz shu qurilmada saqlandi, qayta yuboring.')
                : learningErrorText(error.err, lang)}</p>
            </div>
          )}
          {/* Always in the page, so that a screen reader announces the verdict when it appears. */}
          <div role="status" className="player__verdict">
            {q.answered && !limitMetric && (
              <>
                <p className="t-strong">{right ? <CheckCircle size={20} aria-hidden="true" /> : <XCircle size={20} aria-hidden="true" />}{right ? (ru ? 'Верно' : 'To‘g‘ri') : (ru ? 'Неверно' : 'Noto‘g‘ri')}</p>
                {consequence && <p className="t-small">{consequence}</p>}
              </>
            )}
            {slow && <p className="t-small t-muted">{ru ? 'Связь медленная, подождите…' : 'Aloqa sekin, kutib turing…'}</p>}
          </div>
          <div className="player__actions">
            {limitMetric ? (
              <>
                <button type="button" className="btn btn--lg" onClick={leave}>{ru ? 'К практике' : 'Mashqlarga qaytish'}</button>
                {answered > 0 && <button type="button" className="btn btn--primary btn--lg" onClick={finish} disabled={finishing}>{ru ? 'Завершить и посмотреть результат' : 'Yakunlab, natijani ko‘rish'}</button>}
              </>
            ) : q.answered || isSealed ? (
              <button type="button" className="btn btn--primary btn--lg" onClick={forward} disabled={finishing}>
                {hasOther ? (ru ? 'Дальше' : 'Keyingi') : (ru ? 'Посмотреть результат' : 'Natijani ko‘rish')} <ArrowRight size={18} aria-hidden="true" />
              </button>
            ) : (
              <>
                {hasOther && <button type="button" className="btn btn--ghost btn--lg" onClick={() => go(following)} disabled={submitting}>{ru ? 'Позже' : 'Keyinroq'}</button>}
                <button type="button" className="btn btn--primary btn--lg" onClick={submit} disabled={!payload || submitting}>
                  {submitting ? (ru ? 'Проверяем…' : 'Tekshirilmoqda…') : error?.answer ? (ru ? 'Отправить ещё раз' : 'Qayta yuborish') : (ru ? 'Проверить' : 'Tekshirish')}
                </button>
              </>
            )}
          </div>
        </div>
      </footer>

      <Modal open={leaving} onClose={() => setLeaving(false)} title={ru ? 'Выйти из практики?' : 'Mashqdan chiqasizmi?'} labelClose={ru ? 'Закрыть' : 'Yopish'}
        footer={(
          <>
            <button type="button" className="btn btn--ghost" onClick={finish} disabled={finishing}>{ru ? 'Завершить сейчас' : 'Hozir yakunlash'}</button>
            <button type="button" className="btn btn--primary" onClick={leave}>{ru ? 'Выйти, продолжить позже' : 'Chiqish, keyin davom ettirish'}</button>
          </>
        )}>
        <p>
          {ru ? `Ответы сохранены (${answered} из ${total}). Вернуться можно в разделе «Практика».` : `Javoblaringiz saqlangan (${total} tadan ${answered} tasi). «Mashq» bo‘limidan davom ettirasiz.`}{' '}
          {ru ? `Если завершить сейчас, ${questionsText(total - answered, lang)} останется без ответа.` : `Hozir yakunlasangiz, ${questionsText(total - answered, lang)} javobsiz qoladi.`}
        </p>
      </Modal>
    </div>
  );
}
