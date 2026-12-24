import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import Navbar from './components/layout/Navbar';
import LandingPage from './pages/LandingPage/LandingPage';
import Footer from './components/layout/Footer';
import { LoadingState } from './components/ui/States';

// The landing page ships in the entry chunk; every other screen loads on demand.
const AuthPage = lazy(() => import('./pages/AuthPage/AuthPage'));
const ResetPasswordView = lazy(() => import('./pages/AuthPage/ResetPasswordView'));
const RegisterPage = lazy(() => import('./pages/AuthPage/RegisterPage'));
const WorkspaceLayout = lazy(() => import('./pages/Workspace/WorkspaceLayout'));
const AdminLayout = lazy(() => import('./pages/Admin/AdminLayout'));
const ExamLayout = lazy(() => import('./pages/ExamArena/ExamLayout'));
const PracticeLayout = lazy(() => import('./pages/PracticeArena/PracticeLayout'));
const LegalPage = lazy(() => import('./pages/LegalPage/LegalPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const ScoreReportModal = lazy(() => import('./components/exam/ScoreReportModal'));
const ExamReviewPage = lazy(() => import('./pages/ExamArena/ExamReviewPage'));
import { supabase } from './lib/supabase';
import { readLang } from './lib/i18n';
import { buildPresenceKey, buildPresencePayload, startPresenceHeartbeat } from './lib/presence';
import { safeInternalPath } from '../shared/authValidation.js';

// ─── SessionStorage helpers (survives refresh, cleared when tab closes) ────────

const SESSION_EXAM_CONFIG_KEY = 'session_examConfig';
const SESSION_EXAM_RESULT_KEY = 'session_examResult';

function ssGet(key) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function ssSet(key, value) {
  try {
    if (value == null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch { /* quota — silently ignore */ }
}

function ssClear(...keys) {
  keys.forEach(k => { try { sessionStorage.removeItem(k); } catch {} });
}

/**
 * Clears all ExamLayout localStorage caches (exam_result:* and exam_progress:*)
 * so a freshly-started exam never picks up a stale result from a previous run.
 */
function clearAllExamLocalCaches() {
  try {
    Object.keys(localStorage)
      .filter(k => k.startsWith('exam_result:') || k.startsWith('exam_progress:'))
      .forEach(k => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

// ─── Route Guards ─────────────────────────────────────────────────────────────

// True from "Sign out" until the next sign-in. The page being left redirects at the same time
// as handleLogout; both must lead to the landing page, and the next person to sign in must
// not be sent to the section the previous one was in.
let signedOutByUser = false;

function SignInRedirect({ from }) {
  return signedOutByUser ? <Navigate to="/" replace /> : <Navigate to="/login" state={{ from }} replace />;
}

/** Redirects to /login if not authenticated (saves the intended path for redirect-back) */
function PrivateRoute({ user, isInitializing, children }) {
  const location = useLocation();
  if (isInitializing) return <div className="page-state" aria-busy="true" />;
  if (!user) return <SignInRedirect from={location} />;
  return children;
}

/** Redirects non-admins to 404 */
function AdminRoute({ user, isAdmin, isInitializing, children }) {
  const location = useLocation();
  if (isInitializing) return <div className="page-state" aria-busy="true" />;
  if (!user) return <SignInRedirect from={location} />;
  if (!isAdmin) return <Navigate to="/404" replace />;
  return children;
}

/**
 * /exam guard — reads examConfig directly from sessionStorage (synchronously)
 * so it always sees the freshest value, even if React state hasn't flushed yet.
 *
 * /exam is visible in the URL during an active exam so the user can see it,
 * but the URL is NOT directly enterable to start a new exam:
 *   - logged-in visitors (no active exam config)  → /mocks
 *   - unauthenticated                             → /login
 * On a refresh the examConfig is restored from sessionStorage so the exam
 * continues from where the user left off.
 */
function ExamRoute({ user, isInitializing, children }) {
  const location = useLocation();
  // Read from sessionStorage directly — React state may not have flushed yet
  // when this component first renders after navigate('/exam') is called.
  const examConfig = ssGet(SESSION_EXAM_CONFIG_KEY);
  if (isInitializing) return <div className="page-state" aria-busy="true" />;
  if (!user) return <SignInRedirect from={location} />;
  if (!examConfig) return <Navigate to="/mocks" replace />;
  return children;
}

/**
 * /exam/results — protected by auth + a valid result in sessionStorage.
 * Logged-in users with no result (no active result, direct link) → /mocks.
 * Unauthenticated → /login.
 */
function ExamResultsRoute({ user, isInitializing, children }) {
  const location = useLocation();
  const hasResult = !!ssGet(SESSION_EXAM_RESULT_KEY);
  if (isInitializing) return <div className="page-state" aria-busy="true" />;
  if (!user) return <SignInRedirect from={location} />;
  // "Take it again" has already replaced the result with the new exam.
  if (!hasResult) return <Navigate to={ssGet(SESSION_EXAM_CONFIG_KEY) ? '/exam' : '/mocks'} replace />;
  return children;
}

/** Redirects already-authenticated users away from /login */
function GuestRoute({ user, isInitializing, children }) {
  const location = useLocation();
  if (isInitializing) return <div className="page-state" aria-busy="true" />;
  // Back to the page the visitor asked for before signing in. Only an internal path is
  // ever followed (never a URL from the address bar or state).
  if (user) return <Navigate to={safeInternalPath(location.state?.from?.pathname, '/dashboard')} replace />;
  return children;
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const navigate = useNavigate();

  const [lang, setLang] = useState(() => {
    try { return readLang(localStorage.getItem('app_lang')); } catch { return 'uz'; }
  });
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isRecoveryMode, setIsRecoveryMode] = useState(false);

  // Exam / Practice state — restored from sessionStorage on refresh
  const [examConfig, setExamConfig] = useState(() => ssGet(SESSION_EXAM_CONFIG_KEY));
  const [practiceConfig, setPracticeConfig] = useState(null);

  // Keep sessionStorage in sync with examConfig state
  useEffect(() => {
    ssSet(SESSION_EXAM_CONFIG_KEY, examConfig);
  }, [examConfig]);

  // Persist lang preference
  useEffect(() => { try { localStorage.setItem('app_lang', JSON.stringify(lang)); } catch { /* storage blocked */ } }, [lang]);

  // ── Auth helpers ─────────────────────────────────────────────────────────────

  const profileRef = useRef(null);
  const fetchProfile = async (userId) => {
    if (!userId) return { isAdmin: false, profile: null };
    const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single();
    if (error) {
      // Keep what is already known: a failed re-read must not turn a Pro user into a free one.
      console.error('Profile could not be loaded:', error);
      const known = profileRef.current;
      if (known?.id === userId) return { isAdmin: known.role === 'admin', profile: known };
    } else profileRef.current = data;
    return { isAdmin: data?.role === 'admin', profile: data };
  };

  const mergeUserWithProfile = (authUser, profile) => {
    if (!authUser) return null;
    return {
      ...authUser,
      full_name: profile?.full_name || null,
      phone: profile?.phone || null,
      subscription_until: profile?.subscription_until || null,
      subscription_tier: profile?.subscription_tier || 'free',
      is_suspended: !!profile?.is_suspended,
      target_score: profile?.target_score || null,
      target_university: profile?.target_university || null,
    };
  };

  // ── Auth setup ───────────────────────────────────────────────────────────────

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session?.user) {
        const { isAdmin: adminStatus, profile } = await fetchProfile(session.user.id);
        setUser(mergeUserWithProfile(session.user, profile));
        setIsAdmin(adminStatus);
      } else {
        setUser(null);
      }
      setIsInitializing(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryMode(true);
        navigate('/reset-password', { replace: true });
      }

      if (session?.user) {
        if (event === 'SIGNED_IN') signedOutByUser = false;
        const { isAdmin: adminStatus, profile } = await fetchProfile(session.user.id);
        setUser(mergeUserWithProfile(session.user, profile));
        setIsAdmin(adminStatus);

        if (event === 'SIGNED_IN') {
           fetch('/api/auth/log', {
             method: 'POST',
             headers: {
               'Authorization': `Bearer ${session.access_token}`,
               'Content-Type': 'application/json'
             }
           }).catch(console.error);
        }
      } else {
        setUser(null);
        setIsAdmin(false);
        setExamConfig(null);
        setPracticeConfig(null);
        ssClear(SESSION_EXAM_CONFIG_KEY, SESSION_EXAM_RESULT_KEY);
      }
      setIsInitializing(false);
    });

    // Online presence tracking (see src/lib/presence.js).
    // `global_online` is a PUBLIC realtime channel: anyone holding the publishable key can
    // join it and read every payload. It is only used to count visitors, with an anonymous
    // key and a timestamp. Who is online is recorded by an admin-only heartbeat instead.
    let globalChannel;
    let presenceCancelled = false;
    const stopHeartbeat = startPresenceHeartbeat(supabase);
    supabase.auth.getSession().then(() => {
      // React StrictMode runs this effect twice in development; if the first run was
      // already cleaned up, don't subscribe (re-using the channel name after subscribe()
      // threw "cannot add presence callbacks ... after subscribe()" on every load).
      if (presenceCancelled) return;
      const presenceKey = buildPresenceKey();
      globalChannel = supabase.channel('global_online', {
        config: { presence: { key: presenceKey } },
      });

      const updatePresence = () => {
        const state = globalChannel.presenceState();
        let count = 0;
        const users = [];
        for (const id in state) {
          count += state[id].length;
          state[id].forEach(p => {
             if (p.online_at) users.push(p);
          });
        }
        window.currentOnlineUsers = count;
        window.dispatchEvent(new CustomEvent('onlineUsersChanged', { detail: count }));
        window.dispatchEvent(new CustomEvent('onlineUsersDataChanged', { detail: users }));
      };

      globalChannel
        .on('presence', { event: 'sync' }, updatePresence)
        .on('presence', { event: 'join' }, updatePresence)
        .on('presence', { event: 'leave' }, updatePresence)
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            await globalChannel.track(buildPresencePayload());
          }
        });
    });

    return () => {
      subscription.unsubscribe();
      presenceCancelled = true;
      stopHeartbeat();
      if (globalChannel) supabase.removeChannel(globalChannel);
    };
  }, []);

  // ── Action handlers ───────────────────────────────────────────────────────────

  const handleLogout = async () => {
    signedOutByUser = true;
    await supabase.auth.signOut();
    setUser(null);
    setExamConfig(null);
    setPracticeConfig(null);
    ssClear(SESSION_EXAM_CONFIG_KEY, SESSION_EXAM_RESULT_KEY);
    navigate('/', { replace: true });
  };

  // Keeps the signed-in user's display fields (name in the sidebar/greeting, exam date for
  // the dashboard countdown) in sync after Profile saves.
  const handleProfileUpdated = (fields) => {
    setUser(prev => (prev ? { ...prev, ...fields } : prev));
  };

  // Signed in: the plan and the name come from the profile, so it is read before the
  // workspace opens. GuestRoute then leaves the login page.
  const handleAuthSuccess = async (authUser) => {
    const { isAdmin: adminStatus, profile } = await fetchProfile(authUser.id);
    setIsAdmin(adminStatus);
    setUser(mergeUserWithProfile(authUser, profile));
  };

  const handleStartExam = (testIdOrConfig) => {
    // Clear stale sessionStorage result AND all localStorage exam caches so
    // ExamLayout doesn't find an old cached result and jump straight to /exam/results.
    ssClear(SESSION_EXAM_RESULT_KEY);
    clearAllExamLocalCaches();
    const config = (typeof testIdOrConfig === 'object' && testIdOrConfig.isALevel)
      ? { customConfig: testIdOrConfig, testId: null }
      : { testId: testIdOrConfig, customConfig: null };
    // Write to sessionStorage SYNCHRONOUSLY before navigate so ExamRoute
    // sees the value on the very first render (React state flush may lag behind).
    ssSet(SESSION_EXAM_CONFIG_KEY, config);
    setExamConfig(config);
    navigate('/exam');
  };

  const handleStartCustomExam = (config) => {
    ssClear(SESSION_EXAM_RESULT_KEY);
    clearAllExamLocalCaches();
    const examCfg = { customConfig: config, testId: null };
    ssSet(SESSION_EXAM_CONFIG_KEY, examCfg);
    setExamConfig(examCfg);
    navigate('/exam');
  };

  const handleStartMistakeRetry = (ids) => {
    setPracticeConfig({ retryIds: ids });
    navigate('/practice');
  };

  /**
   * Called by ExamLayout when the exam is finished and a result is ready.
   * Saves result to sessionStorage (survives refresh) and navigates to /exam/results.
   */
  const handleExamComplete = (resultObj) => {
    // The finished test is remembered, so "take it again" can start the same one.
    ssSet(SESSION_EXAM_RESULT_KEY, { ...resultObj, examConfig: ssGet(SESSION_EXAM_CONFIG_KEY) });
    // Clear the exam config — the exam is over
    setExamConfig(null);
    navigate('/exam/results', { replace: true });
  };

  const handleExitResults = (to) => {
    ssClear(SESSION_EXAM_RESULT_KEY, SESSION_EXAM_CONFIG_KEY);
    setExamConfig(null);
    navigate(to, { replace: true });
  };

  const handleRetake = () => {
    const cfg = ssGet(SESSION_EXAM_RESULT_KEY)?.examConfig;
    if (cfg?.testId) handleStartExam(cfg.testId);
    else if (cfg?.customConfig?.isALevel) handleStartExam(cfg.customConfig);
    else if (cfg?.customConfig) handleStartCustomExam(cfg.customConfig);
    else handleExitResults('/mocks');
  };

  const handleExitExam = () => {
    ssClear(SESSION_EXAM_CONFIG_KEY);
    setExamConfig(null);
    navigate('/mocks', { replace: true });
  };

  const handleExitPractice = () => {
    setPracticeConfig(null);
    navigate('/dashboard', { replace: true });
  };

  if (isRecoveryMode) {
    return <ResetPasswordView lang={lang} onComplete={() => { setIsRecoveryMode(false); navigate('/dashboard', { replace: true }); }} />;
  }

  // ── Routes ────────────────────────────────────────────────────────────────────

  return (
    <Suspense fallback={<div className="page-state"><LoadingState label={lang === 'ru' ? 'Загрузка…' : undefined} /></div>}>
    <Routes>
      {/* ── Public ─────────────────────────────────────── */}
      <Route
        path="/"
        element={
          isInitializing
            ? <div className="page-state" aria-busy="true" />
            : user
              ? <Navigate to="/dashboard" replace />
              : (
                <div className="site">
                  <div>
                    <Navbar lang={lang} setLang={setLang} onStartTest={() => navigate('/login')} />
                    <main>
                      <LandingPage lang={lang} onStartTest={() => navigate('/login')} />
                    </main>
                  </div>
                  <Footer lang={lang} onOpenLegal={(type) => navigate(`/legal/${type}`)} />
                </div>
              )
        }
      />

      <Route
        path="/login"
        element={
          <GuestRoute user={user} isInitializing={isInitializing}>
            <AuthPage
              lang={lang}
              setLang={setLang}
              onAuthSuccess={handleAuthSuccess}
              onBackToHome={() => navigate('/')}
            />
          </GuestRoute>
        }
      />

      <Route
        path="/register"
        element={
          <GuestRoute user={user} isInitializing={isInitializing}>
            <RegisterPage lang={lang} setLang={setLang} onBackToHome={() => navigate('/')} />
          </GuestRoute>
        }
      />

      <Route
        path="/reset-password"
        element={
          <ResetPasswordView
            lang={lang}
            onComplete={() => navigate('/dashboard', { replace: true })}
          />
        }
      />

      <Route
        path="/legal/:type"
        element={<LegalPage lang={lang} onBack={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))} />}
      />

      {/* ── Protected: Workspace tabs ───────────────────── */}
      {[
        'dashboard', 'mocks', 'bookmarks', 'progress',
        'ai-tutor', 'essay-review', 'profile', 'pricing',
        'mistakes', 'custom-test', 'results',
      ].map((tab) => (
        <Route
          key={tab}
          path={`/${tab}`}
          element={
            <PrivateRoute user={user} isInitializing={isInitializing}>
              <WorkspaceLayout
                user={user}
                lang={lang}
                setLang={setLang}
                onLogout={handleLogout}
                isAdmin={isAdmin}
                onEnterAdmin={() => navigate('/admin')}
                onStartExam={handleStartExam}
                onStartMistakeRetry={handleStartMistakeRetry}
                onStartCustomExam={handleStartCustomExam}
                onProfileUpdated={handleProfileUpdated}
                initialView={tab}
              />
            </PrivateRoute>
          }
        />
      ))}

      {/* ── Protected: Active Exam ──────────────────────── */}
      <Route
        path="/exam"
        element={
          <ExamRoute user={user} isInitializing={isInitializing}>
            {/* Read config from sessionStorage directly (same source ExamRoute uses) */}
            {(() => {
              const cfg = ssGet(SESSION_EXAM_CONFIG_KEY);
              return (
                <ExamLayout
                  user={user}
                  lang={lang}
                  testId={cfg?.testId}
                  customConfig={cfg?.customConfig}
                  onExamComplete={handleExamComplete}
                  onExit={handleExitExam}
                />
              );
            })()}
          </ExamRoute>
        }
      />

      {/* ── Protected: Exam Results ─────────────────────── */}
      <Route
        path="/exam/results"
        element={
          <ExamResultsRoute user={user} isInitializing={isInitializing}>
            <ScoreReportModal
              result={ssGet(SESSION_EXAM_RESULT_KEY)}
              onRestart={handleRetake}
              onExit={() => handleExitResults('/dashboard')}
              onHistory={() => handleExitResults('/results')}
              user={user}
              lang={lang}
            />
          </ExamResultsRoute>
        }
      />

      {/* ── Protected: one stored result, any time later ── */}
      <Route
        path="/results/:sessionId"
        element={
          <PrivateRoute user={user} isInitializing={isInitializing}>
            <ExamReviewPage user={user} lang={lang} onStartExam={handleStartExam} />
          </PrivateRoute>
        }
      />

      {/* ── Protected: Practice ─────────────────────────── */}
      <Route
        path="/practice"
        element={
          <PrivateRoute user={user} isInitializing={isInitializing}>
            {practiceConfig
              ? (
                <PracticeLayout
                  user={user}
                  lang={lang}
                  config={null}
                  retryIds={practiceConfig?.retryIds}
                  onExit={handleExitPractice}
                />
              )
              : <Navigate to="/dashboard" replace />
            }
          </PrivateRoute>
        }
      />

      {/* ── Admin ───────────────────────────────────────── */}
      <Route
        path="/admin"
        element={
          <AdminRoute user={user} isAdmin={isAdmin} isInitializing={isInitializing}>
            <AdminLayout
              user={user}
              onLogout={handleLogout}
              onExitAdmin={() => navigate('/dashboard')}
            />
          </AdminRoute>
        }
      />

      {/* ── 404 ─────────────────────────────────────────── */}
      <Route path="/404" element={<NotFoundPage lang={lang} />} />
      <Route path="*" element={<Navigate to="/404" replace />} />
    </Routes>
    </Suspense>
  );
}
