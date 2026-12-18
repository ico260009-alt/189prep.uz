import React, { forwardRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Turnstile } from '@marsidev/react-turnstile';
import { passwordScore } from '../../../shared/authValidation.js';
import { CAPTCHA_SITE_KEY } from './authMessages';

/** Labelled input with an error line wired to aria-describedby / aria-invalid. */
export const TextField = forwardRef(function TextField({ id, label, error, help, ...inputProps }, ref) {
  const describedBy = error ? `${id}-error` : help ? `${id}-help` : undefined;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <input ref={ref} id={id} className="input" aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy} {...inputProps} />
      {error ? <p id={`${id}-error`} className="help help--error">{error}</p>
        : help ? <p id={`${id}-help`} className="help">{help}</p> : null}
    </div>
  );
});

/** Password input with a show/hide toggle; optional strength meter. */
export const PasswordField = forwardRef(function PasswordField({ id, label, error, help, value, showStrength = false, lang = 'uz', ...inputProps }, ref) {
  const [visible, setVisible] = useState(false);
  const ru = lang === 'ru';
  const score = showStrength ? passwordScore(value) : 0;
  const strengthLabels = ru
    ? ['Очень слабый', 'Слабый', 'Средний', 'Хороший', 'Надёжный']
    : ['Juda zaif', 'Zaif', 'O‘rtacha', 'Yaxshi', 'Kuchli'];
  const describedBy = [error ? `${id}-error` : help ? `${id}-help` : null, showStrength && value ? `${id}-strength` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      <div className="input-affix">
        <input
          ref={ref}
          id={id}
          type={visible ? 'text' : 'password'}
          className="input"
          value={value}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          {...inputProps}
        />
        <button
          type="button"
          className="btn btn--icon btn--ghost"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? (ru ? 'Скрыть пароль' : 'Parolni yashirish') : (ru ? 'Показать пароль' : 'Parolni ko‘rsatish')}
          aria-pressed={visible}
          aria-controls={id}
        >
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {showStrength && value ? (
        <div id={`${id}-strength`} className="pw-meter" data-score={score}>
          <div className="pw-meter__bar" aria-hidden="true"><span /><span /><span /><span /></div>
          <p className="t-xs" aria-live="polite">{ru ? 'Надёжность: ' : 'Ishonchlilik: '}<strong>{strengthLabels[score]}</strong></p>
        </div>
      ) : null}
      {error ? <p id={`${id}-error`} className="help help--error">{error}</p>
        : help ? <p id={`${id}-help`} className="help">{help}</p> : null}
    </div>
  );
});


/**
 * Cloudflare Turnstile, rendered only when VITE_TURNSTILE_SITE_KEY is configured.
 * The token goes to Supabase (sign-in, password reset) or to /api/auth/register.
 */
export const Captcha = forwardRef(function Captcha({ lang = 'uz', onToken, error }, ref) {
  if (!CAPTCHA_SITE_KEY) return null;
  return (
    <div className="field">
      <Turnstile
        ref={ref}
        siteKey={CAPTCHA_SITE_KEY}
        options={{ language: lang === 'ru' ? 'ru' : 'auto', theme: 'light', size: 'flexible' }}
        onSuccess={(token) => onToken(token)}
        onExpire={() => onToken(null)}
        onError={() => onToken(null)}
      />
      {error ? <p className="help help--error" role="alert">{error}</p> : null}
    </div>
  );
});
