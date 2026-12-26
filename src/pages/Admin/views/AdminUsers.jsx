import React, { useState, useEffect, useRef } from 'react';
import { Search, Ban, BarChart2 } from 'lucide-react';
import Modal from '../../../components/ui/Modal';
import { PageHead, LoadingState, ErrorState } from '../../../components/ui/States';
import { formatDay, formatDayTime } from '../../../lib/format';
import { useAdminFeedback } from '../useAdminFeedback';
import { allRows } from '../queries';
import { supabase } from '../../../lib/supabase';
import { tierLabel } from '../../../data/plans';
import { renewalExpiry, tashkentDate, endOfTashkentDay } from '../../../../shared/subscriptionRenewal.js';

// Subscription actions in the admin form. Renewals go through the database function
// admin_renew_subscription() (migration 006), which applies the renewal policy atomically.
const PLAN_ACTIONS = {
  pro_monthly: { kind: 'renew', months: 1 },
  pro_quarterly: { kind: 'renew', months: 3 },
  free: { kind: 'cancel' },
  manual: { kind: 'manual' },
};
const newRequestId = () => crypto.randomUUID();

// The database refuses to remove the last active admin (migration 011).
const lastAdminError = (error) => (/Last active admin/.test(error.message)
  ? new Error('bu oxirgi faol admin. Avval boshqa foydalanuvchini admin qiling') : error);

