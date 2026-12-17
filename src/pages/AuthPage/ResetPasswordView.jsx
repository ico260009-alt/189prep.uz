import React, { useState } from 'react';
import { Loader2, AlertCircle, Eye, EyeOff, CheckCircle2 } from 'lucide-react';
import Wordmark from '../../components/ui/Wordmark';
import './Auth.css';
import { supabase } from '../../lib/supabase';

export default function ResetPasswordView({ lang = 'uz', onComplete }) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError(lang === 'ru' ? 'Пароли не совпадают' : 'Parollar mos kelmadi');
      return;
    }
    if (password.length < 6) {
      setError(lang === 'ru' ? 'Пароль должен содержать минимум 6 символов' : 'Parol kamida 6 ta belgidan iborat bo\'lishi kerak');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      
      setSuccess(true);
      setTimeout(() => {
        onComplete();
      }, 2000);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const ru = lang === 'ru';
  return (
    <div className="auth">
      <div className="auth__bar container"><Wordmark href="/" /></div>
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
          ) : (
            <form onSubmit={handleSubmit} className="stack" noValidate>
              <div className="field">
                <label className="label" htmlFor="new-password">{ru ? 'Новый пароль' : 'Yangi parol'}</label>
                <div className="input-affix">
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="input"
                    aria-describedby="new-password-help"
                  />
                  <button type="button" className="btn btn--icon btn--ghost" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? (ru ? 'Скрыть пароль' : 'Parolni yashirish') : (ru ? 'Показать пароль' : 'Parolni ko‘rsatish')} aria-pressed={showPassword}>
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                <p id="new-password-help" className="help">{ru ? 'Не меньше 6 символов.' : 'Kamida 6 ta belgi.'}</p>
              </div>

              <div className="field">
                <label className="label" htmlFor="confirm-password">{ru ? 'Повторите пароль' : 'Parolni takrorlang'}</label>
                <input
                  id="confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="input"
                />
              </div>

              {error && (
                <div className="notice notice--error" role="alert">
                  <AlertCircle size={18} aria-hidden="true" />
                  <p>{error}</p>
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
