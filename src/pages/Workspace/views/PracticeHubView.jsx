// /practice: today's set, due revisions, unfinished practice, topic practice and past sets.
// Other screens can open it with a choice made: navigate('/practice', { state: { examSystem,
// subject, topic } }), or the same names in the query string.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { ErrorState, PageHead } from '../../../components/ui/States';
import DailyCard from '../../../components/learning/practice/DailyCard';
import TopicPracticeForm from '../../../components/learning/practice/TopicPracticeForm';
import StartProblem, { learningErrorText } from '../../../components/learning/StartProblem';
import { configText, kindLabel, questionsText, whenText } from '../../../components/learning/practice/text';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { formatDay } from '../../../lib/format';
import '../../../components/learning/practice/practice.css';

const HISTORY_STEP = 6;

function SetLink({ set, lang, right }) {
  return (
    <li>
      <Link className="set-link" to={`/practice/session/${set.id}`}>
        <span className="set-link__text">
          <span className="t-strong">{[kindLabel(set.kind, lang), configText(set.config, lang)].filter(Boolean).join(': ')}</span>
          <span className="t-small t-muted">{formatDay(set.completedAt || set.startedAt, lang)}</span>
        </span>
        <span className="t-small">{right}</span>
        <ChevronRight size={18} aria-hidden="true" />
      </Link>
    </li>
  );
}

