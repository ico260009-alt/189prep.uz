import React, { useState, useEffect } from 'react';
import { Lock, Loader2 } from 'lucide-react';
import { LoadingState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';
import { buildProfileRpcArgs, profileFieldsFromSave, describeProfileSaveError } from '../../../lib/profileForm';

export default function ProfileView({ lang, user, isAdmin, onProfileUpdated }) {
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [resetMsg, setResetMsg] = useState(null);
  
  // State for form fields
  const [formData, setFormData] = useState({
    fullName: '',
    phone: '',
    targetUniversity: '',
    targetScore: '189',
    examDate: ''
  });

  useEffect(() => {
    async function getProfile() {
      if (!user) return;
      try {
        setFetching(true);
        const { data, error } = await supabase
          .from('profiles')
          .select('full_name, phone, target_university, target_score, exam_date')
          .eq('id', user.id)
          .single();
          
        if (data) {
          let formattedDate = '';
          if (data.exam_date) {
            const dateObj = new Date(data.exam_date);
            const tzOffset = dateObj.getTimezoneOffset() * 60000;
            formattedDate = (new Date(dateObj - tzOffset)).toISOString().slice(0, 16);
          }
          
          setFormData({
            fullName: data.full_name || '',
            phone: data.phone || '',
            targetUniversity: data.target_university || '',
            targetScore: data.target_score || '189',
            examDate: formattedDate
          });
        }
      } catch (error) {
        console.error('Error fetching profile', error);
      } finally {
        setFetching(false);
      }
    }
    getProfile();
  }, [user]);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!user) return;
    
    setLoading(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      // Inputs are cleaned to match the SQL validation (see lib/profileForm.js)
      const args = buildProfileRpcArgs(formData);
      const { error, data } = await supabase.rpc('update_my_profile', args);

      if (error) {
        console.error('Supabase RPC error details:', error);
        throw error;
      }

      // Saved. Previously this called a callback that was never defined, which threw a
      // ReferenceError AFTER the save and made every successful save show an error alert.
      setSuccessMsg(lang === 'uz' ? 'Ma\'lumotlar saqlandi!' : 'Данные сохранены!');
      setTimeout(() => setSuccessMsg(''), 3000);
      try {
        onProfileUpdated?.(profileFieldsFromSave(data, args));
      } catch (syncError) {
        console.error('Profile saved, but refreshing the app state failed:', syncError);
      }
    } catch (error) {
      console.error('Error saving profile:', error);
      setErrorMsg(describeProfileSaveError(error, lang));
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!user?.email) return;
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(user.email);
      if (error) throw error;
      setResetMsg({ ok: true, text: lang === 'uz' ? 'Havola emailingizga yuborildi.' : 'Ссылка отправлена на ваш email.' });
    } catch (err) {
      console.error(err);
      setResetMsg({ ok: false, text: lang === 'uz' ? 'Havolani yuborib bo‘lmadi. Keyinroq urinib ko‘ring.' : 'Не удалось отправить ссылку. Попробуйте позже.' });
    }
  };

  const toggleAdminPro = async () => {
    if (!user || !isAdmin) return;
    try {
      const isPro = user.subscription_tier !== 'free';
      const newTier = isPro ? 'free' : 'pro';
      const newUntil = isPro ? null : new Date(Date.now() + 365*24*60*60*1000).toISOString();
      const { error } = await supabase.from('profiles').update({
        subscription_tier: newTier,
        subscription_until: newUntil
      }).eq('id', user.id);
      if (error) throw error;
      window.location.reload();
    } catch(err) {
      console.error(err);
      alert('Xatolik yuz berdi');
    }
  };

  const ru = lang === 'ru';
  const field = (id, label, input, help) => (
    <div className="field">
      <label className="label" htmlFor={id}>{label}</label>
      {input}
      {help && <p className="help">{help}</p>}
    </div>
  );

  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Профиль' : 'Profil'}</h1>
          <p>{ru ? 'Имя, контакты и цель экзамена. Дата экзамена включает обратный отсчёт на главной.' : 'Ism, aloqa va imtihon maqsadi. Imtihon sanasi bosh sahifada qolgan vaqtni ko‘rsatadi.'}</p>
        </div>
      </header>

      {fetching ? <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} /> : (
        <div className="profile-layout">
          <form onSubmit={handleSave} className="panel stack stack-lg" aria-labelledby="profile-personal">
            <h2 id="profile-personal" className="t-title t-strong">{ru ? 'Личные данные' : 'Shaxsiy ma’lumotlar'}</h2>
            <div className="grid-2">
              {field('p-name', ru ? 'Полное имя' : 'To‘liq ism',
                <input id="p-name" className="input" type="text" name="fullName" autoComplete="name" value={formData.fullName} onChange={handleChange} />)}
              {field('p-phone', ru ? 'Телефон' : 'Telefon raqam',
                <input id="p-phone" className="input" type="tel" name="phone" autoComplete="tel" inputMode="tel" placeholder="+998 90 123 45 67" value={formData.phone} onChange={handleChange} />)}
            </div>
            {field('p-email', 'Email',
              <input id="p-email" className="input" type="email" value={user?.email || ''} disabled />,
              ru ? 'Email меняется только через поддержку.' : 'Email faqat qo‘llab-quvvatlash orqali o‘zgartiriladi.')}

            <hr className="rule" />
            <h2 className="t-title t-strong">{ru ? 'Цель экзамена' : 'Imtihon maqsadi'}</h2>
            <div className="grid-2">
              {field('p-uni', ru ? 'ВУЗ и факультет' : 'OTM va fakultet',
                <input id="p-uni" className="input" type="text" name="targetUniversity" placeholder={ru ? 'Например: УМЭД' : 'Masalan: JIDU'} value={formData.targetUniversity} onChange={handleChange} />)}
              {field('p-score', ru ? 'Целевой балл ДТМ' : 'DTM maqsad ball',
                <select id="p-score" className="select" name="targetScore" value={formData.targetScore} onChange={handleChange}>
                  <option value="189">189</option>
                  <option value="150">150+</option>
                  <option value="120">120+</option>
                  <option value="90">90+</option>
                </select>)}
            </div>
            {field('p-date', ru ? 'Дата и время экзамена' : 'Imtihon sanasi va vaqti',
              <input id="p-date" className="input" type="datetime-local" name="examDate" value={formData.examDate} onChange={handleChange} />)}

            {errorMsg && <div className="notice notice--error profile-error" role="alert"><p>{errorMsg}</p></div>}
            <div className="cluster cluster-between">
              <span role="status" aria-live="polite">{successMsg && <span className="success-msg t-small">{successMsg}</span>}</span>
              <button type="submit" className="btn btn--primary" disabled={loading}>
                {loading && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                {ru ? 'Сохранить' : 'Saqlash'}
              </button>
            </div>
          </form>

          <aside className="stack stack-lg">
            <section className="panel stack" aria-labelledby="profile-account">
              <h2 id="profile-account" className="t-title t-strong">{ru ? 'Аккаунт' : 'Hisob'}</h2>
              <p className="truncate">{formData.fullName || (ru ? 'Без имени' : 'Ism kiritilmagan')}</p>
              <p className="t-small t-muted truncate">{user?.email}</p>
              <button type="button" onClick={handlePasswordReset} className="btn btn--block">
                <Lock size={16} aria-hidden="true" /> {ru ? 'Ссылка для смены пароля' : 'Parolni yangilash havolasi'}
              </button>
              {resetMsg ? <p className={`help ${resetMsg.ok ? '' : 'help--error'}`} role="status">{resetMsg.text}</p>
                : <p className="help">{ru ? 'Только для входа по email. Ссылка придёт на почту.' : 'Faqat email orqali kirganlar uchun. Havola pochtaga keladi.'}</p>}
            </section>
            {isAdmin && (
              <section className="panel stack" aria-labelledby="profile-admin">
                <h2 id="profile-admin" className="t-title t-strong">{ru ? 'Для администратора' : 'Administrator uchun'}</h2>
                <p className="t-small t-muted">{ru ? 'Переключает Pro только на вашем аккаунте, для проверки экранов.' : 'Faqat o‘z hisobingizda Pro’ni yoqadi yoki o‘chiradi, ekranlarni tekshirish uchun.'}</p>
                <button type="button" onClick={toggleAdminPro} className="btn btn--block">
                  {user?.subscription_tier !== 'free' ? (ru ? 'Выключить Pro' : 'Pro’ni o‘chirish') : (ru ? 'Включить Pro' : 'Pro’ni yoqish')}
                </button>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
