// "Tahlil" (/progress): the student's results, one exam system at a time. A free account sees the
// overview and three weakest topics; the server sends nothing more. The arithmetic is in
// lib/learning/analytics.js.
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isSubscriptionActive } from '../../../lib/entitlements';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { EmptyState, ErrorState } from '../../../components/ui/States';
import StartProblem, { learningErrorText } from '../../../components/learning/StartProblem';
import WeakTopics from '../../../components/learning/WeakTopics';
import { practiceBody, weakKey } from '../../../components/learning/goals/weakPractice';
import AnalyticsTabs from '../../../components/learning/analytics/AnalyticsTabs';
import OverviewSection from '../../../components/learning/analytics/OverviewSection';
import NextSteps from '../../../components/learning/analytics/NextSteps';
import { SubjectsSection, TopicsSection } from '../../../components/learning/analytics/SubjectsSection';
import PacingSection from '../../../components/learning/analytics/PacingSection';
import MistakesSection from '../../../components/learning/analytics/MistakesSection';
import TrendSection from '../../../components/learning/analytics/TrendSection';
import HistorySection, { AiReview } from '../../../components/learning/analytics/HistorySection';
import { useExamHistory } from '../../../components/learning/analytics/useExamHistory';
import { examSystemLabel } from '../../../../shared/learning.js';

const PERIODS = [[7, '7 kun', '7 дней'], [30, '30 kun', '30 дней'], [90, '90 kun', '90 дней'], [0, 'Barchasi', 'Всё время']];
const savedGoal = (userId) => { try { return Number(localStorage.getItem(`189prep_goal_${userId}`)) || 0; } catch { return 0; } };