export default function AdminUsers() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterRole, setFilterRole] = useState('all'); // all, admin, user
  const [filterStatus, setFilterStatus] = useState('all'); // all, active, suspended
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Modals state
  const [selectedUser, setSelectedUser] = useState(null);
  const [activeTab, setActiveTab] = useState('overview'); // overview, analytics, security
  const [newPlan, setNewPlan] = useState('');
  const [newPlanExpiry, setNewPlanExpiry] = useState('');
  const [isSavingPlan, setIsSavingPlan] = useState(false);
  // One id per intended renewal: a double click or a retry re-sends the same id, and the
  // database applies it only once. A new id is issued after each completed renewal.
  const renewalRequestId = useRef(newRequestId());
  const savingRef = useRef(false); // synchronous guard: state updates land too late for a fast double click
  
  // User details state
  const [userDetails, setUserDetails] = useState({
    attempts: [],
    sessions: [],
    loginLogs: [],
    stats: { totalAttempts: 0, correctAttempts: 0, examsTaken: 0 }
  });
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const { confirm, notify, feedbackUi } = useAdminFeedback();

  const fetchUsers = async () => {
    try {
      setUsers(await allRows(() => supabase
        .from('profiles')
        .select('*')
        .order('role', { ascending: false })
        .order('id')));
      setLoadError('');
    } catch (err) {
      console.error('Error fetching users:', err);
      setLoadError(err?.message || "Foydalanuvchilarni yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();

    const channel = supabase
      .channel('admin-users')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
         fetchUsers();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const toggleRole = async (userId, currentRole) => {
    const newRole = currentRole === 'admin' ? 'user' : 'admin';
    const ok = await confirm(
      newRole === 'admin'
        ? "Bu foydalanuvchi admin paneliga to'liq kira oladi: obunalar, testlar va boshqa foydalanuvchilar. Admin qilinsinmi?"
        : "Foydalanuvchi admin huquqini yo'qotadi. Davom etilsinmi?",
      { title: newRole === 'admin' ? 'Admin huquqini berish' : 'Admin huquqini olish', confirmLabel: newRole === 'admin' ? 'Admin qilish' : 'Huquqni olish', danger: newRole !== 'admin' },
    );
    if (!ok) return;
    try {
      const { error } = await supabase.from('profiles').update({ role: newRole }).eq('id', userId);
      if (error) throw lastAdminError(error);
      setUsers((list) => list.map((u) => (u.id === userId ? { ...u, role: newRole } : u)));
      notify(newRole === 'admin' ? 'Admin huquqi berildi' : 'Admin huquqi olindi');
      if (selectedUser?.id === userId) setSelectedUser({ ...selectedUser, role: newRole });
      fetchUsers();
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    }
  };

  const toggleSuspend = async (userId, isSuspended) => {
    const ok = await confirm(
      isSuspended ? 'Foydalanuvchi yana tizimdan foydalana oladi.' : "Foydalanuvchi tizimga kira olmaydi va obunasi ishlamaydi. Natijalari saqlanib qoladi.",
      { title: isSuspended ? 'Blokdan chiqarish' : 'Bloklash', confirmLabel: isSuspended ? 'Blokdan chiqarish' : 'Bloklash', danger: !isSuspended },
    );
    if (!ok) return;
    try {
      const { error } = await supabase.from('profiles').update({ is_suspended: !isSuspended }).eq('id', userId);
      if (error) throw lastAdminError(error);
      setUsers((list) => list.map((u) => (u.id === userId ? { ...u, is_suspended: !isSuspended } : u)));
      notify(isSuspended ? 'Blokdan chiqarildi' : 'Bloklandi');
      if (selectedUser?.id === userId) setSelectedUser({ ...selectedUser, is_suspended: !isSuspended });
      fetchUsers();
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    }
  };

  // There is deliberately no "reset results" action: students' exam history is kept.

  const handleChangePlan = async (e) => {
    e.preventDefault();
    if (!selectedUser || savingRef.current) return;
    const action = PLAN_ACTIONS[newPlan];
    if (!action) return;

    savingRef.current = true;
    setIsSavingPlan(true);
    try {
      let updated;
      if (action.kind === 'renew') {
        const renew = (allowRecent) => supabase.rpc('admin_renew_subscription', {
          p_user_id: selectedUser.id,
          p_months: action.months,
          p_request_id: renewalRequestId.current,
          p_allow_recent: allowRecent,
        });
        let { data, error } = await renew(false);
        if (error && /recent_renewal/.test(error.message || '')) {
          const again = await confirm("Bu foydalanuvchi obunasi 10 daqiqa ichida allaqachon uzaytirilgan. Yana uzaytirilsinmi?", { title: 'Qayta uzaytirish', confirmLabel: 'Yana uzaytirish' });
          if (!again) return;
          ({ data, error } = await renew(true));
        }
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        updated = { subscription_tier: 'pro', subscription_until: row.new_until };
        renewalRequestId.current = newRequestId();
        notify(`Obuna uzaytirildi: ${tashkentDate(row.new_until)} gacha.`);
      } else if (action.kind === 'cancel') {
        const ok = await confirm("Obuna bekor qilinib, foydalanuvchi Bepul ta'rifga o'tkaziladi. Qolgan muddat yo'qoladi.", { title: 'Obunani bekor qilish', confirmLabel: 'Bekor qilish', danger: true });
        if (!ok) return;
        updated = { subscription_tier: 'free', subscription_until: null };
        const { error } = await supabase.from('profiles').update(updated).eq('id', selectedUser.id);
        if (error) throw error;
        notify("Foydalanuvchi Bepul ta'rifga o'tkazildi.");
      } else {
        // Manual correction of the expiry date (mistakes, compensation). Valid through the
        // end of the chosen day, Tashkent time.
        if (!newPlanExpiry) { notify('Sanani tanlang.', 'error'); return; }
        updated = { subscription_tier: 'pro', subscription_until: endOfTashkentDay(newPlanExpiry).toISOString() };
        const { error } = await supabase.from('profiles').update(updated).eq('id', selectedUser.id);
        if (error) throw error;
        notify('Muddat tuzatildi.');
      }

      fetchUsers();
      setSelectedUser({ ...selectedUser, ...updated });
      setNewPlan('');
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    } finally {
      savingRef.current = false;
      setIsSavingPlan(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!selectedUser?.email) { notify("Foydalanuvchida email yo'q", 'error'); return; }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(selectedUser.email, { redirectTo: `${window.location.origin}/reset-password` });
      if (error) throw error;
      notify(`Parolni tiklash havolasi ${selectedUser.email} ga yuborildi`);
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    }
  };

  const openUserDetails = async (user) => {
    setSelectedUser(user);
    setActiveTab('overview');
    // No action is preselected, so saving never renews by accident.
    setNewPlan('');
    setNewPlanExpiry(tashkentDate(user.subscription_until));
    renewalRequestId.current = newRequestId();
    
    setDetailsLoading(true);
    try {
      const attempts = await allRows(() => supabase.from('attempts').select('id, is_correct').eq('user_id', user.id).order('id'));
      const { data: sessions } = await supabase.from('test_sessions').select('score, completed_at, mock_tests(title)').is('learning_kind', null).eq('user_id', user.id).order('completed_at', { ascending: false });
      const { data: loginLogs } = await supabase.from('login_logs').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(20);

      let totalAttempts = 0;
      let correctAttempts = 0;
      let examsTaken = sessions ? sessions.length : 0;

      if (attempts) {
        totalAttempts = attempts.length;
        correctAttempts = attempts.filter(a => a.is_correct).length;
      }

      setUserDetails({
        attempts: attempts || [],
        sessions: sessions || [],
        loginLogs: loginLogs || [],
        stats: { totalAttempts, correctAttempts, examsTaken }
      });
    } catch(err) {
      console.error(err);
    } finally {
      setDetailsLoading(false);
    }
  };

  const filteredUsers = users.filter(u => {
    const matchesSearch = (u.full_name?.toLowerCase().includes(searchTerm.toLowerCase())) ||
                          (u.email?.toLowerCase().includes(searchTerm.toLowerCase())) ||
                          (u.id?.includes(searchTerm));
    const matchesRole = filterRole === 'all' || u.role === filterRole;
    const matchesStatus = filterStatus === 'all' || (filterStatus === 'suspended' ? u.is_suspended : !u.is_suspended);
    
    return matchesSearch && matchesRole && matchesStatus;
  });

  const totalPages = Math.ceil(filteredUsers.length / itemsPerPage);
  const paginatedUsers = filteredUsers.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  useEffect(() => { setCurrentPage(1); }, [searchTerm, filterRole, filterStatus]);

  const renewalPreview = PLAN_ACTIONS[newPlan]?.kind === 'renew' && selectedUser
    ? renewalExpiry(selectedUser, PLAN_ACTIONS[newPlan].months)
    : null;
  const accuracy = userDetails.stats.totalAttempts
    ? Math.round((userDetails.stats.correctAttempts / userDetails.stats.totalAttempts) * 100)
    : null;

  return (
    <div className="page fade-in">
      <PageHead title="Foydalanuvchilar" lead="Ro‘yxatdan o‘tganlar, obunalar, rollar va bloklash." />
      {feedbackUi}

      <div className="admin-filters" style={{ marginBottom: 'var(--space-md)' }}>
        <label className="input-affix admin-search" style={{ flex: '1 1 260px' }}>
          <Search size={16} aria-hidden="true" />
          <span className="visually-hidden">Qidirish</span>
          <input type="search" className="input" placeholder="Ism, email yoki ID" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
        </label>
        <label>
          <span className="visually-hidden">Rol</span>
          <select className="select" value={filterRole} onChange={(e) => setFilterRole(e.target.value)}>
            <option value="all">Barcha rollar</option>
            <option value="admin">Admin</option>
            <option value="user">O‘quvchi</option>
          </select>
        </label>
        <label>
          <span className="visually-hidden">Holat</span>
          <select className="select" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
            <option value="all">Barcha holatlar</option>
            <option value="active">Faol</option>
            <option value="suspended">Bloklangan</option>
          </select>
        </label>
        {!loading && <span className="t-small t-muted fig">{filteredUsers.length} ta</span>}
      </div>

      {loading && <LoadingState />}
      {!loading && loadError && <ErrorState title="Yuklab bo'lmadi" body={loadError} onRetry={fetchUsers} />}
      {!loading && !loadError && (
        <section className="panel panel--flush">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Foydalanuvchi</th>
                  <th scope="col">Ro‘yxatdan o‘tgan</th>
                  <th scope="col">Holat</th>
                  <th scope="col">Ta’rif</th>
                  <th scope="col">Rol</th>
                  <th scope="col"><span className="visually-hidden">Amallar</span></th>
                </tr>
              </thead>
              <tbody>
                {paginatedUsers.map((u) => (
                  <tr key={u.id} data-hidden={u.is_suspended || undefined}>
                    <td>
                      <div className="t-strong">{u.full_name || 'Ism kiritilmagan'}</div>
                      <div className="t-xs t-muted">{u.email || 'Email yo‘q'}</div>
                    </td>
                    <td className="t-small">{u.created_at ? formatDay(u.created_at, 'uz', { year: true }) : '—'}</td>
                    <td>{u.is_suspended ? <span className="tag tag--error">Bloklangan</span> : <span className="tag">Faol</span>}</td>
                    <td>
                      <span className={`tag ${u.subscription_tier && u.subscription_tier !== 'free' ? 'tag--ink' : ''}`}>{tierLabel(u.subscription_tier || 'free')}</span>
                      {u.subscription_until && u.subscription_tier !== 'free' && <div className="t-xs t-muted">{tashkentDate(u.subscription_until)} gacha</div>}
                    </td>
                    <td>{u.role === 'admin' ? <span className="tag tag--ink">Admin</span> : <span className="t-small t-muted">O‘quvchi</span>}</td>
                    <td>
                      <div className="admin-actions" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn--ghost btn--icon btn--sm" title="Batafsil ma'lumot" aria-label={`${u.full_name || u.email}: batafsil`} onClick={() => openUserDetails(u)}><BarChart2 size={16} /></button>
                        {u.role !== 'admin' && (
                          <button type="button" className="btn btn--ghost btn--icon btn--sm" title={u.is_suspended ? 'Blokdan chiqarish' : 'Bloklash'} aria-label={`${u.full_name || u.email}: ${u.is_suspended ? 'blokdan chiqarish' : 'bloklash'}`} onClick={() => toggleSuspend(u.id, u.is_suspended)}><Ban size={16} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && <tr><td colSpan="6" className="t-muted">Mos foydalanuvchi topilmadi.</td></tr>}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="cluster admin-pager">
              <button type="button" className="btn btn--sm" disabled={currentPage === 1} onClick={() => setCurrentPage((p) => p - 1)}>Oldingi</button>
              <span className="t-small t-muted fig">{currentPage} / {totalPages}</span>
              <button type="button" className="btn btn--sm" disabled={currentPage === totalPages} onClick={() => setCurrentPage((p) => p + 1)}>Keyingi</button>
            </div>
          )}
        </section>
      )}

      <Modal open={!!selectedUser} onClose={() => setSelectedUser(null)} title={selectedUser?.full_name || 'Ismsiz foydalanuvchi'} width="860px">
        {selectedUser && (
          <div className="admin-detail">
            <dl className="kv">
              <dt>Email</dt><dd>{selectedUser.email || '—'}</dd>
              <dt>ID</dt><dd className="fig t-small" style={{ overflowWrap: 'anywhere' }}>{selectedUser.id}</dd>
            </dl>

            <div className="groove" role="tablist" aria-label="Foydalanuvchi bo‘limlari">
              {[['overview', 'Obuna va amallar'], ['analytics', 'Natijalar'], ['security', 'Kirishlar']].map(([id, label]) => (
                <button key={id} type="button" role="tab" className="admin-tab" aria-selected={activeTab === id} onClick={() => setActiveTab(id)}>{label}</button>
              ))}
            </div>

            {detailsLoading && <LoadingState />}

            {!detailsLoading && activeTab === 'overview' && (
              <div className="grid-2">
                <section className="well stack" aria-labelledby="sub-manage">
                  <h3 id="sub-manage">Obunani boshqarish</h3>
                  <form onSubmit={handleChangePlan} className="stack">
                    <p className="t-small">
                      Hozirgi: <strong>{tierLabel(selectedUser.subscription_tier)}</strong>
                      {selectedUser.subscription_until ? `, ${tashkentDate(selectedUser.subscription_until)} gacha` : ''}
                    </p>
                    <label className="field">
                      <span className="label">Amal</span>
                      <select className="select" value={newPlan} onChange={(e) => setNewPlan(e.target.value)}>
                        <option value="">Tanlang</option>
                        <option value="pro_monthly">Pro, 1 oy (to‘lov)</option>
                        <option value="pro_quarterly">Pro, 3 oy (to‘lov)</option>
                        <option value="free">Bepul ta’rifga o‘tkazish</option>
                        <option value="manual">Muddatni qo‘lda tuzatish</option>
                      </select>
                    </label>
                    {renewalPreview && (
                      <p data-testid="renewal-preview" className="notice">
                        <span>
                          {renewalPreview.basis === 'extend_active'
                            ? `Obuna faol: yangi muddat joriy muddat tugashidan (${tashkentDate(renewalPreview.startsAt)}) qo'shiladi.`
                            : "Faol obuna yo'q: yangi muddat bugundan boshlanadi."}
                          <br />Yangi tugash sanasi: <strong>{tashkentDate(renewalPreview.newUntil)}</strong> (saqlash paytida qayta hisoblanadi)
                        </span>
                      </p>
                    )}
                    {newPlan === 'manual' && (
                      <label className="field">
                        <span className="label">Amal qilish muddati</span>
                        <input type="date" className="input" value={newPlanExpiry} onChange={(e) => setNewPlanExpiry(e.target.value)} />
                        <span className="help">Shu kun oxirigacha, Toshkent vaqti.</span>
                      </label>
                    )}
                    <button type="submit" className="btn btn--primary" disabled={!newPlan || isSavingPlan}>{isSavingPlan ? 'Saqlanmoqda…' : 'Saqlash'}</button>
                  </form>
                </section>

                <section className="well stack" aria-labelledby="quick-actions">
                  <h3 id="quick-actions">Amallar</h3>
                  <div className="stack stack-sm">
                    <button type="button" className="btn" onClick={handlePasswordReset} disabled={!selectedUser.email}>Parolni tiklash havolasini yuborish</button>
                    <button type="button" className="btn" onClick={() => toggleRole(selectedUser.id, selectedUser.role)}>
                      {selectedUser.role === 'admin' ? 'Admin huquqini olish' : 'Admin qilish'}
                    </button>
                    {selectedUser.role !== 'admin' && (
                      <button type="button" className={`btn ${selectedUser.is_suspended ? '' : 'btn--danger'}`} onClick={() => toggleSuspend(selectedUser.id, selectedUser.is_suspended)}>
                        {selectedUser.is_suspended ? 'Blokdan chiqarish' : 'Bloklash'}
                      </button>
                    )}
                  </div>
                  <p className="t-xs t-muted">O‘quvchi natijalari o‘chirilmaydi: imtihon tarixi saqlanadi.</p>
                </section>
              </div>
            )}

            {!detailsLoading && activeTab === 'analytics' && (
              <div className="stack">
                <dl className="stats">
                  <div className="stat"><dt className="stat__label">Topshirilgan testlar</dt><dd className="stat__value">{userDetails.stats.examsTaken}</dd></div>
                  <div className="stat"><dt className="stat__label">Javob berilgan savollar</dt><dd className="stat__value">{userDetails.stats.totalAttempts}</dd></div>
                  <div className="stat"><dt className="stat__label">To‘g‘ri</dt><dd className="stat__value">{userDetails.stats.correctAttempts}</dd></div>
                  <div className="stat"><dt className="stat__label">Aniqlik</dt><dd className="stat__value">{accuracy === null ? '—' : `${accuracy}%`}</dd></div>
                </dl>
                <h3>Testlar tarixi</h3>
                {userDetails.sessions.length > 0 ? (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th scope="col">Sana</th><th scope="col">Test</th><th scope="col" className="num">Ball</th></tr></thead>
                      <tbody>
                        {userDetails.sessions.map((s, i) => (
                          <tr key={i}>
                            <td className="t-small">{formatDayTime(s.completed_at, 'uz')}</td>
                            <td>{s.mock_tests?.title || 'Noma’lum'}</td>
                            <td className="num fig">{s.score}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="t-muted">Hali test topshirmagan.</p>}
              </div>
            )}

            {!detailsLoading && activeTab === 'security' && (
              <div className="stack">
                <h3>Oxirgi 20 ta kirish</h3>
                {userDetails.loginLogs.length > 0 ? (
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th scope="col">Sana</th><th scope="col">IP</th><th scope="col">Qurilma</th><th scope="col">Holat</th></tr></thead>
                      <tbody>
                        {userDetails.loginLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="t-small" style={{ whiteSpace: 'nowrap' }}>{formatDayTime(log.created_at, 'uz')}</td>
                            <td className="fig t-small">{log.ip_address}</td>
                            <td className="t-small truncate" style={{ maxWidth: '30ch' }} title={log.user_agent}>{log.user_agent || '—'}</td>
                            <td>{log.success ? <span className="tag tag--success">Kirdi</span> : <span className="tag tag--error" title={log.reason || ''}>Rad etildi</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="t-muted">Kirish yozuvlari yo‘q.</p>}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
