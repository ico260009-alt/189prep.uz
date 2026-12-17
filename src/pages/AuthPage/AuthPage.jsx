import React, { useState } from 'react';
import { ArrowLeft, Loader2, AlertCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import TelegramLoginWidget from '../../components/auth/TelegramLoginWidget';
import Wordmark from '../../components/ui/Wordmark';
import './Auth.css';
export default function AuthPage({ lang = 'uz', onAuthSuccess, onBackToHome }) {
  const [loading, setLoading] = useState(null); // 'google', 'telegram', or null
  const [error, setError] = useState(null);

  const handleGoogleAuth = async () => {
    setLoading('google');
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
      });
      if (error) throw error;
    } catch (err) {
      setError(err.message);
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

      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error("Non-JSON response from server:", text);
        const snippet = text.substring(0, 100).replace(/\n/g, ' ');
        throw new Error(lang === 'ru' ? `Сервер ответил с ошибкой. Попробуйте позже. (${snippet})` : `Server xato javob qaytardi. Keyinroq urinib ko‘ring. (${snippet})`);
      }
      
      if (!res.ok) {
        throw new Error(data.error || 'Telegram orqali kirishda xatolik');
      }

      // Set session in Supabase client
      const { error: sessionError } = await supabase.auth.setSession(data.session);
      
      if (sessionError) throw sessionError;

      // Successfully logged in
      onAuthSuccess({
        email: data.user.email,
        id: data.user.id
      });
    } catch (err) {
      console.error(err);
      setError(err.message);
    } finally {
      setLoading(null);
    }
  };

  const ru = lang === 'ru';
  return (
    <div className="auth">
      <div className="auth__bar container">
        <Wordmark href="/" />
        <button type="button" className="btn btn--ghost" onClick={onBackToHome}>
          <ArrowLeft size={16} aria-hidden="true" /> {ru ? 'На главную' : 'Bosh sahifa'}
        </button>
      </div>
      <main className="auth__main">
        <div className="auth__card panel stack stack-lg">
          <div className="stack stack-sm">
            <h1 className="t-page">{ru ? 'Вход в 189prep' : '189prep’ga kirish'}</h1>
            <p className="t-muted">{ru ? 'Новый аккаунт создаётся при первом входе.' : 'Birinchi kirishda hisob avtomatik ochiladi.'}</p>
          </div>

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
                onAuthCallback={handleTelegramAuth}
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

          <p className="t-xs t-muted">
            {ru ? 'Входя, вы принимаете ' : 'Kirish orqali siz '}
            <a className="link" href="/legal/terms">{ru ? 'условия использования' : 'foydalanish shartlari'}</a>
            {ru ? ' и ' : ' va '}
            <a className="link" href="/legal/privacy">{ru ? 'политику конфиденциальности' : 'maxfiylik siyosati'}</a>
            {ru ? '.' : 'ni qabul qilasiz.'}
          </p>
        </div>
      </main>
    </div>
  );
}
