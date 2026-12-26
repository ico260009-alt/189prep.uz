import React, { useState, useEffect } from 'react';
import { PlayCircle, Clock, BookOpen, Lock, Star, FileCheck, Users } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';
import { isSubscriptionActive } from '../../../lib/entitlements';
import { formatDayTime } from '../../../lib/format';
import ALevelConfigModal from './ALevelConfigModal';
import CertificateModal from '../../../components/exam/CertificateModal';

export default function MocksView({ lang, user, onStartExam, onNavigate }) {
  const isUz = lang === 'uz';
  const [mockExams, setMockExams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isALevelModalOpen, setIsALevelModalOpen] = useState(false);
  const [filter, setFilter] = useState('all'); // all, pro, free, solved
  const [solvedTests, setSolvedTests] = useState(() => new Map());
  const [failed, setFailed] = useState(false);
  const [historyFailed, setHistoryFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  
  const [certModalOpen, setCertModalOpen] = useState(false);
  const [certData, setCertData] = useState(null);
  const [isCertLoading, setIsCertLoading] = useState(false);

  const calculateGrade = (earnedBall, maxBall) => {
    const ballPercent = Math.round((earnedBall / maxBall) * 100) || 0;
    if (ballPercent >= 93) return 'A+';
    if (ballPercent >= 86) return 'A';
    if (ballPercent >= 80) return 'B+';
    if (ballPercent >= 73) return 'B';
    if (ballPercent >= 66) return 'C+';
    if (ballPercent >= 61) return 'C';
    return 'Fail';
  };

  const handleViewCert = async (exam, score) => {
    setIsCertLoading(true);
    try {
      let maxBall = exam.question_count;
      // Stored Milliy scores are raw points (test_sessions.score), not the 75-point
      // estimate, and the paper's maximum points are not known here. Show them as raw
      // points with no grade rather than presenting them as "x / 75".
      const rawOnly = exam.exam_system === 'milliy_sertifikat';
      if (exam.exam_system === 'dtm') {
        maxBall = 189;
      }

      const grade = rawOnly ? '-' : calculateGrade(score, maxBall);

      setCertData({
        result: {
          subject: { name: exam.subject, system: exam.exam_system },
          earnedBall: score,
          maxBall: rawOnly ? null : maxBall,
          rawOnly
        },
        user,
        grade
      });
      setCertModalOpen(true);
    } catch (e) {
      console.error(e);
    } finally {
      setIsCertLoading(false);
    }
  };

  useEffect(() => {
    async function fetchTests() {
      try {
        const { data, error } = await supabase.from('mock_tests').select('*').neq('is_hidden', true).order('created_at', { ascending: false });
        if (error) throw error;
        // How many people took each test (migration 016). Not shown when it is not known.
        const { data: counts, error: countsError } = await supabase.rpc('get_test_participant_counts');
        if (countsError) console.warn('Participant counts are not available:', countsError.message);
        else {
          const countsMap = new Map((counts || []).map(c => [c.test_id, c.unique_users_count]));
          data.forEach(d => { d.unique_users_count = countsMap.get(d.id) || 0; });
        }
        setMockExams(data);
        setFailed(false);

        if (user) {
          const { data: sessions, error: sessionsError } = await supabase.from('test_sessions').select('test_id, score, completed_at').eq('user_id', user.id).eq('status', 'completed').is('learning_kind', null).order('score', { ascending: false });
          setHistoryFailed(!!sessionsError);
          if (sessions) {
            const solvedMap = new Map();
            sessions.forEach(s => {
              if (!solvedMap.has(s.test_id)) {
                solvedMap.set(s.test_id, s.score);
              }
            });
            setSolvedTests(solvedMap);
          }
        }
      } catch (err) {
        console.error(err);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    }
    fetchTests();
  }, [user, attempt]);

  const displayExams = React.useMemo(() => {
    let list = mockExams.filter(e => e.exam_system !== 'alevel');
    
    // Add A-Level virtual card if any alevel exams exist
    const hasALevel = mockExams.some(e => e.exam_system === 'alevel');
    if (hasALevel) {
      list.unshift({
        id: 'alevel-virtual',
        title: 'A-Level Mathematics (9709)',
        subject: 'CAMBRIDGE',
        is_premium: false,
        duration_minutes: 195,
      });
    }

    return list.filter(e => {
      if (filter === 'pro') return e.is_premium;
      if (filter === 'free') return !e.is_premium;
      if (filter === 'solved') return solvedTests.has(e.id);
      return true;
    });
  }, [mockExams, filter, solvedTests]);

  const filters = [
    ['all', isUz ? 'Hammasi' : 'Все'],
    ['free', isUz ? 'Bepul' : 'Бесплатные'],
    ['pro', 'Pro'],
    ['solved', isUz ? 'Ishlanganlar' : 'Пройденные'],
  ];
  const fmtWhen = (d) => formatDayTime(d, lang);
  const hasPremium = isSubscriptionActive(user, new Date());

  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{isUz ? 'Mock testlar' : 'Пробные тесты'}</h1>
          <p>{isUz ? 'Imtihon formatida, taymer bilan. Natija va izohlar topshirgandan keyin chiqadi.' : 'В формате экзамена, с таймером. Результат и разбор после сдачи.'}</p>
        </div>
        <div className="groove" role="group" aria-label={isUz ? 'Saralash' : 'Фильтр'}>
          {filters.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
          ))}
        </div>
      </header>

      <ALevelConfigModal
        isOpen={isALevelModalOpen}
        onClose={() => setIsALevelModalOpen(false)}
        onStart={(config) => onStartExam(config)}
        availablePapers={mockExams.filter(e => e.exam_system === 'alevel')}
        isUz={isUz}
      />

      {loading ? (
        <LoadingState label={isUz ? 'Testlar yuklanmoqda…' : 'Загрузка тестов…'} />
      ) : (failed && mockExams.length === 0) || (filter === 'solved' && historyFailed) ? (
        <ErrorState
          title={isUz ? 'Testlarni yuklab bo‘lmadi' : 'Не удалось загрузить тесты'}
          body={isUz ? 'Internetni tekshirib, qayta urinib ko‘ring.' : 'Проверьте интернет и попробуйте ещё раз.'}
          onRetry={() => { setLoading(true); setAttempt((n) => n + 1); }}
          retryLabel={isUz ? 'Qayta urinish' : 'Повторить'}
        />
      ) : displayExams.length === 0 ? (
        <EmptyState
          title={filter === 'solved' ? (isUz ? 'Hali ishlangan test yo‘q' : 'Пройденных тестов пока нет') : (isUz ? 'Bu bo‘limda test yo‘q' : 'В этом разделе тестов нет')}
          body={filter !== 'all' ? (isUz ? 'Boshqa filtrni tanlang.' : 'Выберите другой фильтр.') : (isUz ? 'Yangi testlar qo‘shilganda shu yerda chiqadi.' : 'Новые тесты появятся здесь.')}
          action={filter !== 'all' ? <button type="button" className="btn" onClick={() => setFilter('all')}>{isUz ? 'Hammasini ko‘rsatish' : 'Показать все'}</button> : null}
        />
      ) : (
        <ul className="mock-grid list-plain">
          {displayExams.map(exam => {
            const now = new Date();
            const from = exam.available_from ? new Date(exam.available_from) : null;
            const until = exam.available_until ? new Date(exam.available_until) : null;
            const notYet = from && now < from;
            const closed = until && now > until;
            const isTimeLocked = notYet || closed;
            const isPremiumLocked = exam.is_premium && !hasPremium;
            const solved = solvedTests.has(exam.id);
            const best = solvedTests.get(exam.id);
            const isMilliy = exam.exam_system === 'milliy_sertifikat';

            return (
              <li key={exam.id} className="mock-card panel" data-locked={isTimeLocked || undefined}>
                <div className="cluster">
                  <span className="tag">{exam.subject}</span>
                  {exam.is_premium && <span className="tag tag--ink">Pro</span>}
                  {notYet && <span className="tag"><Lock size={12} aria-hidden="true" /> {isUz ? `${fmtWhen(from)} da ochiladi` : `Откроется ${fmtWhen(from)}`}</span>}
                  {closed && <span className="tag"><Lock size={12} aria-hidden="true" /> {isUz ? 'Yopilgan' : 'Закрыт'}</span>}
                </div>
                <h2 className="t-title t-strong">{exam.title}</h2>
                <dl className="mock-card__meta t-small">
                  <div><dt className="visually-hidden">{isUz ? 'Vaqt' : 'Время'}</dt><dd><Clock size={14} aria-hidden="true" /> {exam.duration_minutes} {isUz ? 'daqiqa' : 'мин'}</dd></div>
                  {exam.question_count > 0 && <div><dt className="visually-hidden">{isUz ? 'Savollar' : 'Вопросы'}</dt><dd><BookOpen size={14} aria-hidden="true" /> {exam.question_count} {isUz ? 'savol' : 'вопр.'}</dd></div>}
                  {exam.unique_users_count !== undefined && <div><dt className="visually-hidden">{isUz ? 'Ishlaganlar' : 'Прошли'}</dt><dd><Users size={14} aria-hidden="true" /> {exam.unique_users_count} {isUz ? 'kishi ishlagan' : 'прошли'}</dd></div>}
                </dl>

                {solved && (
                  <p className="mock-card__best t-small">
                    {isUz ? 'Eng yaxshi natijangiz' : 'Ваш лучший результат'}:{' '}
                    <span className="fig t-strong">{best}</span>
                    {exam.exam_system === 'dtm' ? ' / 189' : ''} {isMilliy ? (isUz ? 'xom ball' : 'первичных баллов') : (isUz ? 'ball' : 'балл')}
                  </p>
                )}

                <div className="mock-card__actions">
                  <button
                    type="button"
                    className={`btn btn--block ${isPremiumLocked ? '' : 'btn--primary'}`}
                    onClick={() => {
                      if (isPremiumLocked) onNavigate('pricing');
                      else if (exam.id === 'alevel-virtual') setIsALevelModalOpen(true);
                      else onStartExam(exam.id);
                    }}
                    disabled={isTimeLocked}
                  >
                    {isTimeLocked ? <Lock size={16} aria-hidden="true" /> : (isPremiumLocked ? <Star size={16} aria-hidden="true" /> : <PlayCircle size={16} aria-hidden="true" />)}
                    <span>
                      {isTimeLocked
                        ? (isUz ? 'Hozir ochiq emas' : 'Сейчас закрыт')
                        : isPremiumLocked
                          ? (isUz ? 'Pro bilan ochiladi' : 'Доступно с Pro')
                          : solved ? (isUz ? 'Qayta ishlash' : 'Пройти снова') : (isUz ? 'Testni boshlash' : 'Начать тест')}
                    </span>
                  </button>
                  {solved && isMilliy && (
                    <button type="button" className="btn btn--ghost btn--block" onClick={() => handleViewCert(exam, best)} disabled={isCertLoading}>
                      <FileCheck size={16} aria-hidden="true" /> {isUz ? 'Natija varag‘i' : 'Лист результата'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {certModalOpen && certData && (
        <CertificateModal
          isOpen={certModalOpen}
          onClose={() => setCertModalOpen(false)}
          result={certData.result}
          user={certData.user}
          grade={certData.grade}
          lang={lang}
        />
      )}
    </div>
  );
}
