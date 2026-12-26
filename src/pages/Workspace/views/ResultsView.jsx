// "Natijalarim": every finished exam of the user, open to all plans. Each row opens the
// full review (answers, correct answers, explanations) at /results/:sessionId. Exams still
// running are listed first so they can be continued. Sessions whose time ran out while the
// user was away are graded first (/api/exam/finalize-expired), so they appear here too.
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, Play, Timer } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { supabase } from '../../../lib/supabase';
import { examApi } from '../../../lib/examApiClient';
import { formatClock } from '../../../lib/examLogic';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';

const FULL_COLUMNS = 'id, test_id, session_type, score, max_score, correct_count, answered_count, question_total, time_spent_seconds, submit_reason, started_at, completed_at, mock_tests(title, subject, exam_system)';
const BASIC_COLUMNS = 'id, test_id, session_type, score, started_at, completed_at, mock_tests(title, subject, exam_system)';

const percentOf = (s) => (s.max_score > 0 ? Math.round((Number(s.score) / Number(s.max_score)) * 100) : null);
const formatDate = (iso, ru) => (iso ? new Date(iso).toLocaleString(ru ? 'ru-RU' : 'uz-UZ', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export default function ResultsView({ lang, user, onStartExam }) {
  const ru = lang === 'ru';
  const dateFmt = (iso) => formatDate(iso, ru);
  const navigate = useNavigate();
  const [rows, setRows] = useState([]);
  const [running, setRunning] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!user) return undefined;
    let ignore = false;
    (async () => {
      try {
        try { await examApi.finalizeExpired(); } catch { /* best effort */ }
        let res = await supabase.from('test_sessions').select(FULL_COLUMNS)
          .eq('user_id', user.id).eq('status', 'completed').is('learning_kind', null).order('completed_at', { ascending: false }).limit(200);
        if (res.error) {
          res = await supabase.from('test_sessions').select(BASIC_COLUMNS)
            .eq('user_id', user.id).eq('status', 'completed').is('learning_kind', null).order('completed_at', { ascending: false }).limit(200);
        }
        if (res.error) throw res.error;
        const live = await supabase.from('test_sessions').select('id, test_id, expires_at, mock_tests(title, subject)')
          .eq('user_id', user.id).eq('status', 'in_progress').eq('session_type', 'exam').gt('expires_at', new Date(Date.now() - 600_000).toISOString());
        if (ignore) return;
        setFailed(false);
        setRows(res.data || []);
        setRunning(live.data || []);
      } catch (err) {
        console.error('Error loading results:', err);
        if (!ignore) setFailed(true);
      } finally {
        if (!ignore) setLoading(false);
      }
    })();
    return () => { ignore = true; };
  }, [user, attempt]);

  const trend = useMemo(() => rows
    .filter((r) => percentOf(r) !== null)
    .slice(0, 30)
    .reverse()
    .map((r, i) => ({ n: i + 1, percent: percentOf(r), title: r.mock_tests?.title || r.mock_tests?.subject || 'Test' })), [rows]);
  const summary = useMemo(() => {
    const ps = rows.map(percentOf).filter((p) => p !== null);
    return {
      count: rows.length,
      average: ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null,
      best: ps.length ? Math.max(...ps) : null,
    };
  }, [rows]);

  if (loading) return <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} />;
  if (failed) return <ErrorState title={ru ? 'Не удалось загрузить результаты' : 'Natijalarni yuklab bo‘lmadi'} body={ru ? 'Проверьте интернет и попробуйте ещё раз.' : 'Internetni tekshirib, qayta urinib ko‘ring.'} onRetry={() => setAttempt((n) => n + 1)} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />;

  return (
    <div className="stack">
      <header className="stack stack-sm">
        <h1 className="t-page">{ru ? 'Мои результаты' : 'Natijalarim'}</h1>
        <p className="t-muted">{ru ? 'Все завершённые экзамены с разбором каждого вопроса.' : 'Barcha topshirilgan imtihonlar va har bir savol tahlili.'}</p>
      </header>

      {running.length > 0 && (
        <section className="panel stack stack-sm" aria-labelledby="running-title">
          <h2 id="running-title" className="t-section">{ru ? 'Незавершённые' : 'Davom etayotgan imtihonlar'}</h2>
          <ul className="list-plain stack stack-sm">
            {running.map((s) => (
              <li key={s.id} className="cluster-between">
                <span>
                  <span className="t-strong">{s.mock_tests?.title || s.mock_tests?.subject || 'Test'}</span>
                  <span className="t-xs t-muted"> · <Timer size={12} aria-hidden="true" /> {ru ? 'до' : 'muddat'} {dateFmt(s.expires_at)}</span>
                </span>
                <button type="button" className="btn btn--primary btn--sm" onClick={() => onStartExam?.(s.test_id)}>
                  <Play size={14} aria-hidden="true" /> {ru ? 'Продолжить' : 'Davom ettirish'}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {rows.length === 0 ? (
        <EmptyState
          title={ru ? 'Пока нет результатов' : 'Hali natija yo‘q'}
          body={ru ? 'Пройдите пробный экзамен, и результат появится здесь.' : 'Mock imtihon topshiring, natijasi shu yerda paydo bo‘ladi.'}
          action={<button type="button" className="btn btn--primary" onClick={() => navigate('/mocks')}>{ru ? 'К тестам' : 'Mock testlar'}</button>}
        />
      ) : (
        <>
          <dl className="stats">
            <div className="stat"><dt className="stat__label">{ru ? 'Экзаменов' : 'Imtihonlar'}</dt><dd className="stat__value fig">{summary.count}</dd></div>
            <div className="stat"><dt className="stat__label">{ru ? 'Средний %' : 'O‘rtacha natija'}</dt><dd className="stat__value fig">{summary.average === null ? '—' : `${summary.average}%`}</dd></div>
            <div className="stat"><dt className="stat__label">{ru ? 'Лучший %' : 'Eng yaxshi natija'}</dt><dd className="stat__value fig">{summary.best === null ? '—' : `${summary.best}%`}</dd></div>
          </dl>

          {trend.length >= 2 && (
            <section className="panel" aria-labelledby="trend-title">
              <h2 id="trend-title" className="t-section panel__head">{ru ? 'Динамика (последние 30)' : 'O‘sish dinamikasi (oxirgi 30 ta)'}</h2>
              <div style={{ width: '100%', height: 220 }} role="img" aria-label={ru ? 'График процентов по экзаменам' : 'Imtihonlar bo‘yicha foiz grafigi'}>
                <ResponsiveContainer>
                  <LineChart data={trend} margin={{ top: 8, right: 12, bottom: 4, left: -12 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-rule)" />
                    <XAxis dataKey="n" tick={{ fontSize: 12 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} unit="%" />
                    <Tooltip formatter={(v) => [`${v}%`, ru ? 'Результат' : 'Natija']} labelFormatter={(n) => trend[n - 1]?.title || ''} />
                    <Line type="monotone" dataKey="percent" stroke="var(--color-board)" strokeWidth={2} dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}

          <section aria-labelledby="history-title" className="stack stack-sm">
            <h2 id="history-title" className="t-section">{ru ? 'История' : 'Tarix'}</h2>
            <div className="table-wrap">
              <table className="table" data-testid="results-table">
                <thead>
                  <tr>
                    <th scope="col">{ru ? 'Экзамен' : 'Imtihon'}</th>
                    <th scope="col">{ru ? 'Дата' : 'Sana'}</th>
                    <th scope="col" className="num">{ru ? 'Балл' : 'Ball'}</th>
                    <th scope="col" className="num">{ru ? 'Верно' : 'To‘g‘ri'}</th>
                    <th scope="col" className="num">{ru ? 'Время' : 'Vaqt'}</th>
                    <th scope="col"><span className="visually-hidden">{ru ? 'Разбор' : 'Tahlil'}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const pct = percentOf(r);
                    return (
                      <tr key={r.id}>
                        <td>
                          <span className="t-strong">{r.mock_tests?.title || r.mock_tests?.subject || (r.session_type === 'practice' ? (ru ? 'Свой тест' : 'Maxsus test') : 'Test')}</span>
                          {r.submit_reason === 'timeout' && <span className="tag" style={{ marginInlineStart: 'var(--space-xs)' }}>{ru ? 'время вышло' : 'vaqt tugadi'}</span>}
                        </td>
                        <td className="t-small">{dateFmt(r.completed_at)}</td>
                        <td className="num fig">{r.score ?? '—'}{r.max_score ? ` / ${r.max_score}` : ''}{pct !== null ? ` (${pct}%)` : ''}</td>
                        <td className="num fig">{r.correct_count ?? '—'}{r.question_total ? ` / ${r.question_total}` : ''}</td>
                        <td className="num fig">{r.time_spent_seconds ? formatClock(r.time_spent_seconds) : '—'}</td>
                        <td>
                          <button type="button" className="btn btn--ghost btn--sm" onClick={() => navigate(`/results/${r.id}`)} aria-label={`${ru ? 'Разбор' : 'Tahlil'}: ${r.mock_tests?.title || 'Test'}`}>
                            {ru ? 'Разбор' : 'Tahlil'} <ChevronRight size={14} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
