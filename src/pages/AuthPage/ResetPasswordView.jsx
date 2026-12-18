import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import Wordmark from '../../components/ui/Wordmark';
import { PasswordField } from './AuthFields';
import { authMessage, supabaseErrorCode } from './authMessages';
import { validatePassword } from '../../../shared/authValidation.js';
import './Auth.css';
import { supabase } from '../../lib/supabase';

export default function ResetPasswordView({ lang = 'uz', onComplete }) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);     // error code
  const [success, setSuccess] = useState(false);
  // The page is only useful with the session the recovery link creates. Opened directly
  // (or after the one-time link was used up) there is none: say so instead of showing a form.
  const [hasSession, setHasSession] = useState(null);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => { if (active) setHasSession(!!data.session); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active && session) setHasSession(true);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    const { data: { session } } = await supabase.auth.getSession();
    const pwError = validatePassword(password, { email: session?.user?.email });
    if (pwError) { setError(pwError); return; }
    if (password !== confirmPassword) { setError('password_mismatch'); return; }

    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      setPassword(''); setConfirmPassword('');
      setSuccess(true);
      setTimeout(() => {
        onComplete();
      }, 2000);
    } catch (err) {
      const code = supabaseErrorCode(err);
      if (code === 'session_missing') setHasSession(false);
      setError(code);
    } finally {
      setLoading(false);
    }
  };

  const ru = lang === 'ru';
  return (
    <div className="auth">
      <header className="auth__bar container"><Wordmark href="/" /></header>
      <main className="auth__main">
        <div className="auth__card panel stack stack-lg">
          <div className="stack stack-sm">
            <h1 className="t-page">{ru ? 'Новый пароль' : 'Yangi parol'}</h1>
            <p className="t-muted">{ru ? 'Введите новый пароль для вашей учетной записи.' : 'Hisobingiz uchun yangi parolni kiriting.'}</p>
          </div>

          {success ? (
            <div className="notice notice--success" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <p>{ru ? 'Пароль изменён. Сейчас откроется кабинет.' : 'Parol o‘zgartirildi. Hozir kabinet ochiladi.'}</p>
            </div>
          ) : hasSession === null ? (
            <div className="page-state" aria-busy="true"><Loader2 size={20} className="animate-spin" aria-hidden="true" /></div>
          ) : hasSession === false ? (
            <div className="stack">
              <div className="notice notice--error" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <p>{authMessage('session_missing', lang)}</p>
              </div>
              <Link className="btn btn--primary btn--lg btn--block" to="/login">{ru ? 'Ко входу' : 'Kirish sahifasiga'}</Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="stack" noValidate>
              <PasswordField
                id="new-password"
                lang={lang}
                label={ru ? 'Новый пароль' : 'Yangi parol'}
                autoComplete="new-password"
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                help={ru ? 'Не меньше 8 символов, буквы и цифры.' : 'Kamida 8 ta belgi: harflar va raqamlar.'}
                showStrength
                required
              />
              <PasswordField
                id="confirm-password"
                lang={lang}
                label={ru ? 'Повторите пароль' : 'Parolni takrorlang'}
                autoComplete="new-password"
                maxLength={128}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />

              {error && (
                <div className="notice notice--error" role="alert">
                  <AlertCircle size={18} aria-hidden="true" />
                  <p>{authMessage(error, lang)}</p>
                </div>
              )}

              <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={loading}>
                {loading ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : (ru ? 'Сохранить пароль' : 'Parolni saqlash')}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
