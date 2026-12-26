// "Hali ham tushunmadim": an extra explanation by AI under the approved one, for a question the
// student has answered. POST /api/learning/explain decides everything (who may ask, the content,
// the limit); this only shows it.
import { useEffect, useId, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import MathText from '../MathText';
import { learningApi } from '../../lib/learningApi';
import { learningErrorText } from './StartProblem';
import './ExplainPanel.css';

const SUPPORT_URL = 'https://t.me/prep189';
const MAX_POLLS = 5;
const PREMIUM_LOW = 5; // a premium student hears about the allowance only when this few are left

const MODES = [
  ['simple', 'Osonroq tushuntiring', 'Объясните проще'],
  ['steps', 'Bosqichma-bosqich ko‘rsating', 'Покажите по шагам'],
  ['why_wrong', 'Javobim nega xato?', 'Почему мой ответ неверный?'],
  ['concept', 'Qoidani eslating', 'Напомните правило'],
];
const ERRORS = {
  ai_unavailable: ['Qo‘shimcha tushuntirish hozir ishlamayapti. Bu urinish hisobga olinmadi.', 'Дополнительные объяснения сейчас не работают. Эта попытка не засчитана.'],
  ai_timeout: ['Javob o‘z vaqtida kelmadi. Bu urinish hisobga olinmadi.', 'Ответ не пришёл вовремя. Эта попытка не засчитана.'],
  ai_busy: ['Hozir so‘rovlar juda ko‘p. Bir daqiqadan keyin qayta urinib ko‘ring. Bu urinish hisobga olinmadi.', 'Сейчас слишком много запросов. Попробуйте через минуту. Эта попытка не засчитана.'],
  ai_failed: ['Ishonchli tushuntirish chiqmadi, shuning uchun uni ko‘rsatmadik. Bu urinish hisobga olinmadi.', 'Надёжного объяснения не получилось, поэтому мы его не показываем. Эта попытка не засчитана.'],
  still_running: ['Tushuntirish hali tayyor emas. Birozdan keyin yana so‘rang: ikkinchi marta hisoblanmaydi.', 'Объяснение ещё не готово. Запросите его чуть позже: второй раз оно не засчитается.'],
  exam_in_progress: ['Sizda tugallanmagan imtihon bor. Tushuntirishlar u yakunlangach ochiladi.', 'У вас есть незавершённый экзамен. Объяснения откроются, когда вы его закончите.'],
  answer_locked: ['Bu savol imtihoni tugaguncha yopiq.', 'Этот вопрос закрыт до конца экзамена.'],
  not_answered: ['Tushuntirish savolga javob berganingizdan keyin ochiladi.', 'Объяснение откроется после вашего ответа на вопрос.'],
  unsupported_question: ['Bu savol uchun qo‘shimcha tushuntirish bera olmaymiz: uning sharti matn ko‘rinishida emas yoki turi mos kelmaydi.', 'Для этого вопроса дополнительного объяснения нет: его условие не в виде текста или тип не подходит.'],
  rate_limited: ['So‘rovlar juda ko‘p. Birozdan keyin qayta urinib ko‘ring.', 'Слишком много запросов. Попробуйте чуть позже.'],
};
const NO_RETRY = new Set(['exam_in_progress', 'answer_locked', 'not_answered', 'unsupported_question']);

const wait = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
});

// The same request may already be running (a second tab, a reloaded page): ask again until it is ready.
async function requestExplanation(body, signal) {
  for (let i = 0; i < MAX_POLLS; i += 1) {
    const res = await learningApi.explain(body, { signal });
    if (res.status !== 'pending') return res;
    await wait(res.retryAfterMs, signal);
  }
  throw Object.assign(new Error('Still running'), { code: 'still_running' });
}

// question: { id, questionType, result: { isCorrect }, answered }. answered === false: left blank
// in a finished exam. Nothing of one question may stay when the player shows the next one.
export default function ExplainPanel({ lang, question, sessionId }) {
  if (!question?.id || !sessionId || question.questionType === 'essay') return null;
  return <Panel key={`${sessionId}:${question.id}:${lang}`} lang={lang} question={question} sessionId={sessionId} />;
}

