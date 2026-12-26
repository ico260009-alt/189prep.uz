// The student's home page. One request (GET /api/learning/summary) says what to do now and what
// is around it; the completed exams are read separately for the best result and the last ones.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Loader2 } from 'lucide-react';
import { ErrorState } from '../../../components/ui/States';
import NotificationsDropdown from '../../../components/NotificationsDropdown';
import StartProblem, { learningErrorText, resetText } from '../../../components/learning/StartProblem';
import DailyCard from '../../../components/learning/practice/DailyCard';
import { plural, questionsText, whenText } from '../../../components/learning/practice/text';
import WeakTopics from '../../../components/learning/WeakTopics';
import { practiceBody, weakKey } from '../../../components/learning/goals/weakPractice';
import GoalPanel from '../../../components/learning/goals/GoalPanel';
import { nextStep } from '../../../components/learning/goals/nextStep';
import { hasHistory, shouldSetUpGoal } from '../../../components/learning/goals/firstVisit';
import { examLeadText, resultOnGoalScale, scoreText } from '../../../components/learning/goals/goalForm';
import { supabase } from '../../../lib/supabase';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { formatDay } from '../../../lib/format';
import { subjectLabel, topicLabel } from '../../../../shared/learning.js';
import DashboardBoard, { ScoreScale } from './DashboardBoard';
import './Dashboard.css';

const RECENT = 3;

// Exams only: practice sets are not results.
async function loadExams(userId) {
  const { data, error } = await supabase
    .from('test_sessions')
    .select('id, score, max_score, completed_at, mock_tests(title, exam_system)')
    .eq('user_id', userId).eq('status', 'completed').is('learning_kind', null)
    .order('completed_at', { ascending: false }).limit(200);
  if (error) throw error;
  return (data || []).map((s) => ({ id: s.id, title: s.mock_tests?.title || '', examSystem: s.mock_tests?.exam_system || null, score: Number(s.score) || 0, maxScore: s.max_score === null ? null : Number(s.max_score), completedAt: s.completed_at }));
}

function greeting(lang) {
  const hour = new Date().getHours();
  if (lang === 'ru') return hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';
  return hour < 12 ? 'Xayrli tong' : hour < 18 ? 'Xayrli kun' : 'Xayrli kech';
}

export default function DashboardView({ lang, user, onNavigate, onStartExam, stats }) {
  const navigate = useNavigate();
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  const { data: summary, error, loading, reload, setData } = useLearningData(() => learningApi.summary(), [user?.id]);
  const { data: exams, error: examsError, loading: examsLoading, reload: reloadExams } = useLearningData(() => loadExams(user.id), [user?.id]);
  const { start, busy, problem } = useStartSet();
  const [setUp, setSetUp] = useState(false);

  useEffect(() => {
    if (!summary || !shouldSetUpGoal(summary, user.id)) return;
    setSetUp(true);
    navigate('/onboarding', { replace: true });
  }, [summary, user.id, navigate]);

  const emailName = user?.email?.split('@')[0] || t('abituriyent', 'абитуриент');
  const name = user?.full_name || user?.user_metadata?.full_name || (emailName.charAt(0).toUpperCase() + emailName.slice(1));
  const s = setUp ? null : summary;
  const board = { title: `${greeting(lang)}, ${name}`, bell: <NotificationsDropdown user={user} lang={lang} /> };

  return (
    <div className="page fade-in dash">
      {s ? <Today {...{ s, lang, board, exams, examsFailed: !!examsError && !examsLoading, reloadExams, stats, start, busy, problem, onNavigate, onStartExam, navigate, setData, reload }} />
        : error && !loading ? (
          <>
            <DashboardBoard {...board} />
            <ErrorState title={t('Bugungi vazifalar yuklanmadi', 'Не удалось загрузить задания на сегодня')} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={t('Qayta urinish', 'Повторить')} />
          </>
        ) : <Skeleton board={board} label={t('Yuklanmoqda…', 'Загрузка…')} />}

      <nav className="section dash__links" aria-label={t('Boshqa bo‘limlar', 'Другие разделы')}>
        {[['mocks', 'Mock testlar', 'Пробные тесты'], ['practice', 'Mavzu bo‘yicha mashq', 'Практика по темам'], ['custom-test', 'O‘z testingizni tuzish', 'Собрать свой тест'], ['ai-tutor', 'AI ustoz', 'ИИ-наставник']].map(([tab, uz, r]) => (
          <button key={tab} type="button" className="btn btn--ghost" onClick={() => onNavigate(tab)}>{t(uz, r)}</button>
        ))}
      </nav>
    </div>
  );
}

