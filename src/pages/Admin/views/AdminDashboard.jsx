import React, { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { allRows } from '../queries';
import { PageHead, LoadingState, ErrorState } from '../../../components/ui/States';
import { formatDay } from '../../../lib/format';

const DAY = 24 * 60 * 60 * 1000;

function lastSevenDays() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, i) => new Date(today.getTime() - (6 - i) * DAY));
}

export default function AdminDashboard() {
  const [recentUsers, setRecentUsers] = useState([]);
  const [stats, setStats] = useState(null);
  const [days, setDays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [onlineUsers, setOnlineUsers] = useState(window.currentOnlineUsers || 0);

  useEffect(() => {
    // App.jsx publishes the live presence count on this event.
    const handleOnlineChange = (e) => setOnlineUsers(e.detail);
    window.addEventListener('onlineUsersChanged', handleOnlineChange);

    async function load() {
      setLoading(true);
      setError('');
      try {
        const range = lastSevenDays();
        const startOfToday = range[6];
        const nowIso = new Date().toISOString();
        const results = await Promise.all([
          supabase.from('profiles').select('id, full_name, role, created_at').order('created_at', { ascending: false }).limit(6),
          supabase.from('profiles').select('*', { count: 'exact', head: true }),
          supabase.from('profiles').select('*', { count: 'exact', head: true }).neq('subscription_tier', 'free').gt('subscription_until', nowIso),
          supabase.from('test_sessions').select('*', { count: 'exact', head: true }).is('learning_kind', null),
          allRows(() => supabase.from('test_sessions').select('id, completed_at').is('learning_kind', null).gte('completed_at', range[0].toISOString()).order('id')),
          supabase.from('profiles').select('*', { count: 'exact', head: true }).gte('created_at', startOfToday.toISOString()),
        ]);
        const failed = results.find((r) => r.error);
        if (failed) throw failed.error;
        const [recent, users, subs, tests, sessions, today] = results;

        setRecentUsers(recent.data || []);
        setStats({ users: users.count || 0, subs: subs.count || 0, tests: tests.count || 0, today: today.count || 0 });

        const counts = range.map((d) => ({ day: d, count: 0 }));
        sessions.forEach((s) => {
          const t = new Date(s.completed_at).getTime();
          const idx = Math.floor((t - range[0].getTime()) / DAY);
          if (idx >= 0 && idx < 7) counts[idx].count += 1;
        });
        setDays(counts);
      } catch (err) {
        console.error('Admin dashboard load failed', err);
        setError(err?.message || "Ma'lumotlarni yuklab bo'lmadi");
      } finally {
        setLoading(false);
      }
    }
    load();

    return () => window.removeEventListener('onlineUsersChanged', handleOnlineChange);
  }, [reload]);

  const max = Math.max(1, ...days.map((d) => d.count));
  const weekTotal = days.reduce((a, d) => a + d.count, 0);

  return (
    <div className="page fade-in">
      <PageHead title="Umumiy holat" lead="Platformaning joriy ko‘rsatkichlari, to‘g‘ridan-to‘g‘ri bazadan." />

      {loading && <LoadingState />}
      {!loading && error && <ErrorState title="Yuklab bo'lmadi" body={error} onRetry={() => setReload((n) => n + 1)} />}

      {!loading && !error && stats && (
        <div className="stack" style={{ '--stack-gap': 'var(--space-xl)' }}>
          <dl className="stats panel">
            <div className="stat"><dt className="stat__label">Foydalanuvchilar</dt><dd className="stat__value">{stats.users}</dd></div>
            <div className="stat"><dt className="stat__label">Bugun ro‘yxatdan o‘tgan</dt><dd className="stat__value">{stats.today}</dd></div>
            <div className="stat"><dt className="stat__label">Faol Pro obunalar</dt><dd className="stat__value">{stats.subs}</dd></div>
            <div className="stat"><dt className="stat__label">Topshirilgan testlar</dt><dd className="stat__value">{stats.tests}</dd></div>
            <div className="stat"><dt className="stat__label">Hozir saytda</dt><dd className="stat__value">{onlineUsers}</dd></div>
          </dl>

          <div className="admin-split">
            <section className="panel" aria-labelledby="dash-week">
              <div className="cluster-between panel__head">
                <h2 id="dash-week" className="t-section">Topshirilgan testlar, 7 kun</h2>
                <span className="t-small t-muted">Jami <span className="fig">{weekTotal}</span></span>
              </div>
              <ol className="list-plain admin-bars" aria-label="Kunlar bo‘yicha testlar soni">
                {days.map((d) => (
                  <li key={d.day.toISOString()} className="admin-bars__day">
                    <span className="fig t-small admin-bars__n">{d.count}</span>
                    <span className="admin-bars__bar" style={{ '--v': d.count / max }} aria-hidden="true" />
                    <span className="t-xs t-muted">{formatDay(d.day, 'uz')}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section className="panel" aria-labelledby="dash-recent">
              <h2 id="dash-recent" className="t-section panel__head">So‘nggi ro‘yxatdan o‘tganlar</h2>
              {recentUsers.length === 0 ? (
                <p className="t-muted">Hali foydalanuvchi yo‘q.</p>
              ) : (
                <ul className="list-plain divided">
                  {recentUsers.map((u) => (
                    <li key={u.id} className="cluster-between admin-row">
                      <span className="truncate t-strong">{u.full_name || 'Ism kiritilmagan'}</span>
                      <span className="cluster t-small t-muted">
                        {u.role === 'admin' && <span className="tag tag--ink">admin</span>}
                        {u.created_at ? formatDay(u.created_at, 'uz') : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