function Panel({ lang, question, sessionId }) {
  const ru = lang === 'ru';
  const t = (uz, rus) => (ru ? rus : uz);
  const id = useId();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState(null);
  const [state, setState] = useState({ status: 'idle' }); // idle | loading | ready | error
  const [ready, setReady] = useState({});                 // mode -> response, so switching back is instant
  const [allowance, setAllowance] = useState(null);
  const panel = useRef(null); const live = useRef(null); const result = useRef(null); const request = useRef(null);

  useEffect(() => () => request.current?.abort(), []);
  // The student asked for this, so it is scrolled into view (the player has a bar at the bottom)
  // and the finished text gets the focus, unless they have moved on meanwhile.
  useEffect(() => {
    const at = document.activeElement;
    const target = state.status === 'ready' ? result.current : live.current;
    if (state.status === 'idle' || !target || (at !== document.body && !panel.current?.contains(at))) return;
    if (state.status === 'ready') target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [state]);

  const toggle = () => {
    setOpen(!open);
    // Without the number the panel still works: the server checks the limit.
    if (!open && !allowance) learningApi.explainAllowance().then(setAllowance, () => {});
  };

  const ask = async (next) => {
    request.current?.abort();
    setMode(next);
    if (ready[next]) { setState({ status: 'ready', data: ready[next] }); return; }
    const controller = new AbortController(); request.current = controller;
    setState({ status: 'loading' });
    try {
      const data = await requestExplanation({ questionId: question.id, sessionId, mode: next, lang: ru ? 'ru' : 'uz' }, controller.signal);
      if (controller.signal.aborted) return;
      setReady((r) => ({ ...r, [next]: data }));
      if (data.allowance) setAllowance((a) => ({ ...a, ...data.allowance }));
      setState({ status: 'ready', data });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err.data?.allowance) setAllowance((a) => ({ ...a, ...err.data.allowance }));
      setState({ status: 'error', code: err.code, text: ERRORS[err.code]?.[ru ? 1 : 0] || learningErrorText(err, lang) });
    }
  };

  const wrong = question.result?.isCorrect === false && question.answered !== false;
  const modes = MODES.filter(([key]) => key !== 'why_wrong' || wrong);
  const loading = state.status === 'loading';
  return (
    <div className="explain" ref={panel}>
      <button type="button" className="btn btn--ghost explain__toggle" aria-expanded={open} aria-controls={open ? id : undefined} onClick={toggle}>
        {t('Hali ham tushunmadim', 'Всё ещё непонятно')} <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} className="explain__body">
          <div className="explain__modes" role="group" aria-label={t('Qanday tushuntirish kerak?', 'Какое объяснение нужно?')}>
            {modes.map(([key, uz, rus]) => (
              // aria-disabled, not disabled: a disabled button would lose the keyboard focus.
              <button key={key} type="button" className="btn" aria-pressed={mode === key} aria-disabled={loading} onClick={() => { if (!loading) ask(key); }}>{t(uz, rus)}</button>
            ))}
          </div>
          <Remaining allowance={allowance} t={t} />

          <div aria-live="polite" aria-busy={loading} ref={live} className={state.status === 'ready' || state.status === 'idle' ? 'visually-hidden' : 'explain__live'}>
            {loading && (
              <p className="explain__loading t-small t-muted">
                <span className="spinner" aria-hidden="true" />
                <span>{t('Tushuntirish tayyorlanmoqda. Yarim daqiqagacha vaqt ketishi mumkin.', 'Готовим объяснение. Это может занять до полминуты.')}</span>
              </p>
            )}
            {state.status === 'ready' && t('Tushuntirish tayyor.', 'Объяснение готово.')}
            {state.status === 'error' && state.code !== 'ai_limit' && (
              <div className="notice notice--warning">
                <div className="stack-sm stack">
                  <span>{state.text}</span>
                  {!NO_RETRY.has(state.code) && (
                    <span className="cluster"><button type="button" className="btn" onClick={() => ask(mode)}>{t('Qayta urinish', 'Попробовать ещё раз')}</button></span>
                  )}
                  {state.code === 'ai_failed' && <Report question={question} t={t} />}
                </div>
              </div>
            )}
            {state.status === 'error' && state.code === 'ai_limit' && (
              <LimitReached allowance={allowance} t={t} onPricing={() => navigate('/pricing', { state: { from: pathname } })} />
            )}
          </div>

          {state.status === 'ready' && (
            <section className="explain__result" ref={result} tabIndex={-1} aria-label={t('Qo‘shimcha tushuntirish', 'Дополнительное объяснение')}>
              {state.data.imageMissing && <p className="notice">{t('Sun’iy intellekt savoldagi rasmni ko‘rmaydi: tushuntirish faqat matnga asoslangan.', 'Искусственный интеллект не видит рисунок к вопросу: объяснение основано только на тексте.')}</p>}
              {state.data.explanation.missing && <div className="t-small t-muted"><MathText>{state.data.explanation.missing}</MathText></div>}
              {state.data.explanation.steps.length > 1
                ? <ol className="explain__steps">{state.data.explanation.steps.map((s, i) => <li key={i}><MathText>{s}</MathText></li>)}</ol>
                : <MathText>{state.data.explanation.steps[0]}</MathText>}
              <div className="explain__key">
                <p className="t-xs t-muted">{t('Eslab qoling', 'Запомните')}</p>
                <div className="t-strong"><MathText>{state.data.explanation.keyPoint}</MathText></div>
              </div>
              <p className="t-xs t-muted">{t('Buni sun’iy intellekt yozgan, xato bo‘lishi mumkin. Biror joyi mos kelmasa, savolning to‘g‘ri javobiga ishoning.', 'Это написал искусственный интеллект, возможны ошибки. Если что-то не сходится, верьте правильному ответу к вопросу.')}</p>
              <Report question={question} t={t} />
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function Remaining({ allowance: a, t }) {
  if (!a) return null;
  if (a.available === false) return <p className="t-small t-muted">{t('Qo‘shimcha tushuntirish vaqtincha ishlamayapti. Keyinroq qaytib ko‘ring.', 'Дополнительные объяснения временно не работают. Загляните позже.')}</p>;
  if (a.premium) return a.remaining > 0 && a.remaining <= PREMIUM_LOW ? <p className="t-small t-muted">{t(`Bugun yana ${a.remaining} ta tushuntirish olishingiz mumkin.`, `Сегодня осталось объяснений: ${a.remaining}.`)}</p> : null;
  return (
    <p className="t-small t-muted">
      {a.remaining > 0
        ? t(`Yana ${a.remaining} ta bepul tushuntirish qoldi.`, `Осталось бесплатных объяснений: ${a.remaining}.`)
        : t('Bepul tushuntirishlar tugadi. Avval olganlaringizni qayta ochishingiz mumkin.', 'Бесплатные объяснения закончились. Уже полученные можно открыть снова.')}
    </p>
  );
}

function LimitReached({ allowance: a, t, onPricing }) {
  if (a?.premium) return <p className="notice">{t(`Bugungi ${a.limit} ta tushuntirish tugadi. Yangilari Toshkent vaqti bilan 00:00 da ochiladi.`, `Сегодняшние объяснения (${a.limit}) закончились. Новые откроются в 00:00 по Ташкенту.`)}</p>;
  return (
    <div className="notice">
      <div className="stack-sm stack">
        <span>{a?.premiumDaily
          ? t(`Pro bilan har kuni ${a.premiumDaily} tagacha savolni shunday tushuntirib olasiz.`, `С Pro можно получать до ${a.premiumDaily} таких объяснений каждый день.`)
          : t('Pro bilan bunday tushuntirishlarni har kuni olasiz.', 'С Pro такие объяснения доступны каждый день.')}</span>
        <span className="cluster"><button type="button" className="btn" onClick={onPricing}>{t('Pro bilan tanishish', 'Посмотреть Pro')}</button></span>
      </div>
    </div>
  );
}

// There is no report form in the app: students write to the support channel. The code lets
// support find the question.
function Report({ question, t }) {
  return (
    <p className="t-xs t-muted">
      {t('Savol yoki tushuntirishda xato bormi? ', 'Нашли ошибку в вопросе или объяснении? ')}
      <a className="link" href={SUPPORT_URL} target="_blank" rel="noopener noreferrer">{t('Telegram orqali yozing', 'Напишите нам в Telegram')}</a>
      {t(`, savol kodi: ${question.id.slice(0, 8)}`, `, код вопроса: ${question.id.slice(0, 8)}`)}
    </p>
  );
}
