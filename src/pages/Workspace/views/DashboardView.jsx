import React, { useState, useEffect } from 'react';
import { ArrowRight, Bot, ListChecks } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import NotificationsDropdown from '../../../components/NotificationsDropdown';
import { supabase } from '../../../lib/supabase';
import { formatDay } from '../../../lib/format';
import { examCountdown } from '../../../lib/examDate';

export default function DashboardView({ lang, user, onNavigate, stats }) {
  const [exam, setExam] = useState({ date: null, time: null });
  const [now, setNow] = useState(() => new Date());
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [recentActivity, setRecentActivity] = useState([]);
  const [loadingStats, setLoadingStats] = useState(true);
  const [liveStats, setLiveStats] = useState({ streak: 0, avgScore: 0, dtmCount: 0, total: 0 });

  // Fetch real stats and profile from Supabase
  useEffect(() => {
    if (!user) return;

    async function fetchData() {
      try {
        // Fetch profile to get custom exam date
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', user.id)
          .single();
        if (profileError) throw profileError;

        // No date set means no countdown: never invent one.
        setExam({ date: profile.exam_date || null, time: profile.exam_time || null });

        // Fetch all test sessions for stats and activity feed
        const { data: allSessions, error: sessionsError } = await supabase
          .from('test_sessions')
          .select('score, completed_at, test_id, mock_tests(title, subject, exam_system)')
          .eq('user_id', user.id)
          .eq('status', 'completed')
          .order('completed_at', { ascending: false });

        if (sessionsError) throw sessionsError;
        setFailed(false);

        if (allSessions && allSessions.length > 0) {
          // Set recent activity (first 5)
          const recentSessions = allSessions.slice(0, 5);
          setRecentActivity(recentSessions.map((s, i) => ({
            id: `${s.test_id || 'test'}-${s.completed_at || i}`,
            title: s.mock_tests?.title || (lang === 'uz' ? 'Test natijalari' : 'Результаты теста'),
            subject: s.mock_tests?.subject || '',
            system: s.mock_tests?.exam_system || '',
            score: s.score,
            time: s.completed_at,
          })));

          // Calculate Streak
          let calculatedStreak = 0;
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const sessionDates = [...new Set(allSessions
            .filter(s => s.completed_at)
            .map(s => {
              const d = new Date(s.completed_at);
              d.setHours(0, 0, 0, 0);
              return d.getTime();
            })
          )].sort((a, b) => b - a);

          if (sessionDates.length > 0) {
            const oneDayMs = 86400000;
            const mostRecent = sessionDates[0];
            if (today.getTime() - mostRecent <= oneDayMs) {
              calculatedStreak = 1;
              for (let i = 1; i < sessionDates.length; i++) {
                if (sessionDates[i - 1] - sessionDates[i] === oneDayMs) {
                  calculatedStreak++;
                } else {
                  break;
                }
              }
            }
          }

          // Calculate Average Score ONLY for DTM tests
          let calculatedAvgScore = 0;
          const dtmSessions = allSessions.filter(s => s.mock_tests?.exam_system === 'dtm');
          if (dtmSessions.length > 0) {
            const totalScore = dtmSessions.reduce((sum, s) => sum + (s.score || 0), 0);
            calculatedAvgScore = Math.round(totalScore / dtmSessions.length);
          }

          setLiveStats({
            streak: calculatedStreak,
            avgScore: calculatedAvgScore,
            dtmCount: dtmSessions.length,
            total: allSessions.length,
          });
        }
      } catch (err) {
        console.error('Error fetching dashboard data:', err);
        setFailed(true);
      } finally {
        setLoadingStats(false);
      }
    }

    fetchData();
  }, [user, lang, attempt]);

  // Live countdown timer
  useEffect(() => {
    if (!exam.date) return undefined;
    setNow(new Date());
    const interval = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(interval);
  }, [exam]);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (lang === 'uz') {
      if (hour < 12) return 'Xayrli tong';
      if (hour < 18) return 'Xayrli kun';
      return 'Xayrli kech';
    } else {
      if (hour < 12) return 'Доброе утро';
      if (hour < 18) return 'Добрый день';
      return 'Добрый вечер';
    }
  };

  const getTimeAgo = (dateStr) => {
    if (!dateStr) return '';
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);
    if (lang === 'uz') {
      if (mins < 60) return `${mins} daqiqa oldin`;
      if (hours < 24) return `${hours} soat oldin`;
      return `${days} kun oldin`;
    } else {
      if (mins < 60) return `${mins} мин. назад`;
      if (hours < 24) return `${hours} ч. назад`;
      return `${days} дн. назад`;
    }
  };

  const emailName = user?.email?.split('@')[0] || 'abituriyent';
  const displayName = user?.full_name || (emailName.charAt(0).toUpperCase() + emailName.slice(1));

  const ru = lang === 'ru';
  const unit = ru ? 'балл' : 'ball';
  const last = recentActivity[0];
  const left = examCountdown(exam.date, exam.time, now);
  const clock = `${String(left.hours).padStart(2, '0')}:${String(left.minutes).padStart(2, '0')}`;
  const fmtDate = (d) => formatDay(d, lang);

  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{getGreeting()}, {displayName}</h1>
          <p>{ru ? 'Следующий шаг: пробный тест в формате экзамена.' : 'Keyingi qadam: imtihon formatidagi mock test.'}</p>
        </div>
        <div className="cluster">
          <NotificationsDropdown user={user} lang={lang} />
          <button type="button" onClick={() => onNavigate('mocks')} className="btn btn--primary btn--lg">
            {ru ? 'Начать пробный тест' : 'Mock test boshlash'} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {loadingStats ? (
        <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} />
      ) : failed && liveStats.total === 0 ? (
        <ErrorState title={ru ? 'Не удалось загрузить результаты' : 'Natijalarni yuklab bo‘lmadi'} body={ru ? 'Проверьте интернет и попробуйте ещё раз.' : 'Internetni tekshirib, qayta urinib ko‘ring.'} onRetry={() => setAttempt((n) => n + 1)} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
      ) : (
        <>
          <section className="dash-next panel" aria-labelledby="next-title">
            {last ? (
              <>
                <div className="stack stack-sm">
                  <h2 id="next-title" className="t-small t-muted">{ru ? 'Последний результат' : 'Oxirgi natija'}</h2>
                  <p className="t-title t-strong">{last.title}</p>
                  <p className="t-small t-muted">{last.time ? `${fmtDate(last.time)}, ${getTimeAgo(last.time)}` : ''}</p>
                </div>
                <p className="dash-next__score"><span className="fig">{last.score ?? 0}</span> <span className="t-small t-muted">{unit}</span></p>
                <div className="cluster">
                  <button type="button" className="btn" onClick={() => onNavigate('mistakes')}>{ru ? 'Разобрать ошибки' : 'Xatolarni ko‘rish'}</button>
                  <button type="button" className="btn btn--ghost" onClick={() => onNavigate('progress')}>{ru ? 'Все результаты' : 'Barcha natijalar'}</button>
                </div>
              </>
            ) : (
              <EmptyState
                title={ru ? 'Пока нет результатов' : 'Hali natija yo‘q'}
                body={ru ? 'Пройдите первый пробный тест: результат и разбор появятся здесь.' : 'Birinchi mock testni ishlang: natija va izohlar shu yerda chiqadi.'}
                action={<button type="button" className="btn btn--primary" onClick={() => onNavigate('mocks')}>{ru ? 'Выбрать тест' : 'Test tanlash'}</button>}
              />
            )}
          </section>

          <section className="section" aria-label={ru ? 'Показатели' : 'Ko‘rsatkichlar'}>
            <dl className="stats">
              <div className="stat">
                <dt className="stat__label">{ru ? 'Тестов сдано' : 'Ishlangan testlar'}</dt>
                <dd className="stat__value">{liveStats.total}</dd>
              </div>
              <div className="stat">
                <dt className="stat__label">{ru ? 'Дней подряд' : 'Ketma-ket kunlar'}</dt>
                <dd className="stat__value">{liveStats.streak}</dd>
              </div>
              <div className="stat">
                <dt className="stat__label">{ru ? 'Средний балл ДТМ' : 'DTM o‘rtacha ball'}</dt>
                <dd className="stat__value">{liveStats.dtmCount ? <>{liveStats.avgScore}<span className="t-small t-muted"> / 189</span></> : <span className="t-muted">–</span>}</dd>
              </div>
              <div className="stat">
                <dt className="stat__label">{ru ? 'До экзамена' : 'Imtihongacha'}</dt>
                <dd className="stat__value">
                  {left.state === 'soon' ? <>{left.days}<span className="t-small t-muted"> {ru ? 'дн.' : 'kun'} {clock}</span></>
                    : left.state === 'today' ? <>{ru ? 'Сегодня' : 'Bugun'}{left.hours !== undefined && <span className="t-small t-muted"> {clock}</span>}</>
                    : left.state === 'started' ? <span className="t-small">{ru ? 'Экзамен начался' : 'Imtihon boshlandi'}</span>
                    : left.state === 'past' ? <span className="t-small">{ru ? 'Дата прошла' : 'Sana o‘tgan'}</span>
                    : <button type="button" className="link t-small" onClick={() => onNavigate('profile')}>{ru ? 'Указать дату' : 'Sanani kiriting'}</button>}
                </dd>
              </div>
            </dl>
          </section>

          {recentActivity.length > 1 && (
            <section className="section" aria-labelledby="recent-title">
              <h2 id="recent-title">{ru ? 'Последние тесты' : 'So‘nggi testlar'}</h2>
              <div className="table-wrap">
                <table className="table table--stack">
                  <thead><tr><th scope="col">{ru ? 'Тест' : 'Test'}</th><th scope="col">{ru ? 'Когда' : 'Qachon'}</th><th scope="col" className="num">{ru ? 'Балл' : 'Ball'}</th></tr></thead>
                  <tbody>
                    {recentActivity.map((item) => (
                      <tr key={item.id}>
                        <td data-label={ru ? 'Тест' : 'Test'}>{item.title}</td>
                        <td data-label={ru ? 'Когда' : 'Qachon'} className="t-muted">{getTimeAgo(item.time)}</td>
                        <td data-label={ru ? 'Балл' : 'Ball'} className="num">{item.score ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="section grid-2" aria-label={ru ? 'Быстрые действия' : 'Tezkor amallar'}>
            <button type="button" className="dash-link panel" onClick={() => onNavigate('custom-test')}>
              <ListChecks size={20} aria-hidden="true" />
              <span className="stack stack-sm"><span className="t-strong">{ru ? 'Свой тест' : 'O‘z testingiz'}</span><span className="t-small t-muted">{ru ? 'Выберите предмет и число вопросов.' : 'Fan va savollar sonini tanlang.'}</span></span>
            </button>
            <button type="button" className="dash-link panel" onClick={() => onNavigate('ai-tutor')}>
              <Bot size={20} aria-hidden="true" />
              <span className="stack stack-sm"><span className="t-strong">{ru ? 'ИИ-наставник' : 'AI ustoz'}</span><span className="t-small t-muted">{ru ? 'Спросите о любом вопросе из теста.' : 'Testdagi istalgan savol bo‘yicha so‘rang.'}</span></span>
            </button>
          </section>
        </>
      )}
    </div>
  );
}