export default function ProgressView({ lang, user, stats }) {
  const ru = lang === 'ru';
  const navigate = useNavigate(); const { pathname } = useLocation();
  const [days, setDays] = useState(90); const [exam, setExam] = useState(null);
  const { data, error, loading, reload } = useLearningData(() => learningApi.analytics({ days, exam }), [days, exam]);
  const { start, busy, problem } = useStartSet();
  const history = useExamHistory(user.id, !!data?.premium);

  const examSystem = data?.examSystem;
  const answered = data && (data.overview.mocks > 0 || data.overview.accuracy.exam.total + data.overview.accuracy.practice.total > 0);
  const page = (children) => (
    <div className="page fade-in an-page">
      <AnalyticsTabs active="progress" lang={lang} />
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Аналитика' : 'Tahlil'}</h1>
          <p>{ru ? 'Каждый экзамен считается отдельно, на своей шкале.' : 'Har bir imtihon alohida, o‘z shkalasida hisoblanadi.'}{examSystem ? ` ${ru ? 'Сейчас' : 'Hozir'}: ${examSystemLabel(examSystem, lang)}.` : ''}</p>
        </div>
      </header>
      {children}
    </div>
  );

  if (!data && loading) return page(<div className="stack stack-lg" role="status" aria-label={ru ? 'Загрузка' : 'Yuklanmoqda'}><div className="skeleton" style={{ height: 220 }} /><div className="skeleton" style={{ height: 280 }} /><div className="skeleton" style={{ height: 280 }} /></div>);
  if (!data) return page(<ErrorState title={ru ? 'Не удалось загрузить аналитику' : 'Tahlilni yuklab bo‘lmadi'} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />);

  const controls = (data.systems.length > 1 || data.premium) && (
    <div className="cluster an-controls">
      {data.systems.length > 1 && (
        <><label className="visually-hidden" htmlFor="an-exam">{ru ? 'Экзамен' : 'Imtihon'}</label>
          <select id="an-exam" className="select" value={examSystem} onChange={(e) => setExam(e.target.value)}>
            {data.systems.map((s) => <option key={s} value={s}>{examSystemLabel(s, lang)}</option>)}
          </select></>
      )}
      {data.premium && (
        <div className="groove" role="group" aria-label={ru ? 'Период' : 'Davr'}>
          {PERIODS.map(([value, uz, r]) => <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}>{ru ? r : uz}</button>)}
        </div>
      )}
    </div>
  );
  // The figures on screen stay until the new period arrives; a failed change says so.
  const failed = error && <div className="notice notice--error" role="alert"><span>{learningErrorText(error, lang)} <button type="button" className="link" onClick={reload}>{ru ? 'Повторить' : 'Qayta urinish'}</button></span></div>;
  const oldGoal = examSystem === 'dtm' ? savedGoal(user.id) : 0;
  const emptyPeriod = data.premium && data.days > 0;

  if (!answered && !emptyPeriod) {
    return page(
      <>
        {controls}
        <EmptyState title={ru ? 'Пока нечего анализировать' : 'Hali tahlil qiladigan natija yo‘q'} body={ru ? 'Пройдите пробный тест или решите 10 вопросов, и здесь появятся результаты.' : 'Mock test ishlang yoki 10 ta savol yeching: natijalar shu yerda chiqadi.'}
          action={<div className="cluster"><button type="button" className="btn btn--primary" disabled={busy !== null} onClick={() => start('practice', practiceBody(null), weakKey(null))}>{ru ? 'Решить 10 вопросов' : '10 ta savol yechish'}</button><button type="button" className="btn btn--ghost" onClick={() => navigate('/mocks')}>{ru ? 'К пробным тестам' : 'Mock testlarga o‘tish'}</button></div>} />
        <StartProblem problem={problem} lang={lang} />
      </>,
    );
  }

  if (!data.premium) {
    return page(
      <>
        {controls}
        <div className={`stack stack-lg ${loading ? 'an-busy' : ''}`} aria-busy={loading}>
          {failed}
          <OverviewSection data={data} lang={lang} days={0} oldGoal={oldGoal} />
          {examSystem === data.scope.examSystem && (
            <section className="panel stack" aria-labelledby="an-weak">
              <h2 id="an-weak" className="t-title t-strong">{ru ? 'Самые слабые темы' : 'Eng zaif mavzular'}</h2>
              <WeakTopics weak={data.weak} lang={lang} windowDays={data.windowDays} busyKey={busy} onPractise={(t) => start('practice', practiceBody(t, 'analytics'), weakKey(t))} onMock={() => navigate('/mocks')} />
              <StartProblem problem={problem} lang={lang} />
            </section>
          )}
          <section className="stack stack-sm locked" aria-labelledby="an-pro">
            <h2 id="an-pro" className="t-title t-strong">{ru ? 'Что добавляет полная аналитика' : 'To‘liq tahlil nimani qo‘shadi'}</h2>
            <p className="t-muted">{ru ? 'Все темы и подтемы, сравнение периодов, время на вопрос, путь исправления ошибок и советы, что делать дальше. Входит в Pro вместе с картой баллов и личным планом.' : 'Barcha mavzu va kichik mavzular, davrlarni solishtirish, har savolga ketgan vaqt, xatolarni tuzatish yo‘li va keyingi qadamlar. Pro obunaga ball xaritasi va shaxsiy reja bilan birga kiradi.'}</p>
            <p><button type="button" className="link" onClick={() => navigate('/pricing', { state: { from: pathname } })}>{ru ? 'Посмотреть Pro' : 'Pro bilan tanishish'}</button></p>
          </section>
        </div>
      </>,
    );
  }

  const shownDays = data.days;
  return page(
    <>
      {controls}
      <div className={`stack stack-lg ${loading ? 'an-busy' : ''}`} aria-busy={loading}>
        {failed}
        <StartProblem problem={problem} lang={lang} />
        {!answered && <p className="notice"><span>{ru ? `За последние ${shownDays} дней ответов нет. Выберите период длиннее.` : `Oxirgi ${shownDays} kunda javob yo‘q. Uzunroq davrni tanlang.`}</span></p>}
        {answered && <OverviewSection data={data} lang={lang} days={shownDays} oldGoal={oldGoal} />}
        <NextSteps windowDays={data.windowDays} items={data.recommendations} lang={lang} start={start} busy={busy} navigate={navigate} />
        {answered && (
          <>
            <SubjectsSection data={data} lang={lang} days={shownDays} />
            <TopicsSection data={data} lang={lang} days={shownDays} start={start} busy={busy} navigate={navigate} />
            <PacingSection pacing={data.pacing} lang={lang} />
          </>
        )}
        <MistakesSection mistakes={data.mistakes} lang={lang} />
        {answered && <TrendSection data={data} lang={lang} days={shownDays} />}
        {history.failed && <p className="notice notice--error" role="alert">{ru ? 'Не удалось загрузить список попыток. Обновите страницу.' : 'Urinishlar ro‘yxatini yuklab bo‘lmadi. Sahifani yangilang.'}</p>}
        {history.rows?.length > 0 && isSubscriptionActive(user) && <AiReview user={user} rows={history.rows} lang={lang} />}
        {history.rows && <HistorySection rows={history.rows} examSystem={examSystem} lang={lang} streak={stats?.streak} />}
      </div>
    </>,
  );
}
