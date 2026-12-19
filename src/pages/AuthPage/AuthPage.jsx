import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, CheckCircle2, MailCheck } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import TelegramLoginWidget from '../../components/auth/TelegramLoginWidget';
import { extractTelegramAuth, stripTelegramAuth } from '../../lib/telegramAuthRedirect';
import Wordmark from '../../components/ui/Wordmark';
import { TextField, PasswordField, Captcha } from './AuthFields';
import { CAPTCHA_SITE_KEY, authMessage, supabaseErrorCode } from './authMessages';
import { normalizeEmail, EMAIL_MAX } from '../../../shared/authValidation.js';
import AuthShowcase from './AuthShowcase';
import './Auth.css';

// Sign-in only needs a plausible address; the registration rules (reserved domains,
// password strength) are not applied to people who already have an account.
const looksLikeEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(v)) && normalizeEmail(v).length <= EMAIL_MAX;

export default function AuthPage({ lang = 'uz', onAuthSuccess, onBackToHome }) {
  const location = useLocation();
  const [loading, setLoading] = useState(null); // 'google', 'telegram', 'email', 'reset', 'resend' or null
  const [error, setError] = useState(null);
  const [mode, setMode] = useState('signin'); // 'signin' | 'forgot' | 'forgot_sent'
  const [email, setEmail] = useState(() => (typeof location.state?.email === 'string' ? location.state.email : ''));
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [errorCode, setErrorCode] = useState(null);
  const [info, setInfo] = useState(null);
  const [captchaToken, setCaptchaToken] = useState(null);
  const captchaRef = useRef(null);
  const verifiedReturn = new URLSearchParams(location.search).get('verified') === '1';

  const resetCaptcha = () => { setCaptchaToken(null); captchaRef.current?.reset?.(); };
  const captchaOpts = () => (captchaToken ? { captchaToken } : {});
  const needCaptcha = () => {
    if (CAPTCHA_SITE_KEY && !captchaToken) { setErrorCode('captcha_required'); return true; }
    return false;
  };

  const handleEmailSignIn = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError(null); setErrorCode(null); setInfo(null);
    const errs = {};
    if (!email.trim()) errs.email = 'email_required';
    else if (!looksLikeEmail(email)) errs.email = 'email_invalid';
    if (!password) errs.password = 'password_required';
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    if (needCaptcha()) return;

    setLoading('email');
    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: normalizeEmail(email),
        password,
        options: captchaOpts(),
      });
      if (signInError) throw signInError;
      setPassword('');
      onAuthSuccess({ ...data.user });
    } catch (err) {
      setErrorCode(supabaseErrorCode(err));
      setPassword('');
      resetCaptcha();
    } finally {
      setLoading(null);
    }
  };

  const handleResendConfirmation = async () => {
    if (loading || !looksLikeEmail(email)) return;
    if (needCaptcha()) return;
    setLoading('resend');
    try {
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: normalizeEmail(email),
        options: { emailRedirectTo: `${window.location.origin}/login?verified=1`, ...captchaOpts() },
      });
      const code = supabaseErrorCode(resendError);
      if (code === 'rate_limited' || code === 'network' || code === 'captcha_failed') { setErrorCode(code); return; }
      setErrorCode(null);
      setInfo('resent');
    } finally {
      resetCaptcha();
      setLoading(null);
    }
  };

  const handleForgot = async (e) => {
    e.preventDefault();
    if (loading) return;
    setErrorCode(null);
    if (!email.trim() || !looksLikeEmail(email)) { setFieldErrors({ email: email.trim() ? 'email_invalid' : 'email_required' }); return; }
    setFieldErrors({});
    if (needCaptcha()) return;
    setLoading('reset');
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizeEmail(email), {
        redirectTo: `${window.location.origin}/reset-password`,
        ...captchaOpts(),
      });
      // Same answer whether or not the address has an account; only errors that say
      // nothing about the address (throttling, network, CAPTCHA) are shown.
      const code = supabaseErrorCode(resetError);
      if (code === 'rate_limited' || code === 'network' || code === 'captcha_failed') { setErrorCode(code); return; }
      setMode('forgot_sent');
    } finally {
      resetCaptcha();
      setLoading(null);
    }
  };

  const switchMode = (next) => { setMode(next); setErrorCode(null); setFieldErrors({}); setInfo(null); setError(null); resetCaptcha(); };

  const handleGoogleAuth = async () => {
    setLoading('google');
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
      });
      if (error) throw error;
    } catch {
      setErrorCode('generic');
      setLoading(null);
    }
  };

  const handleTelegramAuth = async (user) => {
    setLoading('telegram');
    setError(null);
    try {
      // Send telegram user data to our backend for verification and session generation
      const res = await fetch('/api/auth/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(user)
      });

      let data = null;
      try { data = await res.json(); } catch { /* non-JSON: a proxy or platform error page */ }

      if (!res.ok || !data?.session) {
        throw Object.assign(new Error('telegram_failed'), { code: res.status === 429 ? 'rate_limited' : 'generic' });
      }

      // Set session in Supabase client
      const { error: sessionError } = await supabase.auth.setSession(data.session);

      if (sessionError) throw Object.assign(new Error('session_failed'), { code: 'generic' });

      // Successfully logged in
      onAuthSuccess({
        email: data.user.email,
        id: data.user.id
      });
    } catch (err) {
      setError(authMessage(err?.code === 'rate_limited' ? 'rate_limited' : 'generic', lang));
    } finally {
      setLoading(null);
    }
  };

  // Telegram redirect mode: the widget sends the browser back here with the signed
  // user fields in the query string. Read them once, drop them from the URL, verify.
  const telegramHandled = useRef(false);
  useEffect(() => {
    if (telegramHandled.current) return;
    const payload = extractTelegramAuth(location.search);
    if (!payload) return;
    telegramHandled.current = true;
    window.history.replaceState(window.history.state, '', location.pathname + stripTelegramAuth(location.search) + location.hash);
    handleTelegramAuth(payload);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ru = lang === 'ru';
  return (
    <div className="auth auth--split">
      <header className="auth__bar container">
        <Wordmark href="/" />
        <button type="button" className="btn btn--ghost" onClick={onBackToHome}>
          <ArrowLeft size={16} aria-hidden="true" /> {ru ? 'На главную' : 'Bosh sahifa'}
        </button>
      </header>
      <main className="auth__main">
        <div className="auth__form-col">
        <div className="auth__card panel stack stack-lg">
          {mode === 'forgot_sent' ? (
            <div className="stack stack-lg" role="status" aria-live="polite">
              <span className="auth__badge" aria-hidden="true"><MailCheck size={24} /></span>
              <div className="stack stack-sm">
                <h1 className="t-page">{ru ? 'Проверьте почту' : 'Pochtangizni tekshiring'}</h1>
                <p className="t-muted">
                  {ru ? 'Если для ' : 'Agar '}<strong className="auth__email">{normalizeEmail(email)}</strong>
                  {ru ? ' есть аккаунт, мы отправили ссылку для смены пароля. Ссылка одноразовая и действует ограниченное время.'
                    : ' manzili bilan hisob bo‘lsa, parolni yangilash havolasini yubordik. Havola bir martalik va qisqa muddat amal qiladi.'}
                </p>
              </div>
              <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => switchMode('signin')}>
                {ru ? 'Вернуться ко входу' : 'Kirishga qaytish'}
              </button>
            </div>
          ) : mode === 'forgot' ? (
            <div className="stack stack-lg">
              <div className="stack stack-sm">
                <h1 className="t-page">{ru ? 'Восстановление пароля' : 'Parolni tiklash'}</h1>
                <p className="t-muted">{ru ? 'Укажите email аккаунта — пришлём ссылку для нового пароля.' : 'Hisobingiz emailini kiriting — yangi parol uchun havola yuboramiz.'}</p>
              </div>
              <form className="stack" onSubmit={handleForgot} noValidate aria-busy={loading === 'reset'}>
                <TextField
                  id="forgot-email" type="email" inputMode="email" label="Email" autoComplete="email" autoCapitalize="none" spellCheck={false}
                  maxLength={EMAIL_MAX} value={email} onChange={(e) => setEmail(e.target.value)}
                  error={fieldErrors.email ? authMessage(fieldErrors.email, lang) : null} required
                />
                <Captcha ref={captchaRef} lang={lang} onToken={setCaptchaToken} />
                {errorCode && (
                  <div className="notice notice--error" role="alert"><AlertCircle size={18} aria-hidden="true" /><p>{authMessage(errorCode, lang)}</p></div>
                )}
                <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={loading !== null}>
                  {loading === 'reset' ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : (ru ? 'Отправить ссылку' : 'Havola yuborish')}
                </button>
              </form>
              <button type="button" className="link auth__switch" onClick={() => switchMode('signin')}>{ru ? 'Назад ко входу' : 'Kirishga qaytish'}</button>
            </div>
          ) : (
          <>
          <div className="stack stack-sm">
            <h1 className="t-page">{ru ? 'Вход в 189prep' : '189prep’ga kirish'}</h1>
            <p className="t-muted">{ru ? 'Через Telegram или Google аккаунт создаётся при первом входе.' : 'Telegram yoki Google orqali birinchi kirishda hisob avtomatik ochiladi.'}</p>
          </div>

          {verifiedReturn && (
            <div className="notice notice--success" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <p>{ru ? 'Email подтверждён. Войдите, если кабинет не открылся сам.' : 'Email tasdiqlandi. Kabinet o‘zi ochilmasa, kiring.'}</p>
            </div>
          )}

          {error && (
            <div className="notice notice--error" role="alert">
              <AlertCircle size={18} aria-hidden="true" />
              <p>{error}</p>
            </div>
          )}

          <div className="stack" aria-busy={loading !== null}>
            <div className="auth__telegram" data-busy={loading === 'telegram'} style={{ pointerEvents: loading !== null ? 'none' : 'auto' }}>
              {loading === 'telegram' && <span className="auth__telegram-busy"><Loader2 size={20} className="animate-spin" aria-hidden="true" /></span>}
              <TelegramLoginWidget
                botName={import.meta.env.VITE_TELEGRAM_BOT_USERNAME || 'placeholder_bot'}
                buttonSize="large"
                cornerRadius={8}
                lang={ru ? 'ru' : 'en'}
                authUrl={`${window.location.origin}/login`}
              />
            </div>

            <div className="auth__or"><span className="t-small t-muted">{ru ? 'или' : 'yoki'}</span></div>

            <button type="button" onClick={handleGoogleAuth} disabled={loading !== null} className="btn btn--lg btn--block">
              {loading === 'google' ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : (
                <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.15C3.26 21.3 7.37 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.25-.72-.38-1.49-.38-2.24s.13-1.52.38-2.24V6.61H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.39l3.99-3.15Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.37 0 3.26 2.7 1.29 6.61l3.99 3.15c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              )}
              <span>{ru ? 'Продолжить через Google' : 'Google orqali davom etish'}</span>
            </button>
          </div>

          <div className="auth__or"><span className="t-small t-muted">{ru ? 'или по email' : 'yoki email orqali'}</span></div>

          <form className="stack" onSubmit={handleEmailSignIn} noValidate aria-busy={loading === 'email'}>
            <TextField
              id="login-email" type="email" inputMode="email" label="Email" autoComplete="username" autoCapitalize="none" spellCheck={false}
              maxLength={EMAIL_MAX} value={email} onChange={(e) => setEmail(e.target.value)}
              error={fieldErrors.email ? authMessage(fieldErrors.email, lang) : null} required
            />
            <PasswordField
              id="login-password" lang={lang} label={ru ? 'Пароль' : 'Parol'} autoComplete="current-password" maxLength={128}
              value={password} onChange={(e) => setPassword(e.target.value)}
              error={fieldErrors.password ? authMessage(fieldErrors.password, lang) : null} required
            />
            <div className="auth__row">
              <button type="button" className="link t-small" onClick={() => switchMode('forgot')}>{ru ? 'Забыли пароль?' : 'Parolni unutdingizmi?'}</button>
            </div>
            <Captcha ref={captchaRef} lang={lang} onToken={setCaptchaToken} />
            {errorCode && (
              <div className="notice notice--error" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <div className="stack stack-sm">
                  <p>{authMessage(errorCode, lang)}</p>
                  {errorCode === 'email_not_confirmed' && (
                    <button type="button" className="link t-small" onClick={handleResendConfirmation} disabled={loading !== null}>
                      {loading === 'resend' ? (ru ? 'Отправляем…' : 'Yuborilmoqda…') : (ru ? 'Отправить письмо ещё раз' : 'Xatni qayta yuborish')}
                    </button>
                  )}
                </div>
              </div>
            )}
            {info === 'resent' && (
              <div className="notice notice--success" role="status">
                <MailCheck size={18} aria-hidden="true" />
                <p>{ru ? 'Если подтверждение нужно, мы отправили новое письмо.' : 'Agar tasdiqlash kerak bo‘lsa, yangi xat yubordik.'}</p>
              </div>
            )}
            <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={loading !== null}>
              {loading === 'email' ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : (ru ? 'Войти' : 'Kirish')}
            </button>
          </form>

          <p className="t-small t-muted auth__switch">
            {ru ? 'Нет аккаунта? ' : 'Hisobingiz yo‘qmi? '}
            <Link className="link" to="/register">{ru ? 'Зарегистрируйтесь по email' : 'Email orqali ro‘yxatdan o‘ting'}</Link>
          </p>

          <p className="t-xs t-muted">
            {ru ? 'Входя, вы принимаете ' : 'Kirish orqali siz '}
            <a className="link" href="/legal/terms">{ru ? 'условия использования' : 'foydalanish shartlari'}</a>
            {ru ? ' и ' : ' va '}
            <a className="link" href="/legal/privacy">{ru ? 'политику конфиденциальности' : 'maxfiylik siyosati'}</a>
            {ru ? '.' : 'ni qabul qilasiz.'}
          </p>
          </>
          )}
        </div>
        </div>
        <AuthShowcase variant="login" lang={lang} />
      </main>
    </div>
  );
}
