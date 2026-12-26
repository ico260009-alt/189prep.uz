import React, { useState, useEffect, lazy, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, FileText, TrendingUp, Bot, User, LogOut, Menu, X,
  ShieldAlert, Bookmark, Edit3, CreditCard, RotateCcw,
  ListChecks, PencilLine, CalendarDays,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import Wordmark from '../../components/ui/Wordmark';
import LangSwitch from '../../components/ui/LangSwitch';
import { LoadingState } from '../../components/ui/States';

// Each view loads on first visit: the dashboard does not pay for the charts of Progress.
const DashboardView = lazy(() => import('./views/DashboardView'));
const ProfileView = lazy(() => import('./views/ProfileView'));
const PricingView = lazy(() => import('./views/PricingView'));
const MocksView = lazy(() => import('./views/MocksView'));
const ProgressView = lazy(() => import('./views/ProgressView'));
const AiTutorView = lazy(() => import('./views/AiTutorView'));
const CustomTestSetupView = lazy(() => import('./views/CustomTestSetupView'));
const MistakesView = lazy(() => import('./views/MistakesView'));
const BookmarksView = lazy(() => import('./views/BookmarksView'));
const EssayReviewView = lazy(() => import('./views/EssayReviewView'));
const ResultsView = lazy(() => import('./views/ResultsView'));
const PracticeHubView = lazy(() => import('./views/PracticeHubView'));
const PlanView = lazy(() => import('./views/PlanView'));
const PointsView = lazy(() => import('./views/PointsView'));

// Screens without their own item in the menu: which item is highlighted.
const PARENT_TAB = { points: 'progress', 'custom-test': 'practice' };

export default function WorkspaceLayout({ user, lang, setLang, onLogout, isAdmin, onEnterAdmin, onStartExam, onStartCustomExam, onProfileUpdated, initialView }) {
  const navigate = useNavigate();
  const goTo = (tab) => navigate(`/${tab}`);
  // activeView is derived from the URL (initialView prop).
  const activeView = initialView || 'dashboard';
  const [menuOpen, setMenuOpen] = useState(false);
  const [stats, setStats] = useState({ streak: 0, avgScore: 0, totalTests: 0 });
  const ru = lang === 'ru';

  useEffect(() => {
    if (!user) return;
    async function fetchStats() {
      try {
        const { data: completed } = await supabase
          .from('test_sessions')
          .select('score, completed_at, learning_kind')
          .eq('user_id', user.id)
          .eq('status', 'completed')
          .order('completed_at', { ascending: false });

        let avgScore = 0;
        let streak = 0;
        // Practice counts as a day of study, but its result is not an exam score.
        const sessions = completed || [];
        const exams = sessions.filter((s) => !s.learning_kind);
        if (exams.length > 0) avgScore = Math.round(exams.reduce((sum, s) => sum + (s.score || 0), 0) / exams.length);

        if (sessions.length > 0) {

          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const sessionDates = [...new Set(sessions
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
              streak = 1;
              for (let i = 1; i < sessionDates.length; i++) {
                if (sessionDates[i - 1] - sessionDates[i] === oneDayMs) {
                  streak++;
                } else {
                  break;
                }
              }
            }
          }
        }
        setStats({ streak, avgScore, totalTests: exams.length });
      } catch (err) {
        console.error('Error fetching layout stats:', err);
      }
    }
    fetchStats();
  }, [user]);

  // The old dark theme is retired: clear a class a previous visit may have left.
  useEffect(() => { document.documentElement.classList.remove('dark'); }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
      onLogout();
    } catch (err) {
      console.error('Error logging out:', err);
      // Fallback local logout
      onLogout();
    }
  };

  const study = [
    { id: 'dashboard', icon: LayoutDashboard, uz: 'Bosh sahifa', ru: 'Главная' },
    { id: 'practice', icon: PencilLine, uz: 'Mashq', ru: 'Практика' },
    { id: 'mocks', icon: FileText, uz: 'Mock testlar', ru: 'Пробные тесты' },
    { id: 'plan', icon: CalendarDays, uz: 'Shaxsiy reja', ru: 'Личный план' },
    { id: 'mistakes', icon: RotateCcw, uz: 'Xatolar', ru: 'Ошибки' },
    { id: 'bookmarks', icon: Bookmark, uz: 'Saqlanganlar', ru: 'Закладки' },
    { id: 'results', icon: ListChecks, uz: 'Natijalarim', ru: 'Мои результаты' },
    { id: 'progress', icon: TrendingUp, uz: 'Tahlil', ru: 'Аналитика' },
  ];
  const ai = [
    { id: 'ai-tutor', icon: Bot, uz: 'AI ustoz', ru: 'ИИ-наставник' },
    { id: 'essay-review', icon: Edit3, uz: 'Esse tekshiruvi', ru: 'Проверка эссе' },
  ];
  const account = [
    { id: 'pricing', icon: CreditCard, uz: 'Obuna', ru: 'Подписка' },
    { id: 'profile', icon: User, uz: 'Profil', ru: 'Профиль' },
  ];
  const go = (id) => { navigate(`/${id}`); setMenuOpen(false); };
  const item = (it) => (
    <button key={it.id} type="button" className="nav-item" aria-current={activeView === it.id || PARENT_TAB[activeView] === it.id ? 'page' : undefined} onClick={() => go(it.id)}>
      <it.icon size={18} aria-hidden="true" /> <span>{ru ? it.ru : it.uz}</span>
    </button>
  );

  const renderActiveView = () => {
    switch (activeView) {
      case 'dashboard':
        return <DashboardView lang={lang} user={user} onStartExam={onStartExam} onNavigate={goTo} stats={stats} />;
      case 'mocks':
        return <MocksView lang={lang} user={user} onStartExam={onStartExam} onNavigate={goTo} />;
      case 'practice':
        return <PracticeHubView lang={lang} user={user} onNavigate={goTo} />;
      case 'plan':
        return <PlanView lang={lang} user={user} onStartExam={onStartExam} onNavigate={goTo} />;
      case 'points':
        return <PointsView lang={lang} user={user} onNavigate={goTo} />;
      case 'custom-test':
        return <CustomTestSetupView lang={lang} onStartCustomTest={onStartCustomExam} />;
      case 'mistakes':
        return <MistakesView lang={lang} onNavigate={goTo} />;
      case 'bookmarks':
        return <BookmarksView lang={lang} onNavigate={goTo} />;
      case 'results':
        return <ResultsView lang={lang} user={user} onStartExam={onStartExam} />;
      case 'progress':
        return <ProgressView lang={lang} stats={stats} user={user} onNavigate={goTo} />;
      case 'ai-tutor':
        return <AiTutorView lang={lang} user={user} stats={stats} onNavigate={goTo} />;
      case 'essay-review':
        return <EssayReviewView lang={lang} user={user} onNavigate={goTo} />;
      case 'pricing':
        return <PricingView lang={lang} user={user} />;
      case 'profile':
        return <ProfileView lang={lang} user={user} isAdmin={isAdmin} onProfileUpdated={onProfileUpdated} />;
      default:
        return <DashboardView lang={lang} user={user} onStartExam={onStartExam} onNavigate={goTo} stats={stats} />;
    }
  };

  return (
    <div className="shell">
      <div className="shell__topbar">
        <Wordmark onClick={() => go('dashboard')} />
        <button type="button" className="btn btn--icon btn--ghost" aria-expanded={menuOpen} aria-controls="workspace-nav" aria-label={ru ? 'Меню' : 'Menyu'} onClick={() => setMenuOpen((v) => !v)}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      <aside id="workspace-nav" className="shell__sidebar" data-open={menuOpen}>
        <Wordmark onClick={() => go('dashboard')} />
        <nav className="shell__nav" aria-label={ru ? 'Разделы' : 'Bo‘limlar'}>
          {study.map(item)}
          <span className="shell__nav-label">{ru ? 'ИИ' : 'AI'}</span>
          {ai.map(item)}
          <span className="shell__nav-label">{ru ? 'Аккаунт' : 'Hisob'}</span>
          {account.map(item)}
          {isAdmin && (
            <button type="button" className="nav-item" onClick={onEnterAdmin}>
              <ShieldAlert size={18} aria-hidden="true" /> <span>{ru ? 'Админ-панель' : 'Admin panel'}</span>
            </button>
          )}
        </nav>
        <div className="shell__foot stack">
          <LangSwitch lang={lang} setLang={setLang} />
          <button type="button" className="nav-item" onClick={handleLogout}>
            <LogOut size={18} aria-hidden="true" /> <span>{ru ? 'Выйти' : 'Chiqish'}</span>
          </button>
        </div>
      </aside>
      {menuOpen && <div className="shell__scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <main className="shell__main">
        <div className="shell__content">
          {user?.is_suspended && (
            <div className="notice notice--error" role="alert">
              <p>
                {ru ? 'Ваш аккаунт заблокирован: тесты и ИИ-разделы недоступны. Если это ошибка, напишите нам в Telegram: ' : 'Hisobingiz bloklangan: testlar va AI bo‘limlari ishlamaydi. Bu xato bo‘lsa, Telegram orqali yozing: '}
                <a className="link" href="https://t.me/maxmuraliyev" target="_blank" rel="noopener noreferrer">@maxmuraliyev</a>
              </p>
            </div>
          )}
          <Suspense fallback={<LoadingState label={ru ? "Загрузка…" : "Yuklanmoqda…"} />}>
            {renderActiveView()}
          </Suspense>
        </div>
      </main>
    </div>
  );
}
