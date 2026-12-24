import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, AlertCircle, MailCheck, CheckCircle2 } from 'lucide-react';
import Wordmark from '../../components/ui/Wordmark';
import LangSwitch from '../../components/ui/LangSwitch';
import { TextField, PasswordField, Captcha } from './AuthFields';
import { CAPTCHA_SITE_KEY, authMessage } from './authMessages';
import {
  validateName, validateEmail, validatePassword, validateRegistration, normalizeEmail,
  NAME_MAX, EMAIL_MAX,
} from '../../../shared/authValidation.js';
import AuthShowcase from './AuthShowcase';
import './Auth.css';

const FIELD_ORDER = ['fullName', 'email', 'password', 'confirmPassword', 'acceptTerms', 'acceptPrivacy'];

// Per-field check for on-blur feedback; the full check runs again on submit and, as the
// authority, on the server.
function checkField(name, form) {
  switch (name) {
    case 'fullName': return validateName(form.fullName);
    case 'email': return validateEmail(form.email);
    case 'password': return validatePassword(form.password, { email: form.email, name: form.fullName });
    case 'confirmPassword':
      if (!form.confirmPassword) return 'confirm_required';
      return form.confirmPassword === form.password ? null : 'password_mismatch';
    default: return null;
  }
}

export default function RegisterPage({ lang = 'uz', setLang, onBackToHome }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', confirmPassword: '', acceptTerms: false, acceptPrivacy: false });
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(null);   // { status: 'check_email' | 'sign_in', email }
  const [captchaToken, setCaptchaToken] = useState(null);
  const captchaRef = useRef(null);
  const fieldRefs = useRef({});

  const update = (name, value) => {
    const next = { ...form, [name]: value };
    setForm(next);
    // Re-check a field the user has already left, plus the confirmation when the password changes.
    if (touched[name] || errors[name]) setErrors((e) => ({ ...e, [name]: checkField(name, next) }));
    if (name === 'password' && (touched.confirmPassword || errors.confirmPassword) && next.confirmPassword) {
      setErrors((e) => ({ ...e, confirmPassword: checkField('confirmPassword', next) }));
    }
    if ((name === 'acceptTerms' || name === 'acceptPrivacy') && value) setErrors((e) => ({ ...e, [name]: null }));
  };

  const blur = (name) => {
    setTouched((t) => ({ ...t, [name]: true }));
    if (form[name]) setErrors((e) => ({ ...e, [name]: checkField(name, form) }));
  };

  const focusFirstError = (errs) => {
    const first = FIELD_ORDER.find((f) => errs[f]);
    if (first) fieldRefs.current[first]?.focus();
  };

  const resetCaptcha = () => { setCaptchaToken(null); captchaRef.current?.reset?.(); };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);

    const check = validateRegistration(form);
    if (!check.ok) {
      setErrors(check.errors);
      setTouched(Object.fromEntries(FIELD_ORDER.map((f) => [f, true])));
      focusFirstError(check.errors);
      return;
    }
    if (CAPTCHA_SITE_KEY && !captchaToken) { setFormError('captcha_required'); return; }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, ...(captchaToken ? { captchaToken } : {}) }),
      });
      let data = null;
      try { data = await res.json(); } catch { /* non-JSON (proxy error page): handled below */ }

      if (res.status === 202 && (data?.status === 'check_email' || data?.status === 'sign_in')) {
        setDone({ status: data.status, email: normalizeEmail(form.email) });
        setForm((f) => ({ ...f, password: '', confirmPassword: '' }));
        return;
      }
      if (res.status === 400 && data?.error === 'validation_failed' && data.fields) {
        setErrors(data.fields);
        focusFirstError(data.fields);
      } else if (data?.error === 'captcha_failed' || data?.error === 'rate_limited' || data?.error === 'signup_unavailable') {
        setFormError(data.error);
      } else if (res.status === 429) {
        setFormError('rate_limited');
      } else {
        setFormError('generic');
      }
      resetCaptcha();
    } catch {
      setFormError('network');
      resetCaptcha();
    } finally {
      setSubmitting(false);
    }
  };

  const msg = (code) => (code ? authMessage(code, lang) : null);
  const reg = (name) => (el) => { fieldRefs.current[name] = el; };

  return (
    <div className="auth auth--split">
      <header className="auth__bar container">
        <Wordmark href="/" />
        <div className="cluster">
          {setLang && <LangSwitch lang={lang} setLang={setLang} />}
          <button type="button" className="btn btn--ghost" onClick={onBackToHome}>
            <ArrowLeft size={16} aria-hidden="true" /> {ru ? 'На главную' : 'Bosh sahifa'}
          </button>
        </div>
      </header>
      <main className="auth__main">
        <div className="auth__form-col">
        <div className="auth__card auth__card--wide panel stack stack-lg">
          {done ? (
            <div className="stack stack-lg" role="status" aria-live="polite">
              {done.status === 'check_email' ? (
                <>
                  <span className="auth__badge" aria-hidden="true"><MailCheck size={24} /></span>
                  <div className="stack stack-sm">
                    <h1 className="t-page">{ru ? 'Проверьте почту' : 'Pochtangizni tekshiring'}</h1>
                    <p className="t-muted">
                      {ru ? 'Если адрес ' : 'Agar '}<strong className="auth__email">{done.email}</strong>
                      {ru
                        ? ' ещё не зарегистрирован, мы отправили на него ссылку для подтверждения. Перейдите по ней, и вы сразу попадёте в кабинет.'
                        : ' manzili hali ro‘yxatdan o‘tmagan bo‘lsa, unga tasdiqlash havolasini yubordik. Havolani bosing — kabinetingiz darhol ochiladi.'}
                    </p>
                  </div>
                  <ul className="auth__steps t-small">
                    <li>{ru ? 'Письмо приходит в течение нескольких минут. Проверьте папку «Спам».' : 'Xat bir necha daqiqada keladi. “Spam” papkasini ham tekshiring.'}</li>
                    <li>{ru ? 'Ссылка одноразовая. Если она устарела, войдите — мы подскажем, как получить новую.' : 'Havola bir martalik. Eskirgan bo‘lsa, kirish sahifasida yangisini so‘rang.'}</li>
                    <li>{ru ? 'Уже есть аккаунт с этим адресом? Войдите или восстановите пароль.' : 'Bu manzil bilan hisobingiz bormi? Kiring yoki parolni tiklang.'}</li>
                  </ul>
                </>
              ) : (
                <>
                  <span className="auth__badge" aria-hidden="true"><CheckCircle2 size={24} /></span>
                  <div className="stack stack-sm">
                    <h1 className="t-page">{ru ? 'Теперь войдите' : 'Endi kiring'}</h1>
                    <p className="t-muted">
                      {ru ? 'Войдите с адресом ' : ''}<strong className="auth__email">{done.email}</strong>
                      {ru ? ' и паролем, который вы только что задали.' : ' manzili va hozirgina kiritgan parolingiz bilan kiring.'}
                    </p>
                  </div>
                </>
              )}
              <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => navigate('/login', { state: { email: done.email } })}>
                {ru ? 'Перейти ко входу' : 'Kirish sahifasiga o‘tish'}
              </button>
            </div>
          ) : (
            <>
              <div className="stack stack-sm">
                <h1 className="t-page">{ru ? 'Регистрация в 189prep' : '189prep’da ro‘yxatdan o‘tish'}</h1>
                <p className="t-muted">{ru ? 'Создайте аккаунт по email. Есть Telegram или Google? ' : 'Email orqali hisob oching. Telegram yoki Google bormi? '}
                  <Link className="link" to="/login">{ru ? 'Войдите через них' : 'Ular orqali kiring'}</Link>.
                </p>
              </div>

              <form className="stack" onSubmit={handleSubmit} noValidate aria-busy={submitting}>
                <TextField
                  ref={reg('fullName')}
                  id="reg-name"
                  label={ru ? 'Имя и фамилия' : 'Ism va familiya'}
                  autoComplete="name"
                  maxLength={NAME_MAX + 20}
                  value={form.fullName}
                  onChange={(e) => update('fullName', e.target.value)}
                  onBlur={() => blur('fullName')}
                  error={msg(errors.fullName)}
                  required
                />
                <TextField
                  ref={reg('email')}
                  id="reg-email"
                  type="email"
                  inputMode="email"
                  label="Email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={EMAIL_MAX}
                  placeholder="ism@gmail.com"
                  value={form.email}
                  onChange={(e) => update('email', e.target.value)}
                  onBlur={() => blur('email')}
                  error={msg(errors.email)}
                  required
                />
                <PasswordField
                  ref={reg('password')}
                  id="reg-password"
                  lang={lang}
                  label={ru ? 'Пароль' : 'Parol'}
                  autoComplete="new-password"
                  maxLength={128}
                  value={form.password}
                  onChange={(e) => update('password', e.target.value)}
                  onBlur={() => blur('password')}
                  error={msg(errors.password)}
                  help={ru ? 'Не меньше 8 символов, буквы и цифры.' : 'Kamida 8 ta belgi: harflar va raqamlar.'}
                  showStrength
                  required
                />
                <PasswordField
                  ref={reg('confirmPassword')}
                  id="reg-confirm"
                  lang={lang}
                  label={ru ? 'Повторите пароль' : 'Parolni takrorlang'}
                  autoComplete="new-password"
                  maxLength={128}
                  value={form.confirmPassword}
                  onChange={(e) => update('confirmPassword', e.target.value)}
                  onBlur={() => blur('confirmPassword')}
                  error={msg(errors.confirmPassword)}
                  required
                />

                <fieldset className="auth__consents stack stack-sm">
                  <legend className="visually-hidden">{ru ? 'Согласия' : 'Roziliklar'}</legend>
                  <div className="field">
                    <label className="check auth__check">
                      <input
                        ref={reg('acceptTerms')}
                        type="checkbox"
                        checked={form.acceptTerms}
                        onChange={(e) => update('acceptTerms', e.target.checked)}
                        aria-invalid={errors.acceptTerms ? 'true' : undefined}
                        aria-describedby={errors.acceptTerms ? 'reg-terms-error' : undefined}
                      />
                      <span>
                        {ru ? 'Я принимаю ' : ''}
                        <a className="link" href="/legal/terms" target="_blank" rel="noopener">{ru ? 'условия использования' : 'Foydalanish shartlari'}</a>
                        {ru ? '' : 'ni qabul qilaman'}
                      </span>
                    </label>
                    {errors.acceptTerms ? <p id="reg-terms-error" className="help help--error">{msg(errors.acceptTerms)}</p> : null}
                  </div>
                  <div className="field">
                    <label className="check auth__check">
                      <input
                        ref={reg('acceptPrivacy')}
                        type="checkbox"
                        checked={form.acceptPrivacy}
                        onChange={(e) => update('acceptPrivacy', e.target.checked)}
                        aria-invalid={errors.acceptPrivacy ? 'true' : undefined}
                        aria-describedby={errors.acceptPrivacy ? 'reg-privacy-error' : undefined}
                      />
                      <span>
                        {ru ? 'Я принимаю ' : ''}
                        <a className="link" href="/legal/privacy" target="_blank" rel="noopener">{ru ? 'политику конфиденциальности' : 'Maxfiylik siyosati'}</a>
                        {ru ? '' : 'ni qabul qilaman'}
                      </span>
                    </label>
                    {errors.acceptPrivacy ? <p id="reg-privacy-error" className="help help--error">{msg(errors.acceptPrivacy)}</p> : null}
                  </div>
                </fieldset>

                <Captcha ref={captchaRef} lang={lang} onToken={setCaptchaToken} />

                {formError && (
                  <div className="notice notice--error" role="alert">
                    <AlertCircle size={18} aria-hidden="true" />
                    <p>{msg(formError)}</p>
                  </div>
                )}

                <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting}>
                  {submitting
                    ? <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> {ru ? 'Создаём аккаунт…' : 'Hisob ochilmoqda…'}</>
                    : (ru ? 'Зарегистрироваться' : 'Ro‘yxatdan o‘tish')}
                </button>
              </form>

              <p className="t-small t-muted auth__switch">
                {ru ? 'Уже есть аккаунт? ' : 'Hisobingiz bormi? '}
                <Link className="link" to="/login">{ru ? 'Войти' : 'Kirish'}</Link>
              </p>
            </>
          )}
        </div>
        </div>
        <AuthShowcase variant="register" lang={lang} />
      </main>
    </div>
  );
}
