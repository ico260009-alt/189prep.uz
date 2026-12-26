// All finished mock exams of one exam system, with averages by subject, and the AI review of the
// latest ten. Pro only; read directly from the student's own sessions.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { supabase } from '../../../lib/supabase';
import { LoadingState } from '../../ui/States';
import { dateText, num } from './format';

const systemOf = (t) => t.mock_tests?.exam_system || 'other';
const subjectOf = (t) => (t.mock_tests?.subject || '').split('|').join(', ');

export function AiReview({ user, rows, lang }) {
  const ru = lang === 'ru';
  const [text, setText] = useState(null); const [failed, setFailed] = useState(false); const [busy, setBusy] = useState(false);
  const latest = useMemo(() => rows.slice(-10), [rows]);
  const cacheKey = latest.length ? `189prep_progress_analysis_${user.id}_${latest.at(-1).id}_${lang}` : null;

  const run = useRef(0); // only the latest request may show its answer (the language can change meanwhile)

  async function load(again) {
    if (!cacheKey) return;
    const id = ++run.current; const current = () => id === run.current;
    let cached = null;
    try { cached = again ? null : localStorage.getItem(cacheKey); } catch { /* storage is off */ }
    setFailed(false);
    if (cached) { setText(cached); setBusy(false); return; }
    setBusy(true); setText(null);
    try {
      const { data: auth } = await supabase.auth.getSession();
      const res = await fetch('/api/analyze-progress', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.session?.access_token || ''}` },
        body: JSON.stringify({ testHistory: latest, lang }),
      });
      const data = await res.json();
      if (!res.ok || !data.analysis) throw new Error(data.error || 'analysis failed');
      if (current()) setText(data.analysis);
      try { localStorage.setItem(cacheKey, data.analysis); } catch { /* storage is off */ }
    } catch { if (current()) setFailed(true); } finally { if (current()) setBusy(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(false); return () => { run.current += 1; }; }, [cacheKey]);

  if (!latest.length) return null;
  return (
    <section className="panel stack" aria-labelledby="ai-title" aria-busy={busy}>
      <div className="panel__head an-head">
        <h2 id="ai-title" className="t-title t-strong">{ru ? 'Разбор ИИ' : 'AI tahlili'}</h2>
        {!busy && (text || failed) && <button type="button" className="btn btn--ghost" onClick={() => load(true)}><RefreshCw size={16} aria-hidden="true" /> {failed ? (ru ? 'Повторить' : 'Qayta urinish') : (ru ? 'Обновить' : 'Yangilash')}</button>}
      </div>
      {busy ? <LoadingState label={ru ? 'Анализируем последние 10 тестов…' : 'Oxirgi 10 ta test tahlil qilinmoqda…'} />
        : failed ? <p className="t-muted">{ru ? 'Не удалось получить разбор. Попробуйте позже.' : 'Tahlilni olib bo‘lmadi. Keyinroq urinib ko‘ring.'}</p>
          : <div className="prose t-small"><ReactMarkdown>{text || ''}</ReactMarkdown></div>}
      <p className="t-xs t-muted">{ru ? 'Советы ИИ могут ошибаться. Это не оценка экзамена.' : 'AI maslahatlari xato bo‘lishi mumkin. Bu imtihon bahosi emas.'}</p>
    </section>
  );
}

export default function HistorySection({ rows, examSystem, lang, streak = 0 }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  const [subject, setSubject] = useState('all'); const [oldest, setOldest] = useState(false);
  const mine = rows.filter((t) => systemOf(t) === examSystem);
  const subjects = [...new Set(mine.map(subjectOf).filter(Boolean))];
  const active = subjects.includes(subject) ? subject : 'all';
  const list = mine.filter((t) => active === 'all' || subjectOf(t) === active);
  const shown = oldest ? list : [...list].reverse();
  if (mine.length === 0) return null;
  const averages = subjects.map((name) => {
    const own = mine.filter((t) => subjectOf(t) === name).map((t) => Number(t.score) || 0);
    return { name, count: own.length, average: own.reduce((a, b) => a + b, 0) / own.length, best: Math.max(...own) };
  });
  return (
    <section className="panel stack" aria-labelledby="hist-title">
      <div className="panel__head an-head">
        <h2 id="hist-title" className="t-title t-strong">{ru ? 'Все попытки' : 'Barcha urinishlar'} <span className="t-small t-muted">{mine.length}</span></h2>
        <div className="cluster">
          {subjects.length > 1 && (
            <div className="an-filter"><label className="visually-hidden" htmlFor="hist-subject">{ru ? 'Предмет' : 'Fan'}</label>
              <select id="hist-subject" className="select" value={active} onChange={(e) => setSubject(e.target.value)}>
                <option value="all">{ru ? 'Все предметы' : 'Barcha fanlar'}</option>
                {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
              </select></div>
          )}
          <div className="an-filter"><label className="visually-hidden" htmlFor="hist-order">{ru ? 'Порядок' : 'Tartib'}</label>
            <select id="hist-order" className="select" value={oldest ? 'old' : 'new'} onChange={(e) => setOldest(e.target.value === 'old')}>
              <option value="new">{ru ? 'Сначала новые' : 'Avval yangilari'}</option>
              <option value="old">{ru ? 'Сначала старые' : 'Avval eskilari'}</option>
            </select></div>
        </div>
      </div>
      {examSystem === 'milliy_sertifikat' && <p className="t-xs t-muted">{ru ? 'Здесь показаны первичные баллы теста. Официальный балл выставляет только Агентство.' : 'Bu yerda testning xom ballari ko‘rsatilgan. Rasmiy ballni faqat Agentlik beradi.'}</p>}
      <table className="table table--stack">
        <thead><tr>
          <th scope="col">{ru ? 'Дата' : 'Sana'}</th><th scope="col">{ru ? 'Тест' : 'Test'}</th><th scope="col">{ru ? 'Предмет' : 'Fan'}</th><th scope="col" className="num">{ru ? 'Балл' : 'Ball'}</th>
          <th scope="col"><span className="visually-hidden">{ru ? 'Действия' : 'Amallar'}</span></th>
        </tr></thead>
        <tbody>
          {shown.map((t) => (
            <tr key={t.id}>
              <td data-label={ru ? 'Дата' : 'Sana'} className="t-muted fig">{dateText(t.completed_at)}</td>
              <td data-label={ru ? 'Тест' : 'Test'} className="an-wrap">{t.mock_tests?.title || '—'}</td><td data-label={ru ? 'Предмет' : 'Fan'} className="an-wrap">{subjectOf(t) || '—'}</td>
              <td data-label={ru ? 'Балл' : 'Ball'} className="num">{num(Number(t.score) || 0)}{t.max_score ? ` / ${num(Number(t.max_score))}` : ''}</td>
              <td><button type="button" className="btn btn--ghost" onClick={() => navigate(`/results/${t.id}`)} aria-label={`${ru ? 'Разбор' : 'Batafsil'}: ${t.mock_tests?.title || ''}, ${dateText(t.completed_at)}`}>{ru ? 'Разбор' : 'Batafsil'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {averages.length > 0 && (
        <p className="t-small t-muted">{averages.map((a) => `${a.name}: ${ru ? 'средний' : 'o‘rtacha'} ${num(a.average)}, ${ru ? 'лучший' : 'eng yaxshi'} ${num(a.best)} (${a.count})`).join('. ')}.{streak > 1 && ` ${ru ? `Дней подряд: ${streak}` : `Ketma-ket ${streak} kun`}.`}</p>
      )}
    </section>
  );
}
