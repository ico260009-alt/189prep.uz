import React, { useState, useEffect } from 'react';
import { supabase } from '../../../lib/supabase';
import { PRESENCE_ONLINE_WINDOW_MS } from '../../../lib/presence';
import { Shield, Key, AlertOctagon, Lock, Activity, Users, Settings } from 'lucide-react';

export default function AdminSecurity() {
  const [activeTab, setActiveTab] = useState('ip_blacklist');
  const [blacklistedIps, setBlacklistedIps] = useState([]);
  const [loginLogs, setLoginLogs] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newIp, setNewIp] = useState('');
  const [newReason, setNewReason] = useState('');

  useEffect(() => {
    loadData();

    const channel = supabase
      .channel('admin-security')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ip_blacklist' }, () => {
         loadData();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'login_logs' }, () => {
         loadData();
      })
      .subscribe();

    // Who is online comes from user_presence (admin-only, filled by the touch_presence()
    // heartbeat); the public presence channel no longer carries user IDs.
    loadOnlineUsers();
    const onlineTimer = setInterval(loadOnlineUsers, 30000);

    return () => {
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
      const { data: blacklist } = await supabase.from('ip_blacklist').select('*').order('created_at', { ascending: false });
      if (blacklist) setBlacklistedIps(blacklist);

      const { data: logs } = await supabase.from('login_logs').select('*').order('created_at', { ascending: false });
      const { data: profiles } = await supabase.from('profiles').select('*').order('created_at', { ascending: false });
      
      if (profiles) {
        const merged = profiles.map(p => {
          const latestLog = logs?.find(l => l.user_id === p.id);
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
    } catch(e) {
        console.error(e);
    }
    setLoading(false);
  }

  async function handleAddIp(e) {
    e.preventDefault();
    const ip = newIp.trim();
    if (!ip) return;
    // IPv4 or IPv6 literal only - the blacklist is matched against the request IP.
    if (!/^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]+$/.test(ip)) {
      alert("IP manzil noto'g'ri formatda");
      return;
    }
    const { error } = await supabase.from('ip_blacklist').insert({ ip_address: ip, reason: newReason.trim() || null });
    if (error) {
      alert(error.code === '23505' ? 'Bu IP allaqachon bloklangan' : 'Xatolik: ' + error.message);
      return;
    }
    setNewIp('');
    setNewReason('');
    loadData();
  }

  async function handleRemoveIp(id) {
    const { error } = await supabase.from('ip_blacklist').delete().eq('id', id);
    if (error) {
      alert('Xatolik: ' + error.message);
      return;
    }
    loadData();
  }

  return (
    <div className="admin-section">
      <div className="admin-header">
        <h2>Xavfsizlik (Security)</h2>
        <p>Tizim xavfsizligini ta'minlash, bloklangan IPlar va sessiyalarni boshqarish.</p>
      </div>

      <div style={{ display: 'flex', gap: '16px', marginBottom: '24px', flexWrap: 'wrap' }}>
        <button className={`admin-tab ${activeTab === 'ip_blacklist' ? 'active' : ''}`} onClick={() => setActiveTab('ip_blacklist')} style={{ padding: '8px 16px', background: activeTab === 'ip_blacklist' ? '#3b82f6' : 'white', color: activeTab === 'ip_blacklist' ? 'white' : '#64748b', border: '1px solid #e2e8f0', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <AlertOctagon size={18} /> IP Qora ro'yxat
        </button>
        <button className={`admin-tab ${activeTab === 'sessions' ? 'active' : ''}`} onClick={() => setActiveTab('sessions')} style={{ padding: '8px 16px', background: activeTab === 'sessions' ? '#3b82f6' : 'white', color: activeTab === 'sessions' ? 'white' : '#64748b', border: '1px solid #e2e8f0', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Activity size={18} /> Sessiyalar & Loglar
        </button>
        <button className={`admin-tab ${activeTab === 'api_keys' ? 'active' : ''}`} onClick={() => setActiveTab('api_keys')} style={{ padding: '8px 16px', background: activeTab === 'api_keys' ? '#3b82f6' : 'white', color: activeTab === 'api_keys' ? 'white' : '#64748b', border: '1px solid #e2e8f0', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Key size={18} /> API Kalitlar
        </button>
        <button className={`admin-tab ${activeTab === '2fa' ? 'active' : ''}`} onClick={() => setActiveTab('2fa')} style={{ padding: '8px 16px', background: activeTab === '2fa' ? '#3b82f6' : 'white', color: activeTab === '2fa' ? 'white' : '#64748b', border: '1px solid #e2e8f0', borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Lock size={18} /> 2FA Sozlamalari
        </button>
      </div>

      <div className="admin-card">
        {activeTab === 'ip_blacklist' && (
          <div>
            <h3>Bloklangan IP manzillar</h3>
            <p style={{ color: '#64748b', fontSize: '14px', marginBottom: '16px' }}>
              Qora ro'yxatga kiritilgan IP manzillar tizimga kirolmaydi (API Rate limit yoki DDoS xavfi).
            </p>
            
            <form onSubmit={handleAddIp} style={{ display: 'flex', gap: '12px', marginBottom: '24px' }}>
              <input 
                type="text" 
                placeholder="IP manzil (masalan, 192.168.1.1)" 
                value={newIp}
                onChange={e => setNewIp(e.target.value)}
                style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', flex: 1 }}
                required
              />
              <input 
                type="text" 
                placeholder="Bloklash sababi" 
                value={newReason}
                onChange={e => setNewReason(e.target.value)}
                style={{ padding: '8px 12px', border: '1px solid #e2e8f0', borderRadius: '6px', flex: 2 }}
              />
              <button type="submit" style={{ padding: '8px 16px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer' }}>
                Bloklash
              </button>
            </form>

            <table className="admin-table">
              <thead>
                <tr>
                  <th>IP Manzil</th>
                  <th>Sabab</th>
                  <th>Sana</th>
                  <th>Amal</th>
                </tr>
              </thead>
              <tbody>
                {blacklistedIps.map(item => (
                  <tr key={item.id}>
                    <td><strong>{item.ip_address}</strong></td>
                    <td>{item.reason}</td>
                    <td>{new Date(item.created_at).toLocaleString('uz-UZ')}</td>
                    <td>
                      <button onClick={() => handleRemoveIp(item.id)} style={{ padding: '6px 12px', background: 'rgba(239,68,68,0.1)', color: '#ef4444', border: 'none', borderRadius: '4px', cursor: 'pointer' }}>
                        Olib tashlash
                      </button>
                    </td>
                  </tr>
                ))}
                {blacklistedIps.length === 0 && (
                  <tr><td colSpan="4" style={{ textAlign: 'center', padding: '16px' }}>Qora ro'yxat bo'sh</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {activeTab === 'sessions' && (
           <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
             
             {/* Hozirgi faol sessiyalar (Online users) */}
             <div>
               <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
                 <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#22c55e', boxShadow: '0 0 8px #22c55e' }}></div>
                 <h3 style={{ margin: 0 }}>Hozirgi faol foydalanuvchilar ({onlineUsers.length})</h3>
               </div>
               
               <div style={{ overflowX: 'auto', background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                 <table className="admin-table" style={{ margin: 0 }}>
                   <thead>
                     <tr>
                       <th>Foydalanuvchi</th>
                       <th>IP Manzil</th>
                       <th>Qurilma / Browser</th>
                       <th>Faol vaqti</th>
                     </tr>
                   </thead>
                   <tbody>
                     {onlineUsers.map((presence, i) => {
                       // Rows come from user_presence; details from profiles + login_logs,
                       // which only admins can read.
                       const info = presence.user_id ? loginLogs.find(l => l.id === presence.user_id) : null;
                       const u = {
                         ...presence,
                         full_name: presence.user_id ? (info?.profiles?.full_name || 'Noma\'lum') : 'Mehmon',
                         email: info?.email || '',
                         ip_address: info ? `${info.ip_address} (oxirgi kirish)` : null,
                         device_info: info?.device_info,
                       };
                       return (
                       <tr key={`${u.user_id}-${i}`}>
                         <td>
                           <strong>{u.full_name || 'Noma\'lum'}</strong><br/>
                           <span style={{ fontSize: '12px', color: '#64748b' }}>{u.email}</span>
                         </td>
                         <td>{u.ip_address || 'Noma\'lum'}</td>
                         <td style={{ maxWidth: '250px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={u.device_info}>
                           {u.device_info || 'Noma\'lum'}
                         </td>
                         <td>{u.online_at ? new Date(u.online_at).toLocaleTimeString('uz-UZ') : ''}</td>
                       </tr>
                       );
                     })}
                     {onlineUsers.length === 0 && (
                       <tr><td colSpan="4" style={{ textAlign: 'center', padding: '16px' }}>Hozircha hech kim tizimda yo'q</td></tr>
                     )}
                   </tbody>
                 </table>
               </div>
             </div>

             {/* Login Loglari */}
              <div>
                <h3>Barcha foydalanuvchilar (Oxirgi sessiya)</h3>
                <p style={{ color: '#64748b', marginBottom: '16px' }}>Barcha ro'yxatdan o'tgan foydalanuvchilar va ularning oxirgi kirish ma'lumotlari.</p>
               
               <div style={{ overflowX: 'auto' }}>
                 <table className="admin-table">
                   <thead>
                   <tr>
                     <th>Foydalanuvchi / Email</th>
                     <th>Holat</th>
                     <th>Sana</th>
                     <th>IP Manzil</th>
                     <th>Qurilma / User-Agent</th>
                   </tr>
                 </thead>
                 <tbody>
                   {loginLogs.map(log => (
                     <tr key={log.id}>
                       <td>
                         <strong>{log.profiles?.full_name || 'Noma\'lum'}</strong><br/>
                         <span style={{ fontSize: '12px', color: '#64748b' }}>{log.email}</span>
                       </td>
                        <td>
                          {log.status === 'success' 
                            ? <span style={{ padding: '4px 8px', background: '#dcfce7', color: '#166534', borderRadius: '4px', fontSize: '12px' }}>Muvaffaqiyatli</span>
                            : log.status === 'never'
                            ? <span style={{ padding: '4px 8px', background: '#f1f5f9', color: '#64748b', borderRadius: '4px', fontSize: '12px' }}>Hali kirmagan</span>
                            : <span style={{ padding: '4px 8px', background: '#fee2e2', color: '#991b1b', borderRadius: '4px', fontSize: '12px' }}>Muvaffaqiyatsiz<br/><small>{log.failed_reason}</small></span>
                          }
                        </td>
                       <td>{new Date(log.created_at).toLocaleString('uz-UZ')}</td>
                       <td>{log.ip_address}</td>
                       <td style={{ maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={log.device_info}>
                         {log.device_info}
                       </td>
                     </tr>
                   ))}
                   {loginLogs.length === 0 && (
                     <tr><td colSpan="5" style={{ textAlign: 'center', padding: '16px' }}>Loglar yo'q</td></tr>
                   )}
                 </tbody>
               </table>
             </div>
           </div>
         </div>
        )}

        {activeTab === 'api_keys' && (
           <div>
             <h3>API Kalitlar va Rate Limitlar</h3>
             <p style={{ color: '#64748b' }}>Tashqi tizimlar bilan integratsiya uchun API kalitlarini boshqarish (Tez orada).</p>
           </div>
        )}

        {activeTab === '2fa' && (
           <div>
             <h3>2FA (Ikki bosqichli autentifikatsiya) Sozlamalari</h3>
             <p style={{ color: '#64748b' }}>Adminlar uchun 2FA majburiy qilish yoki foydalanuvchilar uchun yoqish/o'chirish (Tez orada).</p>
           </div>
        )}
      </div>
    </div>
  );
}
