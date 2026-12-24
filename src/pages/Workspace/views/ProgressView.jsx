import React, { useEffect, useState, useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import ProGate from '../../../components/ui/ProGate';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import ReactMarkdown from 'react-markdown';
import { supabase } from '../../../lib/supabase';
import { isSubscriptionActive } from '../../../lib/entitlements';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import Modal from '../../../components/ui/Modal';

// ── helpers ──────────────────────────────────────────────────────────────────

function formatDate(dateStr) {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  const pad = n => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Scores of different exams live on different scales (DTM 0-189, Milliy raw points,
// IELTS bands). They are never averaged or charted together.
const SYSTEMS = {
  dtm: { uz: 'DTM', ru: 'ДТМ', max: 189, unitUz: 'ball', unitRu: 'балл' },
  milliy_sertifikat: { uz: 'Milliy sertifikat', ru: 'Нацсертификат', max: null, unitUz: 'xom ball', unitRu: 'перв. балл' },
  ielts: { uz: 'IELTS', ru: 'IELTS', max: 9, unitUz: 'band', unitRu: 'band' },
  sat: { uz: 'SAT', ru: 'SAT', max: null, unitUz: 'ball', unitRu: 'балл' },
  alevel: { uz: 'A-Level', ru: 'A-Level', max: null, unitUz: 'ball', unitRu: 'балл' },
};
const systemOf = (t) => t.mock_tests?.exam_system || 'other';
const sysLabel = (sys, ru) => SYSTEMS[sys]?.[ru ? 'ru' : 'uz'] || (ru ? 'Другое' : 'Boshqa');
const sysUnit = (sys, ru) => SYSTEMS[sys]?.[ru ? 'unitRu' : 'unitUz'] || (ru ? 'балл' : 'ball');

// Recharts writes colours as SVG attributes, where var() does not resolve: read the tokens.
function token(name) {
  if (typeof window === 'undefined') return undefined;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || undefined;
}

function calcStreak(history) {
  if (!history.length) return 0;
  const days = [...new Set(history.map(t => new Date(t.completed_at).toDateString()))].sort((a, b) => new Date(b) - new Date(a));
  let streak = 0;
  let cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  for (const dayStr of days) {
    const d = new Date(dayStr);
    d.setHours(0, 0, 0, 0);
    const diff = Math.round((cursor - d) / 86400000);
    if (diff <= 1) { streak++; cursor = d; } else break;
  }
  return streak;
}

function DetailModal({ session, onClose, ru }) {
  const sys = systemOf(session);
  const max = SYSTEMS[sys]?.max;
  return (
    <Modal open onClose={onClose} title={session.mock_tests?.title || session.mock_tests?.subject || (ru ? 'Тест' : 'Test')} labelClose={ru ? 'Закрыть' : 'Yopish'}>
      <div className="stack stack-lg">
        <p className="result-figure"><span className="fig">{session.score ?? 0}</span>{max ? <span className="t-muted fig"> / {max}</span> : null} <span className="t-small t-muted">{sysUnit(sys, ru)}</span></p>
        <dl className="kv">
          <dt>{ru ? 'Дата' : 'Sana'}</dt><dd>{formatDate(session.completed_at)}</dd>
          <dt>{ru ? 'Предмет' : 'Fan'}</dt><dd>{session.mock_tests?.subject || '-'}</dd>
          <dt>{ru ? 'Экзамен' : 'Imtihon'}</dt><dd>{sysLabel(sys, ru)}</dd>
          {session.mock_tests?.question_count ? <><dt>{ru ? 'Вопросов' : 'Savollar'}</dt><dd>{session.mock_tests.question_count}</dd></> : null}
        </dl>
        {sys === 'milliy_sertifikat' && (
          <p className="notice"><span>{ru ? 'Это первичные баллы теста. Оценка по 75-балльной шкале на экране результата приблизительная, официальный балл выставляет только Агентство.' : 'Bu testning xom ballari. Natija oynasidagi 75 ballik baho taxminiy: rasmiy ballni faqat Agentlik beradi.'}</span></p>
        )}
      </div>
    </Modal>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────

export default function ProgressView({ lang, user, onNavigate }) {
  const ru = lang === 'ru';
  const isUz = !ru;
  const hasPremium = isSubscriptionActive(user);

  const [testHistory, setTestHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [aiAnalysis, setAiAnalysis] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [system, setSystem] = useState(null);
  const [filterSubject, setFilterSubject] = useState('all');
  const [sortDir, setSortDir] = useState('desc');
  const [detailSession, setDetailSession] = useState(null);
  const goalKey = `189prep_goal_${user?.id}`;
  const [goalScore, setGoalScore] = useState(() => parseInt(localStorage.getItem(goalKey) || '0', 10) || 0);
  const [goalInput, setGoalInput] = useState('');
  const [editingGoal, setEditingGoal] = useState(false);

  useEffect(() => {
    if (!hasPremium) { setLoading(false); return; }
    async function fetchData() {
      const { data, error } = await supabase
        .from('test_sessions')
        .select('id, score, completed_at, test_id, mock_tests(subject, exam_system, title, question_count)')
        .eq('user_id', user.id)
        .eq('status', 'completed')
        .order('completed_at', { ascending: true });
      setFailed(!!error);
      if (error) console.error('Error loading progress:', error);
      else {
        setTestHistory(data);
        if (data.length > 0) fetchAiAnalysis(data.slice(-10));
      }
      setLoading(false);
    }
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasPremium, user.id, attempt]);

  const fetchAiAnalysis = async (history) => {
    if (!history || history.length === 0) return;
    const cacheKey = `189prep_progress_analysis_${user.id}_${lang}_${history.at(-1).id}`;
    const cached = localStorage.getItem(cacheKey);
    if (cached) { setAiAnalysis(cached); return; }
    setIsAnalyzing(true);
    try {
      const apiUrl = import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
      const response = await fetch(`${apiUrl}/api/analyze-progress`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '')
        },
        body: JSON.stringify({ testHistory: history, lang })
      });
      const data = await response.json();
      if (!response.ok || !data.analysis) throw new Error(data.error || 'analysis failed');
      setAiAnalysis(data.analysis);
      localStorage.setItem(cacheKey, data.analysis);
    } catch {
      setAiAnalysis(isUz ? 'Tahlilni olib bo‘lmadi. Keyinroq yangilab ko‘ring.' : 'Не удалось получить анализ. Обновите позже.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  // ── Derived data (hooks stay above every early return) ──────────────────────
  const systems = useMemo(() => {
    const counts = {};
    testHistory.forEach(t => { const s = systemOf(t); counts[s] = (counts[s] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([s]) => s);
  }, [testHistory]);
  const activeSystem = system && systems.includes(system) ? system : systems[0];
  const inSystem = useMemo(() => testHistory.filter(t => systemOf(t) === activeSystem), [testHistory, activeSystem]);
  const subjects = useMemo(() => [...new Set(inSystem.map(t => t.mock_tests?.subject).filter(Boolean))], [inSystem]);

  const tableRows = useMemo(() => {
    let h = inSystem;
    if (filterSubject !== 'all') h = h.filter(t => t.mock_tests?.subject === filterSubject);
    return sortDir === 'desc' ? [...h].reverse() : h;
  }, [inSystem, filterSubject, sortDir]);

  const subjectAverages = useMemo(() => {
    const acc = {};
    inSystem.forEach(t => {
      const s = t.mock_tests?.subject;
      if (!s) return;
      acc[s] = acc[s] || { total: 0, count: 0, best: 0 };
      acc[s].total += t.score || 0; acc[s].count += 1; acc[s].best = Math.max(acc[s].best, t.score || 0);
    });
    return Object.entries(acc).map(([subject, d]) => ({ subject, avg: Math.round(d.total / d.count), best: d.best, count: d.count })).sort((a, b) => b.avg - a.avg);
  }, [inSystem]);

  // ── Locked ──────────────────────────────────────────────────────────────────
  if (!hasPremium) {
    return (
      <ProGate
        lang={lang}
        onNavigate={onNavigate}
        heading={ru ? 'Результаты' : 'Natijalar'}
        title={ru ? 'История результатов и ИИ-анализ входят в Pro' : 'Natijalar tarixi va AI tahlili Pro’da'}
        body={ru ? 'Последний результат виден на главной. В Pro: все попытки, график по каждому экзамену и разбор ИИ.' : 'Oxirgi natija bosh sahifada ko‘rinadi. Pro’da: barcha urinishlar, har bir imtihon bo‘yicha grafik va AI tahlili.'}
      />
    );
  }

  if (loading) return <div className="page"><LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} /></div>;

  if (failed) {
    return (
      <div className="page fade-in">
        <header className="page-head"><div><h1 className="t-page">{ru ? 'Результаты' : 'Natijalar'}</h1></div></header>
        <ErrorState title={ru ? 'Не удалось загрузить результаты' : 'Natijalarni yuklab bo‘lmadi'} body={ru ? 'Проверьте интернет и попробуйте ещё раз.' : 'Internetni tekshirib, qayta urinib ko‘ring.'} onRetry={() => { setLoading(true); setAttempt((n) => n + 1); }} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
      </div>
    );
  }

  if (testHistory.length === 0) {
    return (
      <div className="page fade-in">
        <header className="page-head"><div><h1 className="t-page">{ru ? 'Результаты' : 'Natijalar'}</h1></div></header>
        <EmptyState
          title={ru ? 'Тестов пока нет' : 'Hali test ishlanmagan'}
          body={ru ? 'Пройдите пробный тест, и здесь появятся результаты и график.' : 'Mock test ishlang: natijalar va grafik shu yerda chiqadi.'}
          action={<button type="button" className="btn btn--primary" onClick={() => onNavigate('mocks')}>{ru ? 'К тестам' : 'Testlarga o‘tish'}</button>}
        />
      </div>
    );
  }

  const max = SYSTEMS[activeSystem]?.max;
  const unit = sysUnit(activeSystem, ru);
  const scores = inSystem.map(t => t.score || 0);
  const best = Math.max(...scores);
  const latest = scores[scores.length - 1];
  const avg = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const streak = calcStreak(testHistory);
  const chartData = inSystem.map((t, i) => ({ n: i + 1, score: t.score || 0, date: formatDate(t.completed_at), subject: t.mock_tests?.subject || '' }));
  const showGoal = activeSystem === 'dtm';
  const ink = token('--color-ink');
  const rule = token('--color-rule');
  const muted = token('--color-muted');
  const accent = token('--color-accent-2');

  const saveGoal = () => {
    const v = parseInt(goalInput, 10);
    if (!Number.isNaN(v) && v > 0 && v <= 189) {
      setGoalScore(v);
      localStorage.setItem(goalKey, String(v));
    }
    setEditingGoal(false);
  };

  const ChartTip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const d = payload[0].payload;
    return (
      <div className="chart-tip">
        <p className="t-xs t-muted">{d.date}{d.subject ? `, ${d.subject}` : ''}</p>
        <p className="fig t-strong">{d.score}{max ? ` / ${max}` : ''}</p>
      </div>
    );
  };

  return (
    <div className="page fade-in">
      {detailSession && <DetailModal session={detailSession} onClose={() => setDetailSession(null)} ru={ru} />}

      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Результаты' : 'Natijalar'}</h1>
          <p>{ru ? 'Каждый экзамен на своей шкале: баллы разных экзаменов не смешиваются.' : 'Har bir imtihon o‘z shkalasida: turli imtihon ballari aralashtirilmaydi.'}</p>
        </div>
        {systems.length > 1 && (
          <div className="groove" role="group" aria-label={ru ? 'Экзамен' : 'Imtihon'}>
            {systems.map(s => (
              <button key={s} type="button" aria-pressed={s === activeSystem} onClick={() => { setSystem(s); setFilterSubject('all'); }}>{sysLabel(s, ru)}</button>
            ))}
          </div>
        )}
      </header>

      <dl className="stats">
        <div className="stat"><dt className="stat__label">{ru ? 'Средний' : 'O‘rtacha'}</dt><dd className="stat__value">{avg}{max ? <span className="t-small t-muted"> / {max}</span> : null}</dd></div>
        <div className="stat"><dt className="stat__label">{ru ? 'Лучший' : 'Eng yuqori'}</dt><dd className="stat__value">{best}</dd></div>
        <div className="stat"><dt className="stat__label">{ru ? 'Последний' : 'Oxirgi'}</dt><dd className="stat__value">{latest}</dd></div>
        <div className="stat"><dt className="stat__label">{ru ? 'Попыток' : 'Urinishlar'}</dt><dd className="stat__value">{inSystem.length}</dd></div>
        <div className="stat"><dt className="stat__label">{ru ? 'Дней подряд' : 'Ketma-ket kunlar'}</dt><dd className="stat__value">{streak}</dd></div>
      </dl>
      {activeSystem === 'milliy_sertifikat' && (
        <p className="notice section-tight">{ru ? 'Для Нацсертификата показаны первичные баллы. Официальный балл выставляет только Агентство.' : 'Milliy sertifikat uchun xom ballar ko‘rsatilgan. Rasmiy ballni faqat Agentlik beradi.'}</p>
      )}

      {chartData.length > 1 && (
        <section className="section panel" aria-labelledby="chart-title">
          <div className="panel__head">
            <h2 id="chart-title" className="t-title t-strong">{ru ? 'Баллы по попыткам' : 'Urinishlar bo‘yicha ball'} <span className="t-small t-muted">({unit})</span></h2>
            {showGoal && (editingGoal ? (
              <form className="cluster" onSubmit={(e) => { e.preventDefault(); saveGoal(); }}>
                <label className="visually-hidden" htmlFor="goal-input">{ru ? 'Цель, баллов из 189' : 'Maqsad, 189 dan'}</label>
                <input id="goal-input" className="input goal-input" type="number" min="1" max="189" value={goalInput} onChange={e => setGoalInput(e.target.value)} autoFocus />
                <button type="submit" className="btn btn--sm btn--primary">{ru ? 'Сохранить' : 'Saqlash'}</button>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setEditingGoal(false)}>{ru ? 'Отмена' : 'Bekor'}</button>
              </form>
            ) : (
              <button type="button" className="btn btn--sm" onClick={() => { setGoalInput(goalScore || ''); setEditingGoal(true); }}>
                {goalScore > 0 ? (ru ? `Цель: ${goalScore}` : `Maqsad: ${goalScore}`) : (ru ? 'Задать цель' : 'Maqsad qo‘yish')}
              </button>
            ))}
          </div>
          <div className="chart-wrap" style={{ height: 280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 16, right: 16, bottom: 4, left: -8 }}>
                <CartesianGrid vertical={false} stroke={rule} />
                <XAxis dataKey="n" axisLine={false} tickLine={false} tick={{ fill: muted, fontSize: 12 }} />
                <YAxis domain={max ? [0, max] : ['auto', 'auto']} axisLine={false} tickLine={false} tick={{ fill: muted, fontSize: 12 }} />
                <Tooltip content={<ChartTip />} cursor={{ stroke: rule }} />
                {showGoal && goalScore > 0 && <ReferenceLine y={goalScore} stroke={accent} strokeDasharray="4 4" />}
                <Line type="monotone" dataKey="score" stroke={ink} strokeWidth={2} dot={{ r: 3, fill: ink, strokeWidth: 0 }} activeDot={{ r: 5 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      <div className="section grid-2">
        {subjectAverages.length > 0 && (
          <section className="panel" aria-labelledby="subj-title">
            <h2 id="subj-title" className="t-title t-strong">{ru ? 'По предметам' : 'Fanlar bo‘yicha'}</h2>
            <table className="table">
              <thead><tr><th scope="col">{ru ? 'Предмет' : 'Fan'}</th><th scope="col" className="num">{ru ? 'Средний' : 'O‘rtacha'}</th><th scope="col" className="num">{ru ? 'Лучший' : 'Eng yaxshi'}</th></tr></thead>
              <tbody>
                {subjectAverages.map(s => (
                  <tr key={s.subject}><td>{s.subject} <span className="t-xs t-muted">({s.count})</span></td><td className="num">{s.avg}</td><td className="num">{s.best}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <section className="panel stack" aria-labelledby="ai-title" aria-busy={isAnalyzing}>
          <div className="panel__head">
            <h2 id="ai-title" className="t-title t-strong">{ru ? 'Разбор ИИ' : 'AI tahlili'}</h2>
            {aiAnalysis && !isAnalyzing && (
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => {
                localStorage.removeItem(`189prep_progress_analysis_${user.id}_len_${testHistory.slice(-10).length}`);
                setAiAnalysis(null);
                fetchAiAnalysis(testHistory.slice(-10));
              }}>
                <RefreshCw size={14} aria-hidden="true" /> {ru ? 'Обновить' : 'Yangilash'}
              </button>
            )}
          </div>
          {isAnalyzing ? <LoadingState label={ru ? 'Анализируем последние 10 тестов…' : 'Oxirgi 10 ta test tahlil qilinmoqda…'} />
            : <div className="prose t-small">{aiAnalysis ? <ReactMarkdown>{aiAnalysis}</ReactMarkdown> : <p>{ru ? 'Недостаточно тестов для анализа.' : 'Tahlil uchun testlar yetarli emas.'}</p>}</div>}
          <p className="help">{ru ? 'Советы ИИ могут ошибаться. Это не оценка экзамена.' : 'AI maslahatlari xato bo‘lishi mumkin. Bu imtihon bahosi emas.'}</p>
        </section>
      </div>

      <section className="section" aria-labelledby="hist-title">
        <div className="panel__head">
          <h2 id="hist-title">{ru ? 'Все попытки' : 'Barcha urinishlar'}</h2>
          <div className="cluster">
            {subjects.length > 1 && (
              <>
                <label className="visually-hidden" htmlFor="hist-subject">{ru ? 'Предмет' : 'Fan'}</label>
                <select id="hist-subject" className="select select--sm" value={filterSubject} onChange={e => setFilterSubject(e.target.value)}>
                  <option value="all">{ru ? 'Все предметы' : 'Barcha fanlar'}</option>
                  {subjects.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </>
            )}
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setSortDir(d => (d === 'desc' ? 'asc' : 'desc'))}>
              {sortDir === 'desc' ? (ru ? 'Сначала новые' : 'Avval yangilari') : (ru ? 'Сначала старые' : 'Avval eskilari')}
            </button>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table table--stack">
            <thead><tr>
              <th scope="col">{ru ? 'Дата' : 'Sana'}</th>
              <th scope="col">{ru ? 'Тест' : 'Test'}</th>
              <th scope="col">{ru ? 'Предмет' : 'Fan'}</th>
              <th scope="col" className="num">{ru ? 'Балл' : 'Ball'}</th>
              <th scope="col"><span className="visually-hidden">{ru ? 'Действия' : 'Amallar'}</span></th>
            </tr></thead>
            <tbody>
              {tableRows.map((t, idx) => (
                <tr key={t.id || idx}>
                  <td data-label={ru ? 'Дата' : 'Sana'} className="t-muted fig">{formatDate(t.completed_at)}</td>
                  <td data-label={ru ? 'Тест' : 'Test'}>{t.mock_tests?.title || '-'}</td>
                  <td data-label={ru ? 'Предмет' : 'Fan'}>{t.mock_tests?.subject || '-'}</td>
                  <td data-label={ru ? 'Балл' : 'Ball'} className="num">{t.score ?? 0}</td>
                  <td><button type="button" className="btn btn--sm btn--ghost" onClick={() => setDetailSession(t)}>{ru ? 'Подробнее' : 'Batafsil'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