export default function PracticeHubView({ lang, onNavigate }) {
  const ru = lang === 'ru';
  const location = useLocation();
  const preset = useMemo(() => {
    const q = new URLSearchParams(location.search);
    const from = location.state || {};
    const pick = (k) => from[k] || q.get(k) || undefined;
    return { examSystem: pick('examSystem'), subject: pick('subject'), topic: pick('topic'), source: pick('source') };
  }, [location.search, location.state]);

  const main = useLearningData(async () => {
    const [summary, options] = await Promise.all([learningApi.summary(), learningApi.options()]);
    return { summary, options };
  });
  const history = useLearningData(() => learningApi.history());
  const { start, busy, problem } = useStartSet();
  const [shown, setShown] = useState(HISTORY_STEP);

  // A topic chosen on another screen: go straight to the form.
  const form = useRef(null);
  const ready = !!main.data;
  useEffect(() => { if (ready && (preset.topic || preset.subject)) form.current?.scrollIntoView({ block: 'start' }); }, [ready, preset]);

  const head = <PageHead title={ru ? 'Практика' : 'Mashq'} lead={ru ? 'Короткие наборы вопросов с объяснением после каждого ответа.' : 'Qisqa savollar to‘plami: har bir javobdan keyin izohi chiqadi.'} />;
  if (main.error && !main.data) {
    return <div className="page">{head}<ErrorState title={ru ? 'Не удалось загрузить практику' : 'Mashqlarni yuklab bo‘lmadi'} body={learningErrorText(main.error, lang)} onRetry={main.reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} /></div>;
  }
  if (!main.data) {
    return <div className="page" aria-busy="true">{head}<div className="stack stack-lg"><div className="skeleton practice-wait" /><div className="skeleton practice-wait practice-wait--tall" /><span className="visually-hidden" role="status">{ru ? 'Загрузка…' : 'Yuklanmoqda…'}</span></div></div>;
  }
  const { summary, options } = main.data;
  const { reviews, usage, premium } = summary;
  const canReview = Math.min(reviews.due, usage.review.remaining ?? reviews.due);
  // A set that was only opened is not work to go back to.
  const unfinished = (history.data?.unfinished || []).filter((s) => s.answered > 0);
  const done = history.data?.completed || [];

  return (
    <div className="page fade-in">
      {head}
      <div className="stack stack-lg">
        <DailyCard daily={summary.daily} lang={lang} busy={busy === 'daily'} onStart={() => start('daily')} />
        <StartProblem problem={problem} lang={lang} />
        {!summary.goal.examSystem && (
          <p className="t-small t-muted">
            {ru ? 'Укажите экзамен и предметы, и вопросы будут подбираться под них. ' : 'Imtihon va fanlaringizni belgilang, savollar shularga moslab tanlanadi. '}
            <Link className="link" to="/onboarding">{ru ? 'Указать цель' : 'Maqsad belgilash'}</Link>
          </p>
        )}

        {(reviews.total > 0 || unfinished.length > 0) && (
          <ul className="list-plain divided practice-rows">
            {unfinished.map((s) => <SetLink key={s.id} set={s} lang={lang} right={ru ? `Продолжить, ${s.answered}/${s.total}` : `Davom ettirish, ${s.answered}/${s.total}`} />)}
            {reviews.total > 0 && (
              <li className="practice-row">
                <div>
                  <p className="t-strong">{ru ? 'Повторение ошибок' : 'Xatolarni takrorlash'}</p>
                  <p className="t-small t-muted">
                    {reviews.due > 0
                      ? (ru ? `На сегодня: ${questionsText(reviews.due, lang)}.` : `Bugunga ${questionsText(reviews.due, lang)}.`)
                      : reviews.nextDueOn ? (ru ? `На сегодня нет. Следующее повторение ${whenText(reviews.nextDueOn, lang)}.` : `Bugunga yo‘q. Keyingi takrorlash ${whenText(reviews.nextDueOn, lang)}.`)
                        : (ru ? 'Все ошибки усвоены.' : 'Barcha xatolar o‘zlashtirildi.')}
                    {reviews.due > 0 && !premium && (canReview > 0
                      ? (ru ? ` Бесплатно сегодня ещё ${usage.review.remaining}.` : ` Bugun yana ${usage.review.remaining} tasi bepul.`)
                      : (ru ? ' Бесплатные повторения на сегодня закончились.' : ' Bugungi bepul takrorlashlar tugadi.'))}
                  </p>
                </div>
                <div className="cluster">
                  <button type="button" className="btn btn--ghost" onClick={() => onNavigate('mistakes')}>{ru ? 'Все ошибки' : 'Barcha xatolar'}</button>
                  {canReview > 0 && <button type="button" className="btn" disabled={!!busy} onClick={() => start('review')}>{ru ? 'Повторить' : 'Takrorlash'}</button>}
                </div>
              </li>
            )}
          </ul>
        )}
      </div>

      <section className="section practice-anchor" ref={form} aria-labelledby="topic-practice-title">
        <h2 id="topic-practice-title">{ru ? 'Практика по теме' : 'Mavzu bo‘yicha mashq'}</h2>
        {options.topics.length === 0
          ? <p className="t-muted">{ru ? 'В базе пока нет вопросов для практики.' : 'Bazada hozircha mashq uchun savol yo‘q.'}</p>
          : <TopicPracticeForm key={`${location.key}`} options={options} summary={summary} preset={preset} lang={lang} />}
        <p className="t-small t-muted section-tight">
          {ru ? 'Нужен тест на время, без подсказок? ' : 'Vaqtga ishlanadigan, izohsiz test kerakmi? '}
          <button type="button" className="link" onClick={() => onNavigate('custom-test')}>{ru ? 'Соберите свой тест' : 'O‘z testingizni tuzing'}</button>
        </p>
      </section>

      <section className="section" aria-labelledby="practice-history-title">
        <h2 id="practice-history-title">{ru ? 'Решённые наборы' : 'Ishlangan mashqlar'}</h2>
        {history.error ? <ErrorState title={ru ? 'Не удалось загрузить список' : 'Ro‘yxatni yuklab bo‘lmadi'} body={learningErrorText(history.error, lang)} onRetry={history.reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
          : !history.data ? <div className="skeleton practice-wait" aria-hidden="true" />
            : done.length === 0 ? <p className="t-muted">{ru ? 'Здесь появятся ваши результаты после первой практики.' : 'Birinchi mashqdan keyin natijalaringiz shu yerda chiqadi.'}</p>
              : (
                <>
                  <ul className="list-plain divided practice-rows">
                    {done.slice(0, shown).map((s) => <SetLink key={s.id} set={s} lang={lang} right={ru ? `верно ${s.correct ?? 0} из ${s.answered}` : `${s.answered} tadan ${s.correct ?? 0} to‘g‘ri`} />)}
                  </ul>
                  {done.length > shown && <button type="button" className="btn btn--ghost section-tight" onClick={() => setShown(shown + 12)}>{ru ? 'Показать ещё' : 'Yana ko‘rsatish'}</button>}
                </>
              )}
      </section>
    </div>
  );
}
