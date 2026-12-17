import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import ProGate from '../../../components/ui/ProGate';
import { LoadingState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';
import { isSubscriptionActive } from '../../../lib/entitlements';

export default function EssayReviewView({ lang, user, onNavigate }) {
  const isUz = lang === 'uz';
  const hasPremium = isSubscriptionActive(user);
  const [essayType, setEssayType] = useState('ielts_task2');
  const [topic, setTopic] = useState('');
  const [essay, setEssay] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const wordCount = essay.trim().split(/\s+/).filter(word => word.length > 0).length;

  const handleCheck = async () => {
    setError(null);
    if (wordCount < 50) {
      setError(isUz ? 'Kamida 50 ta so‘z yozing.' : 'Напишите не меньше 50 слов.');
      return;
    }
    setIsChecking(true);
    setFeedback(null);
    
    try {
      const apiUrl = import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
      const response = await fetch(`${apiUrl}/api/grade-essay`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '')
        },
        body: JSON.stringify({ topic, essay, lang, essayType })
      });

      if (!response.ok) throw new Error('API Error');
      const data = await response.json();
      setFeedback(data);
    } catch (err) {
      console.error(err);
      setError(isUz ? 'Tekshirib bo‘lmadi. Bir ozdan keyin qayta urinib ko‘ring.' : 'Не удалось проверить. Попробуйте чуть позже.');
    } finally {
      setIsChecking(false);
    }
  };

  const handleReset = () => {
    setEssay('');
    setTopic('');
    setFeedback(null);
  };

  const ru = !isUz;
  if (!hasPremium) {
    return (
      <ProGate
        lang={lang}
        onNavigate={onNavigate || (() => {})}
        heading={ru ? 'Проверка эссе' : 'Esse tekshiruvi'}
        title={ru ? 'Проверка эссе ИИ входит в Pro' : 'AI esse tekshiruvi Pro obunada'}
        body={ru ? 'ИИ оценивает эссе по критериям IELTS или Нацсертификата и разбирает ошибки. Оценка приблизительная.' : 'AI esseni IELTS yoki Milliy sertifikat mezonlari bo‘yicha baholaydi va xatolarni ko‘rsatadi. Baho taxminiy.'}
      />
    );
  }

  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Проверка эссе' : 'Esse tekshiruvi'}</h1>
          <p>{ru ? 'Оценка ИИ приблизительная и не является официальной.' : 'AI bahosi taxminiy, rasmiy baho emas.'}</p>
        </div>
      </header>

      <div className="essay-layout">
        <form className="panel stack" onSubmit={(e) => { e.preventDefault(); handleCheck(); }}>
          <div className="field">
            <label className="label" htmlFor="essay-type">{ru ? 'Тип эссе' : 'Esse turi'}</label>
            <select id="essay-type" className="select" value={essayType} onChange={(e) => setEssayType(e.target.value)} disabled={isChecking}>
              <option value="ielts_task1">IELTS Writing Task 1 (band 1–9)</option>
              <option value="ielts_task2">IELTS Writing Task 2 (band 1–9)</option>
              <option value="onatili">{ru ? 'Родной язык, Нацсертификат (из 24)' : 'Ona tili, Milliy sertifikat (24 balldan)'}</option>
              <option value="university">{ru ? 'Эссе для поступления' : 'Universitetga kirish essesi'}</option>
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="essay-topic">{ru ? 'Тема (необязательно)' : 'Mavzu (ixtiyoriy)'}</label>
            <input id="essay-topic" className="input" type="text" value={topic} onChange={(e) => setTopic(e.target.value)} disabled={isChecking} />
          </div>
          <div className="field">
            <div className="cluster cluster-between">
              <label className="label" htmlFor="essay-text">{ru ? 'Текст эссе' : 'Esse matni'}</label>
              <span className={`t-xs fig ${wordCount < 50 ? 't-muted' : ''}`} aria-live="polite">{wordCount} {ru ? 'слов' : 'so‘z'}{wordCount < 50 ? (ru ? ', нужно от 50' : ', kamida 50') : ''}</span>
            </div>
            <textarea id="essay-text" className="textarea essay-text" value={essay} onChange={(e) => setEssay(e.target.value)} disabled={isChecking} />
          </div>
          {error && <div className="notice notice--error" role="alert"><p>{error}</p></div>}
          {feedback ? (
            <button type="button" className="btn btn--lg btn--block" onClick={handleReset}><RefreshCw size={16} aria-hidden="true" /> {ru ? 'Новое эссе' : 'Yangi esse'}</button>
          ) : (
            <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={isChecking || wordCount === 0}>
              {isChecking ? <><span className="spinner spinner--on-ink" aria-hidden="true" /> {ru ? 'Проверяем…' : 'Tekshirilmoqda…'}</> : (ru ? 'Проверить эссе' : 'Esseni tekshirish')}
            </button>
          )}
        </form>

        <section className="panel stack" aria-labelledby="essay-result" aria-busy={isChecking}>
          <h2 id="essay-result" className="t-title t-strong">{ru ? 'Оценка' : 'Baho'}</h2>
          {isChecking ? (
            <LoadingState label={ru ? 'ИИ проверяет грамматику, логику и структуру…' : 'AI grammatika, mantiq va tuzilishni tekshirmoqda…'} />
          ) : feedback ? (
            <div className="stack fade-in">
              <p className="result-figure"><span className="fig">{feedback.score}</span></p>
              <p className="t-xs t-muted">{ru ? 'Оценка ИИ, приблизительная.' : 'AI bahosi, taxminiy.'}</p>
              <p className="prose">{feedback.feedback}</p>
              {feedback.mistakes && feedback.mistakes.length > 0 && (
                <>
                  <h3 className="t-strong">{ru ? 'Ошибки' : 'Xatolar'}</h3>
                  <ul className="list-plain divided">
                    {feedback.mistakes.map((mistake, idx) => (
                      <li key={idx} className="essay-mistake">
                        <p><del>{mistake.original}</del></p>
                        <p className="t-strong"><ins>{mistake.correction}</ins></p>
                        <p className="t-small t-muted">{mistake.explanation}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          ) : (
            <p className="t-muted">{ru ? 'Вставьте эссе и нажмите «Проверить». Здесь появятся оценка, комментарий и разбор ошибок.' : 'Esseni kiriting va “Tekshirish”ni bosing. Baho, izoh va xatolar tahlili shu yerda chiqadi.'}</p>
          )}
        </section>
      </div>
    </div>
  );
}
