import React, { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { PRESENCE_ONLINE_WINDOW_MS } from '../../../lib/presence';
import { PageHead, LoadingState } from '../../../components/ui/States';
import { formatDayTime } from '../../../lib/format';
import { useAdminFeedback } from '../useAdminFeedback';
import { isValidIp } from '../validate';
import { allRows } from '../queries';


export default function AdminSecurity() {
  const [activeTab, setActiveTab] = useState('ip_blacklist');
  const [blacklistedIps, setBlacklistedIps] = useState([]);
  const [loginLogs, setLoginLogs] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newIp, setNewIp] = useState('');
  const [newReason, setNewReason] = useState('');
  const [loadError, setLoadError] = useState('');
  const { confirm, notify, feedbackUi } = useAdminFeedback();

  useEffect(() => {
    loadData();
    // Several logins in a row reload the list once.
    let reload;
    const reloadSoon = () => { clearTimeout(reload); reload = setTimeout(loadData, 1500); };

    const channel = supabase
      .channel('admin-security')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ip_blacklist' }, () => {
         loadData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'login_logs' }, reloadSoon)
      .subscribe();

    // Who is online comes from user_presence (admin-only, filled by the touch_presence()
    // heartbeat); the public presence channel no longer carries user IDs.
    loadOnlineUsers();
    const onlineTimer = setInterval(loadOnlineUsers, 30000);

    return () => {
      clearTimeout(reload);
      supabase.removeChannel(channel);
      clearInterval(onlineTimer);
    };
  }, []);

  async function loadOnlineUsers() {
    const since = new Date(Date.now() - PRESENCE_ONLINE_WINDOW_MS).toISOString();
    const { data, error } = await supabase
      .from('user_presence')
      .select('user_id, last_seen_at')
      .gte('last_seen_at', since)
      .order('last_seen_at', { ascending: false });
    if (error) {
      console.error('Online users could not be loaded (is migration 005 applied?):', error.message);
      return;
    }
    setOnlineUsers((data || []).map(r => ({ user_id: r.user_id, online_at: r.last_seen_at })));
  }

  async function loadData() {
    try {
      const { data: blacklist, error: bErr } = await supabase.from('ip_blacklist').select('*').order('created_at', { ascending: false });
      if (bErr) throw bErr;
      if (blacklist) setBlacklistedIps(blacklist);

      const [logs, profiles] = await Promise.all([
        allRows(() => supabase.from('login_logs').select('*').order('created_at', { ascending: false }).order('id')),
        allRows(() => supabase.from('profiles').select('id, full_name, email, created_at').order('id')),
      ]);
      const latest = new Map();
      for (const l of logs) if (!latest.has(l.user_id)) latest.set(l.user_id, l);
      
      if (profiles) {
        const merged = profiles.map(p => {
          const latestLog = latest.get(p.id);
          return {
             id: p.id,
             profiles: { full_name: p.full_name },
             email: p.email || latestLog?.email || 'Noma\'lum',
             status: latestLog ? (latestLog.success ? 'success' : 'failed') : 'never',
             failed_reason: latestLog?.reason,
             created_at: latestLog ? latestLog.created_at : p.created_at,
             ip_address: latestLog?.ip_address || 'Tizimga kirmagan',
             device_info: latestLog?.user_agent || '-',
          };
        });
        merged.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        setLoginLogs(merged);
      }
      setLoadError('');
    } catch (e) {
      console.error(e);
      setLoadError(e?.message || "Ma'lumotlarni yuklab bo'lmadi");
    }
    setLoading(false);
  }

  async function handleAddIp(e) {
    e.preventDefault();
    const ip = newIp.trim();
    if (!ip) return;
    // IPv4 or IPv6 literal only - the blacklist is matched against the request IP.
    if (!isValidIp(ip)) {
      notify("IP manzil noto'g'ri formatda", 'error');
      return;
    }
    const { error } = await supabase.from('ip_blacklist').insert({ ip_address: ip, reason: newReason.trim() || null });
    if (error) {
      notify(error.code === '23505' ? 'Bu IP allaqachon bloklangan' : 'Xatolik: ' + error.message, 'error');
      return;
    }
    notify(`${ip} bloklandi`);
    setNewIp('');
    setNewReason('');
    loadData();
  }

  async function handleRemoveIp(item) {
    const ok = await confirm(`${item.ip_address} qora ro'yxatdan olib tashlansinmi? Bu manzildan yana kirish mumkin bo'ladi.`, { confirmLabel: 'Olib tashlash' });
    if (!ok) return;
    const { error } = await supabase.from('ip_blacklist').delete().eq('id', item.id);
    if (error) {
      notify('Xatolik: ' + error.message, 'error');
      return;
    }
    notify(`${item.ip_address} olib tashlandi`);
    loadData();
  }

  return (
    <div className="page fade-in">
      <PageHead
        title="Xavfsizlik"
        lead="Bloklangan IP manzillar, hozir saytdagilar va har bir foydalanuvchining oxirgi kirishi."
        actions={
          <div className="groove" role="group" aria-label="Bo‘lim">
            <button type="button" className="admin-tab" aria-pressed={activeTab === 'ip_blacklist'} onClick={() => setActiveTab('ip_blacklist')}>IP qora ro‘yxat</button>
            <button type="button" className="admin-tab" aria-pressed={activeTab === 'sessions'} onClick={() => setActiveTab('sessions')}>Sessiyalar</button>
          </div>
        }
      />
      {feedbackUi}
      {loading && <LoadingState />}
      {!loading && loadError && <p className="notice notice--error" role="alert">{loadError}</p>}

      {!loading && activeTab === 'ip_blacklist' && (
        <section className="panel stack" aria-labelledby="ip-title">
          <div>
            <h2 id="ip-title" className="t-section">Bloklangan IP manzillar</h2>
            <p className="t-small t-muted">Bu manzillardan kelgan API so‘rovlari rad etiladi.</p>
          </div>
          <form onSubmit={handleAddIp} className="admin-filters">
            <label className="field" style={{ flex: '1 1 200px' }}>
              <span className="label">IP manzil</span>
              <input type="text" className="input fig" placeholder="203.0.113.7" value={newIp} onChange={(e) => setNewIp(e.target.value)} required />
            </label>
            <label className="field" style={{ flex: '2 1 260px' }}>
              <span className="label">Sabab</span>
              <input type="text" className="input" placeholder="Ixtiyoriy" value={newReason} onChange={(e) => setNewReason(e.target.value)} />
            </label>
            <button type="submit" className="btn btn--danger" style={{ alignSelf: 'flex-end' }}>Bloklash</button>
          </form>
          {blacklistedIps.length === 0 ? <p className="t-muted">Qora ro‘yxat bo‘sh.</p> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th scope="col">IP</th><th scope="col">Sabab</th><th scope="col">Sana</th><th scope="col"><span className="visually-hidden">Amal</span></th></tr></thead>
                <tbody>
                  {blacklistedIps.map((item) => (
                    <tr key={item.id}>
                      <td className="fig t-strong">{item.ip_address}</td>
                      <td>{item.reason || <span className="t-muted">—</span>}</td>
                      <td className="t-small">{formatDayTime(item.created_at, 'uz')}</td>
                      <td className="num"><button type="button" className="btn btn--ghost btn--sm" onClick={() => handleRemoveIp(item)}>Olib tashlash</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {!loading && activeTab === 'sessions' && (
        <div className="stack" style={{ '--stack-gap': 'var(--space-xl)' }}>
          <section className="panel stack" aria-labelledby="online-title">
            <h2 id="online-title" className="t-section">Hozir saytda <span className="fig t-muted">{onlineUsers.length}</span></h2>
            {onlineUsers.length === 0 ? <p className="t-muted">Hozircha hech kim saytda emas.</p> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th scope="col">Foydalanuvchi</th><th scope="col">Oxirgi kirish IP</th><th scope="col">Qurilma</th><th scope="col">Oxirgi faollik</th></tr></thead>
                  <tbody>
                    {onlineUsers.map((presence, i) => {
                      // Rows come from user_presence; details from profiles + login_logs, admin-only tables.
                      const info = presence.user_id ? loginLogs.find((l) => l.id === presence.user_id) : null;
                      return (
                        <tr key={`${presence.user_id}-${i}`}>
                          <td>
                            <div className="t-strong">{presence.user_id ? (info?.profiles?.full_name || 'Noma’lum') : 'Mehmon'}</div>
                            <div className="t-xs t-muted">{info?.email || ''}</div>
                          </td>
                          <td className="fig t-small">{info?.ip_address || '—'}</td>
                          <td className="t-small truncate" style={{ maxWidth: '28ch' }} title={info?.device_info}>{info?.device_info || '—'}</td>
                          <td className="t-small">{presence.online_at ? formatDayTime(presence.online_at, 'uz') : ''}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="panel stack" aria-labelledby="logins-title">
            <div>
              <h2 id="logins-title" className="t-section">Oxirgi kirishlar</h2>
              <p className="t-small t-muted">Har bir foydalanuvchining eng so‘nggi kirish urinishi.</p>
            </div>
            {loginLogs.length === 0 ? <p className="t-muted">Yozuv yo‘q.</p> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th scope="col">Foydalanuvchi</th><th scope="col">Holat</th><th scope="col">Sana</th><th scope="col">IP</th><th scope="col">Qurilma</th></tr></thead>
                  <tbody>
                    {loginLogs.map((log) => (
                      <tr key={log.id}>
                        <td>
                          <div className="t-strong">{log.profiles?.full_name || 'Noma’lum'}</div>
                          <div className="t-xs t-muted">{log.email}</div>
                        </td>
                        <td>
                          {log.status === 'success' && <span className="tag tag--success">Kirdi</span>}
                          {log.status === 'never' && <span className="tag">Hali kirmagan</span>}
                          {log.status === 'failed' && <span className="tag tag--error" title={log.failed_reason || ''}>Rad etildi</span>}
                        </td>
                        <td className="t-small">{formatDayTime(log.created_at, 'uz')}</td>
                        <td className="fig t-small">{log.ip_address}</td>
                        <td className="t-small truncate" style={{ maxWidth: '28ch' }} title={log.device_info}>{log.device_info}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
