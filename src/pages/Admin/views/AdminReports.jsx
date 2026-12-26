import React, { useState, useEffect, useCallback } from 'react';
import { Download, Users } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { PageHead, LoadingState, ErrorState } from '../../../components/ui/States';
import { useAdminFeedback } from '../useAdminFeedback';
import { toCsv, downloadCsv } from '../csv';
import { profilesById, allRows } from '../queries';

export default function AdminReports() {
  const [topStudents, setTopStudents] = useState([]);
  const [weakTopics, setWeakTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState('');
  const { notify, feedbackUi } = useAdminFeedback();

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // Rank on DTM sessions only: they share one 189-point scale. Mixing in Milliy raw
      // points or IELTS bands would make the averages meaningless.
      const sessions = await allRows(() => supabase
        .from('test_sessions')
        .select('id, score, user_id, mock_tests!inner(exam_system)')
        .eq('mock_tests.exam_system', 'dtm')
        .not('score', 'is', null)
        .order('id'));
      const names = await profilesById(supabase, sessions.map((s) => s.user_id));

      const byUser = {};
      sessions.forEach((s) => {
        const u = byUser[s.user_id] || (byUser[s.user_id] = { name: names.get(s.user_id)?.full_name || 'Noma’lum', total: 0, count: 0 });
        u.total += Number(s.score) || 0;
        u.count += 1;
      });
      setTopStudents(Object.values(byUser)
        .map((u) => ({ name: u.name, avg: Math.round((u.total / u.count) * 10) / 10, count: u.count }))
        .sort((a, b) => b.avg - a.avg)
        .slice(0, 5));

      const attempts = await allRows(() => supabase.from('attempts').select('id, is_correct, questions(topic), test_sessions(learning_kind)').order('id'));
      const topics = {};
      attempts.filter((a) => !a.test_sessions?.learning_kind).forEach((a) => {
        const topic = a.questions?.topic || 'Mavzusiz';
        const t = topics[topic] || (topics[topic] = { total: 0, wrong: 0 });
        t.total += 1;
        if (!a.is_correct) t.wrong += 1;
      });
      setWeakTopics(Object.entries(topics)
        .filter(([, s]) => s.total >= 5)
        .map(([topic, s]) => ({ topic, total: s.total, wrongPct: Math.round((s.wrong / s.total) * 100) }))
        .sort((a, b) => b.wrongPct - a.wrongPct)
        .slice(0, 5));
    } catch (e) {
      console.error(e);
      setError(e?.message || "Hisobotni yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handleExportUsers = async () => {
    setExporting('users');
    try {
      const { data, error: err } = await supabase.from('profiles').select('id, full_name, email, phone, created_at, role, subscription_tier, subscription_until, is_suspended');
      if (err) throw err;
      if (!data?.length) { notify("Eksport uchun ma'lumot yo'q", 'warning'); return; }
      const headers = ['id', 'full_name', 'email', 'phone', 'created_at', 'role', 'subscription_tier', 'subscription_until', 'is_suspended'];
      downloadCsv('foydalanuvchilar.csv', toCsv(headers, data.map((r) => headers.map((h) => r[h]))));
      notify(`${data.length} ta foydalanuvchi eksport qilindi`);
    } catch (e) {
      notify(`Eksport bo'lmadi: ${e.message}`, 'error');
    } finally {
      setExporting('');
    }
  };

  const handleExportTests = async () => {
    setExporting('tests');
    try {
      const { data, error: err } = await supabase.from('test_sessions').select('id, user_id, score, completed_at, mock_tests(title, exam_system)').is('learning_kind', null);
      if (err) throw err;
      if (!data?.length) { notify("Eksport uchun ma'lumot yo'q", 'warning'); return; }
      downloadCsv('testlar.csv', toCsv(
        ['session_id', 'user_id', 'test', 'exam_system', 'score', 'completed_at'],
        data.map((r) => [r.id, r.user_id, r.mock_tests?.title, r.mock_tests?.exam_system, r.score, r.completed_at]),
      ));
      notify(`${data.length} ta natija eksport qilindi`);
    } catch (e) {
      notify(`Eksport bo'lmadi: ${e.message}`, 'error');
    } finally {
      setExporting('');
    }
  };

  return (
    <div className="page fade-in">
      <PageHead
        title="Hisobotlar"
        lead="Reyting, zaif mavzular va CSV eksport. Ballar o‘zgartirilmaydi, faqat o‘qiladi."
        actions={
          <>
            <button type="button" className="btn" onClick={handleExportUsers} disabled={!!exporting}>
              <Users size={16} aria-hidden="true" /> {exporting === 'users' ? 'Tayyorlanmoqda…' : 'Foydalanuvchilar, CSV'}
            </button>
            <button type="button" className="btn" onClick={handleExportTests} disabled={!!exporting}>
              <Download size={16} aria-hidden="true" /> {exporting === 'tests' ? 'Tayyorlanmoqda…' : 'Natijalar, CSV'}
            </button>
          </>
        }
      />
      {feedbackUi}

      {loading && <LoadingState />}
      {!loading && error && <ErrorState title="Yuklab bo'lmadi" body={error} onRetry={loadData} />}
      {!loading && !error && (
        <div className="grid-2">
          <section className="panel" aria-labelledby="rep-top">
            <h2 id="rep-top" className="t-section">Eng yuqori o‘rtacha ball</h2>
            <p className="t-small t-muted panel__head">Faqat DTM testlari, 189 ballik shkala.</p>
            {topStudents.length === 0 ? <p className="t-muted">Hali DTM natijasi yo‘q.</p> : (
              <table className="table">
                <thead><tr><th scope="col">O‘quvchi</th><th scope="col" className="num">Testlar</th><th scope="col" className="num">O‘rtacha</th></tr></thead>
                <tbody>
                  {topStudents.map((s, i) => (
                    <tr key={`${s.name}-${i}`}>
                      <td><span className="fig t-muted">{i + 1}.</span> {s.name}</td>
                      <td className="num fig">{s.count}</td>
                      <td className="num fig">{s.avg}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="panel" aria-labelledby="rep-weak">
            <h2 id="rep-weak" className="t-section">Eng ko‘p xato qilinadigan mavzular</h2>
            <p className="t-small t-muted panel__head">Kamida 5 ta javob berilgan mavzular.</p>
            {weakTopics.length === 0 ? <p className="t-muted">Hali yetarli ma’lumot yo‘q.</p> : (
              <table className="table">
                <thead><tr><th scope="col">Mavzu</th><th scope="col" className="num">Javoblar</th><th scope="col" className="num">Xato</th></tr></thead>
                <tbody>
                  {weakTopics.map((t) => (
                    <tr key={t.topic}>
                      <td>{t.topic}</td>
                      <td className="num fig">{t.total}</td>
                      <td className="num fig">{t.wrongPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