function Today({ s, lang, board, exams, examsFailed, reloadExams, stats, start: startSet, busy, problem, onNavigate, onStartExam, navigate, setData, reload }) {
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  // Why a set did not start is said next to the button that was pressed.
  const [pressed, setPressed] = useState('');
  const start = (what, body, key = what) => { setPressed(key); startSet(what, body, key); };
  const kind = s.nextAction?.kind;
  const dailyFirst = kind === 'daily' || kind === 'continue_daily';
  const startDaily = () => start('daily');
  const inWeak = pressed.startsWith('weak:'); const inHero = !inWeak && (pressed === 'next' || dailyFirst) && pressed !== 'review';
  const problemIn = (here) => here && <StartProblem problem={problem} lang={lang} />;
  const recent = (exams || []).slice(0, RECENT);
  const scale = !!resultOnGoalScale(s.lastExam, s.goal);

  return (
    <>
    <DashboardBoard {...board} lead={examLeadText(s.goal, lang)} goal={s.goal}
      main={(
        <div className="stack stack-sm">
          {dailyFirst ? <DailyCard daily={s.daily} lang={lang} onStart={startDaily} busy={busy === 'daily'} />
            : <NextStep {...{ s, lang, start, busy, onStartExam, navigate, reload }} />}
          {problemIn(inHero)}
        </div>
      )}
      side={scale && <ScoreScale goal={s.goal} lastExam={s.lastExam} exams={exams} lang={lang} />} />
    <div className="dash__grid">
      <div className="dash__main stack stack-lg">
        <TodayList {...{ s, lang, start, busy, navigate, onNavigate, dailyFirst, startDaily }} notice={problemIn(!inWeak && !inHero)} />
        <section className="panel" aria-labelledby="dash-weak">
          <h2 id="dash-weak" className="t-title dash__title">{t('Eng zaif mavzular', 'Самые слабые темы')}</h2>
          <WeakTopics weak={s.weak} lang={lang} compact busyKey={busy} onPractise={(topic) => start('practice', practiceBody(topic, 'dashboard'), weakKey(topic))}
            onMock={s.mock && (s.premium || !s.mock.premium) ? () => onStartExam(s.mock.id) : undefined} />
          {problemIn(inWeak)}
          <PointsLine points={s.points} lang={lang} onNavigate={onNavigate} />
        </section>
      </div>

      <div className="dash__side stack stack-lg">
        <GoalPanel goal={s.goal} lastExam={s.lastExam} exams={exams} lang={lang} withoutResult={scale} onSkipped={(goal) => setData((d) => ({ ...d, goal }))} />
        <ProLine {...{ s, lang, navigate }} />
        {examsFailed && (
          <p className="notice" role="status"><span>{t('So‘nggi testlar yuklanmadi. ', 'Не удалось загрузить последние тесты. ')}<button type="button" className="link" onClick={reloadExams}>{t('Qayta urinish', 'Повторить')}</button></span></p>
        )}
        {recent.length > 0 && (
          <section aria-labelledby="dash-recent">
            <h2 id="dash-recent" className="t-title dash__title">{t('So‘nggi testlar', 'Последние тесты')}</h2>
            <ul className="list-plain divided">
              {recent.map((e) => (
                <li key={e.id}>
                  <button type="button" className="dash-exam" onClick={() => navigate(`/results/${e.id}`)}>
                    <span className="dash-exam__text"><span>{e.title || t('Test natijasi', 'Результат теста')}</span><span className="t-xs t-muted">{formatDay(e.completedAt, lang)}</span>
                      {e.maxScore > 0 && <span className="dash-exam__bar" aria-hidden="true"><span style={{ '--v': Math.min(Math.max(e.score / e.maxScore, 0), 1) }} /></span>}</span>
                    <span className="fig dash-exam__score">{scoreText(e.score)}{e.maxScore > 0 && <span className="t-muted">/{scoreText(e.maxScore)}</span>}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="t-small t-muted dash__counts">
              {t(`Jami ${stats?.totalTests || exams.length} ta test`, `Всего ${stats?.totalTests || exams.length} ${plural(stats?.totalTests || exams.length, 'тест', 'теста', 'тестов')}`)}
              {stats?.streak > 1 && t(`, ketma-ket ${stats.streak} kun`, `, ${stats.streak} ${plural(stats.streak, 'день', 'дня', 'дней')} подряд`)}
              {'. '}<button type="button" className="link" onClick={() => onNavigate('results')}>{t('Barcha natijalar', 'Все результаты')}</button>
            </p>
          </section>
        )}
      </div>
    </div>
    </>
  );
}

function NextStep({ s, lang, start, busy, onStartExam, navigate, reload }) {
  const [ticking, setTicking] = useState(false); const [failure, setFailure] = useState(null);
  const step = nextStep(s.nextAction, { lang, premium: s.premium, examSystem: s.scope?.examSystem });
  const run = () => {
    if (step.run.type === 'exam') onStartExam(step.run.testId);
    else if (step.run.type === 'open') navigate(step.run.to);
    else start(step.run.kind, step.run.body, 'next');
  };
  const tick = async () => {
    setTicking(true); setFailure(null);
    try { await learningApi.planAction('task', { taskId: step.done.id, status: 'completed' }); await reload(); } catch (err) { setFailure(err); }
    setTicking(false);
  };
  return (
    <section className="panel dash-now" aria-labelledby="dash-now">
      <div className="dash-now__text">
        <h2 id="dash-now" className="t-title">{step.title}</h2>
        <p className="t-small t-muted">{step.body}</p>
      </div>
      {step.run && (
        <button type="button" className="btn btn--primary btn--lg" disabled={!!busy} onClick={run}>
          {busy === 'next' && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{step.cta}{busy !== 'next' && <ArrowRight size={16} aria-hidden="true" />}
        </button>
      )}
      {step.done && <button type="button" className="btn btn--ghost btn--lg" disabled={ticking} onClick={tick}>{step.done.label}</button>}
      {failure && <p className="help help--error" role="alert">{learningErrorText(failure, lang)}</p>}
    </section>
  );
}

// What else there is to do today, one line each. The main action above is not repeated.
function TodayList({ s, lang, start, busy, navigate, onNavigate, dailyFirst, startDaily, notice }) {
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  const kind = s.nextAction?.kind;
  const rows = [];
  const d = s.daily;
  if (!dailyFirst && d && d.available !== false) {
    const done = d.status === 'completed';
    rows.push({ id: 'daily', title: t('Bugungi 10', 'Десятка дня'),
      note: done ? t(`Bajarildi: ${d.total} tadan ${d.correct ?? 0} tasi to‘g‘ri`, `Готово: верно ${d.correct ?? 0} из ${d.total}`) : t(`${d.total} tadan ${d.answered} tasi yechildi`, `Решено ${d.answered} из ${d.total}`),
      cta: done ? t('Ko‘rish', 'Посмотреть') : d.answered ? t('Davom ettirish', 'Продолжить') : t('Boshlash', 'Начать'),
      run: done ? () => navigate(`/practice/session/${d.sessionId}`) : startDaily });
  }
  const p = s.unfinishedPractice;
  if (p && kind !== 'continue_practice') rows.push({ id: 'practice', title: t('Tugallanmagan mashq', 'Незаконченная практика'), note: t(`${p.total} tadan ${p.answered} tasi yechildi`, `Решено ${p.answered} из ${p.total}`), cta: t('Davom ettirish', 'Продолжить'), run: () => navigate(`/practice/session/${p.id}`) });
  const { due = 0, upcoming = 0, nextDueOn } = s.reviews || {};
  if (due > 0 && kind !== 'review') {
    const left = s.usage?.review?.remaining;
    rows.push(left === 0
      ? { id: 'review', title: t(`Takrorlash: ${questionsText(due, lang)}`, `Повторение: ${questionsText(due, lang)}`), note: `${t('Bugungi bepul takrorlashlar tugadi.', 'Бесплатные повторения на сегодня закончились.')} ${resetText(lang, 'review')}` }
      : { id: 'review', title: t(`Takrorlash: ${questionsText(due, lang)}`, `Повторение: ${questionsText(due, lang)}`), note: t('Avval xato qilgan savollaringiz', 'Вопросы, в которых вы ошибались'), cta: t('Takrorlash', 'Повторить'), run: () => start('review', {}, 'review') });
  } else if (due === 0 && upcoming > 0 && nextDueOn) rows.push({ id: 'review', title: t('Takrorlash', 'Повторение'), note: t(`Keyingisi ${whenText(nextDueOn, lang)}`, `Следующее ${whenText(nextDueOn, lang)}`) });
  const plan = s.plan;
  if (plan?.status === 'ready' && plan.total > 0) rows.push({ id: 'plan', title: t('Shaxsiy reja', 'Личный план'), note: t(`Bugun ${plan.total} ta vazifadan ${plan.done} tasi bajarildi`, `Сегодня выполнено ${plan.done} из ${plan.total}`), cta: t('Rejani ochish', 'Открыть план'), run: () => onNavigate('plan') });
  else if (plan?.status === 'none') rows.push({ id: 'plan', title: t('Shaxsiy reja', 'Личный план'), note: t('Hali tuzilmagan', 'Ещё не составлен'), cta: t('Reja tuzish', 'Составить'), run: () => onNavigate('plan') });
  if (rows.length === 0) return null;
  return (
    <section className="panel" aria-labelledby="dash-today">
      <h2 id="dash-today" className="t-title dash__title">{dailyFirst ? t('Bugun yana', 'Ещё на сегодня') : t('Bugun', 'Сегодня')}</h2>
      <ul className="list-plain divided">
        {rows.map((r) => (
          <li key={r.id} className="dash-row">
            <div className="dash-row__text"><p className="t-strong">{r.title}</p><p className="t-small t-muted">{r.note}</p></div>
            {r.run && <button type="button" className="btn" disabled={!!busy} onClick={r.run} aria-label={`${r.title}: ${r.cta}`}>{busy === r.id && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{r.cta}</button>}
          </li>
        ))}
      </ul>
      {notice}
    </section>
  );
}

function PointsLine({ points, lang, onNavigate }) {
  const top = points?.status === 'ready' ? points.top : null;
  if (!top || !(top.gain >= 0.5)) return null;
  const ru = lang === 'ru'; const name = top.topic ? topicLabel(top.topic, top.label, lang) : subjectLabel(top.subject, lang);
  return (
    <p className="t-small dash-points">
      {ru ? `Больше всего баллов может дать «${name}»: примерно +${scoreText(top.gain)}. ` : `Eng ko‘p ball qo‘shishi mumkin: ${name}, taxminan +${scoreText(top.gain)}. `}
      <button type="button" className="link" onClick={() => onNavigate('points')}>{ru ? 'Где взять баллы' : 'Qayerdan ball olish mumkin'}</button>
    </p>
  );
}

// One quiet line for a free account that has already studied: the Pro feature closest to what
// the student needs now.
function ProLine({ s, lang, navigate }) {
  if (s.premium || !hasHistory(s)) return null;
  const ru = lang === 'ru';
  const text = s.usage?.practice?.remaining === 0
    ? ['Pro’da mashq va takrorlash uchun kunlik limit yo‘q: bugun ham davom ettira olasiz.', 'В Pro нет дневного лимита на практику и повторение: можно продолжить уже сегодня.']
    : s.plan?.status === 'locked' && s.goal?.examDate
      ? ['Pro imtihongacha har kun nima qilishni rejalab beradi va natijangizga qarab yangilab boradi.', 'Pro составит план на каждый день до экзамена и будет обновлять его по вашим результатам.']
      : ['Pro’da barcha zaif mavzular va qaysi biri ko‘proq ball berishi ko‘rinadi.', 'В Pro видны все слабые темы и то, какая из них даст больше баллов.'];
  return (
    <p className="t-small t-muted dash-pro">
      {text[ru ? 1 : 0]} <button type="button" className="link" onClick={() => navigate('/pricing', { state: { from: '/dashboard' } })}>{ru ? 'Подробнее о Pro' : 'Pro haqida'}</button>
    </p>
  );
}

function Skeleton({ board, label }) {
  return (
    <div role="status" aria-label={label}>
      <DashboardBoard {...board} main={<div className="skeleton dash__sk-now" />} />
      <div className="dash__grid">
        <div className="stack stack-lg"><div className="skeleton dash__sk-list" /></div>
        <div className="stack stack-lg"><div className="skeleton dash__sk-list" /></div>
      </div>
    </div>
  );
}
