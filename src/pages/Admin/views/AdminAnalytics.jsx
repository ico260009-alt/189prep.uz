import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../../lib/supabase';
import { allRows } from '../queries';
import { PageHead, LoadingState, ErrorState, EmptyState } from '../../../components/ui/States';

const SYSTEM_LABEL = { dtm: 'DTM', milliy_sertifikat: 'Milliy', ielts: 'IELTS', sat: 'SAT', alevel: 'A-Level' };

function difficultyOf(correctPct) {
  if (correctPct < 30) return { label: 'Qiyin', tag: 'tag--error' };
  if (correctPct < 70) return { label: 'O‘rtacha', tag: 'tag--warning' };
  return { label: 'Oson', tag: 'tag--success' };
}

export default function AdminAnalytics() {
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stats, setStats] = useState(null);
  const [questionStats, setQuestionStats] = useState([]);
  const [qSearch, setQSearch] = useState('');

  const loadAnalytics = useCallback(async () => {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const since = (days) => new Date(Date.now() - days * 86400000).toISOString();

      const results = await Promise.all([
        allRows(() => supabase.from('test_sessions').select('id, user_id').gte('created_at', today.toISOString()).order('id')),
        supabase.from('test_sessions').select('*', { count: 'exact', head: true }).is('learning_kind', null).gte('completed_at', today.toISOString()),
        supabase.from('test_sessions').select('*', { count: 'exact', head: true }).is('learning_kind', null).gte('completed_at', since(7)),
        supabase.from('test_sessions').select('*', { count: 'exact', head: true }).is('learning_kind', null).gte('completed_at', since(30)),
        allRows(() => supabase.from('test_sessions').select('id, score, mock_tests(id, title, subject, exam_system)').is('learning_kind', null).not('score', 'is', null).order('id')),
        allRows(() => supabase.from('attempts').select('id, question_id, is_correct, user_answer, questions(text, topic), test_sessions(learning_kind)').order('id')),
      ]);
      const failed = results.find((r) => r.error);
      if (failed) throw failed.error;
      const [active, todayCount, week, month, sessions, attempts] = results;

      const mocks = {};
      const subjects = {};
      sessions.forEach((ts) => {
        const m = ts.mock_tests;
        if (!m) return;
        const entry = mocks[m.id] || (mocks[m.id] = { title: m.title, system: m.exam_system, total: 0, count: 0 });
        entry.total += Number(ts.score) || 0;
        entry.count += 1;
        const subj = m.subject || 'Fansiz';
        subjects[subj] = (subjects[subj] || 0) + 1;
      });

      setStats({
        activeToday: new Set(active.map((s) => s.user_id)).size,
        mocksToday: todayCount.count || 0,
        last7Days: week.count || 0,
        last30Days: month.count || 0,
        // Averages only compare within one exam system: scales differ between systems.
        mockAverages: Object.values(mocks).map((m) => ({ ...m, avg: m.total / m.count }))
          .sort((a, b) => (a.system || '').localeCompare(b.system || '') || a.avg - b.avg).slice(0, 10),
        popularSubjects: Object.entries(subjects).map(([subject, count]) => ({ subject, count }))
          .sort((a, b) => b.count - a.count).slice(0, 6),
      });

      const qs = {};
      // Practice repeats questions a student got wrong, so it says nothing about their difficulty.
      attempts.filter((a) => !a.test_sessions?.learning_kind).forEach((a) => {
        const q = qs[a.question_id] || (qs[a.question_id] = {
          id: a.question_id, text: a.questions?.text || 'Matnsiz savol', topic: a.questions?.topic || 'Mavzusiz',
          total: 0, correct: 0, wrong: 0, skipped: 0, wrongAnswers: {},
        });
        q.total += 1;
        if (a.user_answer === null || a.user_answer === '') q.skipped += 1;
        else if (a.is_correct) q.correct += 1;
        else { q.wrong += 1; q.wrongAnswers[a.user_answer] = (q.wrongAnswers[a.user_answer] || 0) + 1; }
      });
      setQuestionStats(Object.values(qs).map((q) => {
        const top = Object.entries(q.wrongAnswers).sort((a, b) => b[1] - a[1])[0];
        const pct = (n) => (q.total ? Math.round((n / q.total) * 100) : 0);
        return { ...q, correctPct: pct(q.correct), wrongPct: pct(q.wrong), skippedPct: pct(q.skipped), topWrong: top ? top[0] : null };
      }).sort((a, b) => a.correctPct - b.correctPct));
      setError('');
    } catch (err) {
      console.error('Analytics load error:', err);
      setError(err?.message || "Tahlilni yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
    // One submitted exam writes dozens of rows: reload once after them.
    let reload;
    const reloadSoon = () => { clearTimeout(reload); reload = setTimeout(loadAnalytics, 3000); };
    const channel = supabase
      .channel('admin-analytics')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'test_sessions' }, reloadSoon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attempts' }, reloadSoon)
      .subscribe();
    return () => { clearTimeout(reload); supabase.removeChannel(channel); };
  }, [loadAnalytics]);

  const term = qSearch.trim().toLowerCase();
  const filteredQuestions = questionStats.filter((q) => !term || q.text.toLowerCase().includes(term) || q.topic.toLowerCase().includes(term));

  return (
    <div className="page fade-in">
      <PageHead
        title="Savollar va testlar tahlili"
        lead="Topshirishlar soni, testlar bo‘yicha o‘rtacha ball va har bir savolning to‘g‘ri javob ulushi."
        actions={
          <div className="groove" role="group" aria-label="Ko‘rinish">
            <button type="button" aria-pressed={activeTab === 'overview'} onClick={() => setActiveTab('overview')}>Umumiy</button>
            <button type="button" aria-pressed={activeTab === 'questions'} onClick={() => setActiveTab('questions')}>Savollar</button>
          </div>
        }
      />

      {loading && <LoadingState />}
      {!loading && error && <ErrorState title="Yuklab bo'lmadi" body={error} onRetry={() => { setLoading(true); loadAnalytics(); }} />}

      {!loading && !error && stats && activeTab === 'overview' && (
        <div className="stack" style={{ '--stack-gap': 'var(--space-xl)' }}>
          <dl className="stats panel">
            <div className="stat"><dt className="stat__label">Bugun test boshlaganlar</dt><dd className="stat__value">{stats.activeToday}</dd></div>
            <div className="stat"><dt className="stat__label">Bugun topshirilgan</dt><dd className="stat__value">{stats.mocksToday}</dd></div>
            <div className="stat"><dt className="stat__label">Oxirgi 7 kun</dt><dd className="stat__value">{stats.last7Days}</dd></div>
            <div className="stat"><dt className="stat__label">Oxirgi 30 kun</dt><dd className="stat__value">{stats.last30Days}</dd></div>
          </dl>

          <div className="admin-split">
            <section className="panel" aria-labelledby="an-mocks">
              <h2 id="an-mocks" className="t-section">Testlar bo‘yicha o‘rtacha ball</h2>
              <p className="t-small t-muted panel__head">Har tizim o‘z shkalasida; tizimlar o‘zaro solishtirilmaydi.</p>
              {stats.mockAverages.length === 0 ? <p className="t-muted">Hali natija yo‘q.</p> : (
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th scope="col">Test</th><th scope="col">Tizim</th><th scope="col" className="num">Topshirish</th><th scope="col" className="num">O‘rtacha</th></tr></thead>
                    <tbody>
                      {stats.mockAverages.map((m) => (
                        <tr key={`${m.title}-${m.system}`}>
                          <td>{m.title}</td>
                          <td><span className="tag">{SYSTEM_LABEL[m.system] || m.system || '—'}</span></td>
                          <td className="num fig">{m.count}</td>
                          <td className="num fig">{m.avg.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel" aria-labelledby="an-subjects">
              <h2 id="an-subjects" className="t-section panel__head">Ko‘p topshirilgan fanlar</h2>
              {stats.popularSubjects.length === 0 ? <p className="t-muted">Hali natija yo‘q.</p> : (
                <table className="table">
                  <thead><tr><th scope="col">Fan</th><th scope="col" className="num">Testlar</th></tr></thead>
                  <tbody>
                    {stats.popularSubjects.map((s) => (
                      <tr key={s.subject}><td>{s.subject}</td><td className="num fig">{s.count}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </div>
      )}

      {!loading && !error && activeTab === 'questions' && (
        <section className="panel stack" aria-labelledby="an-q">
          <div className="cluster-between">
            <h2 id="an-q" className="t-section">Har bir savol, eng qiyinlari birinchi</h2>
            <label className="admin-search">
              <span className="visually-hidden">Savol qidirish</span>
              <input type="search" className="input" placeholder="Savol yoki mavzu" value={qSearch} onChange={(e) => setQSearch(e.target.value)} />
            </label>
          </div>
          {filteredQuestions.length === 0 ? (
            <EmptyState title={term ? 'Mos savol topilmadi' : 'Hali javoblar yo‘q'} body={term ? 'Boshqa so‘z bilan qidirib ko‘ring.' : 'O‘quvchilar test ishlaganda shu yerda ko‘rinadi.'} />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Savol</th>
                    <th scope="col" className="num">Javoblar</th>
                    <th scope="col" className="num">To‘g‘ri</th>
                    <th scope="col" className="num">Xato</th>
                    <th scope="col" className="num">Bo‘sh</th>
                    <th scope="col">Ko‘p tanlangan xato</th>
                    <th scope="col">Qiyinlik</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredQuestions.map((q) => {
                    const d = difficultyOf(q.correctPct);
                    return (
                      <tr key={q.id}>
                        <td style={{ maxWidth: '36ch' }}>
                          <div className="t-xs t-muted">{q.topic}</div>
                          <div className="truncate" title={q.text}>{q.text}</div>
                        </td>
                        <td className="num fig">{q.total}</td>
                        <td className="num fig">{q.correctPct}%</td>
                        <td className="num fig">{q.wrongPct}%</td>
                        <td className="num fig">{q.skippedPct}%</td>
                        <td className="fig t-small truncate" style={{ maxWidth: '16ch' }} title={q.topWrong || ''}>{q.topWrong ?? '—'}</td>
                        <td><span className={`tag ${d.tag}`}>{d.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
