import React, { useState, useEffect } from 'react';
import { Send } from 'lucide-react';
import { PageHead, LoadingState, EmptyState } from '../../../components/ui/States';
import { useAdminFeedback } from '../useAdminFeedback';
import { supabase } from '../../../lib/supabase';

export default function AdminNotifications() {
  const [activeTab, setActiveTab] = useState('system'); // 'system' or 'send'
  
  // Send tab state
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetType, setTargetType] = useState('all');
  const [targetEmail, setTargetEmail] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [statusMsg, setStatusMsg] = useState({ text: '', type: '' });

  // System tab state
  const [systemEvents, setSystemEvents] = useState([]);
  const [loadingEvents, setLoadingEvents] = useState(true);
  const [eventsError, setEventsError] = useState('');
  const { confirm, feedbackUi } = useAdminFeedback();

  useEffect(() => {
    if (activeTab === 'system') {
      fetchSystemEvents();
    }
  }, [activeTab]);

  const fetchSystemEvents = async () => {
    setLoadingEvents(true);
    setEventsError('');
    try {
      // 1. Fetch recent user registrations
      const { data: recentUsers, error: usersErr } = await supabase
        .from('profiles')
        .select('id, full_name, created_at')
        .order('created_at', { ascending: false })
        .limit(20);
      if (usersErr) throw usersErr;

      // 2. Fetch recent paid transactions
      // Handle case where transactions table might not exist yet gracefully
      let recentTransactions = [];
      try {
        const { data: txs, error: txErr } = await supabase
          .from('transactions')
          .select('id, amount, plan_months, created_at, status, user_id, profiles(full_name)')
          .eq('status', 'paid')
          .order('created_at', { ascending: false })
          .limit(20);
        if (!txErr && txs) recentTransactions = txs;
      } catch (e) {
        console.warn("Transactions table might not exist or error fetching.", e);
      }

      // 3. Fetch error reports
      let recentReports = [];
      try {
        const { data: reports, error: reportsErr } = await supabase
          .from('error_reports')
          .select('id, message, created_at, user_id, profiles(full_name), mock_tests(title), questions(text, order_num)')
          .order('created_at', { ascending: false })
          .limit(20);
        if (!reportsErr && reports) recentReports = reports;
      } catch (e) {
        console.warn("Error reports table might not exist.", e);
      }

      const events = [];

      if (recentUsers) {
        recentUsers.forEach(u => {
          events.push({
            id: `user-${u.id}`,
            type: 'new_user',
            title: "Yangi foydalanuvchi",
            description: `${u.full_name || 'Noma\'lum'} ro'yxatdan o'tdi.`,
            date: u.created_at ? new Date(u.created_at) : new Date(),
          });
        });
      }

      recentTransactions.forEach(tx => {
        events.push({
          id: `tx-${tx.id}`,
          type: 'new_payment',
          title: "Yangi xarid",
          description: `${tx.profiles?.full_name || 'Foydalanuvchi'} ${tx.amount} UZS to'ladi (${tx.plan_months} oylik).`,
          date: new Date(tx.created_at),
        });
      });

      recentReports.forEach(r => {
        let qInfo = '';
        if (r.questions) {
          const qText = (r.questions.text || '').replace(/<[^>]+>/g, '').substring(0, 30);
          qInfo = ` (Savol ${r.questions.order_num || '?'}: ${qText}...)`;
        }
        
        events.push({
          id: `report-${r.id}`,
          type: 'error_report',
          title: `Xatolik: ${r.mock_tests?.title || 'Test'}${qInfo}`,
          description: `Foydalanuvchi (${r.profiles?.full_name || 'Noma\'lum'}): "${r.message}"`,
          date: new Date(r.created_at),
        });
      });

      // Sort combined events by date desc
      events.sort((a, b) => b.date - a.date);

      setSystemEvents(events);
    } catch (err) {
      console.error("Error fetching system events", err);
      setEventsError(err?.message || "Hodisalarni yuklab bo'lmadi");
    } finally {
      setLoadingEvents(false);
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) {
      setStatusMsg({ text: 'Sarlavha va xabar kiritilishi shart!', type: 'error' });
      return;
    }
    
    setIsSending(true);
    setStatusMsg({ text: '', type: '' });

    try {
      let targetUserIds = [];

      if (targetType === 'all') {
        const { data: users, error } = await supabase.from('profiles').select('id');
        if (error) throw error;
        targetUserIds = users.map(u => u.id);
      } else {
        if (!targetEmail.trim()) {
          setStatusMsg({ text: 'Foydalanuvchi IDsi kiritilishi shart!', type: 'error' });
          setIsSending(false);
          return;
        }
        const { data: user, error } = await supabase.from('profiles').select('id').eq('id', targetEmail).single();
        if (error || !user) {
          setStatusMsg({ text: 'Bunday IDga ega foydalanuvchi topilmadi.', type: 'error' });
          setIsSending(false);
          return;
        }
        targetUserIds = [user.id];
      }

      if (targetType === 'all') {
        const ok = await confirm(`Xabar ${targetUserIds.length} ta foydalanuvchiga yuboriladi. Yuborilgan xabarni qaytarib bo'lmaydi.`, { title: 'Hammaga yuborilsinmi?', confirmLabel: 'Yuborish' });
        if (!ok) { setIsSending(false); return; }
      }

      if (targetUserIds.length === 0) {
        setStatusMsg({ text: 'Yuborish uchun foydalanuvchilar topilmadi.', type: 'error' });
        setIsSending(false);
        return;
      }

      const notificationsToInsert = targetUserIds.map(id => ({
        user_id: id,
        title: title.trim(),
        message: message.trim(),
        is_read: false
      }));

      const { error: insertError } = await supabase.from('notifications').insert(notificationsToInsert);

      if (insertError) throw insertError;

      setStatusMsg({ text: `Xabarnoma muvaffaqiyatli yuborildi! (${targetUserIds.length} ta foydalanuvchiga)`, type: 'success' });
      setTitle('');
      setMessage('');
      if (targetType !== 'all') setTargetEmail('');
      
    } catch (err) {
      console.error('Error sending notifications:', err);
      setStatusMsg({ text: `Xatolik yuz berdi: ${err.message || "Noma'lum xato"}`, type: 'error' });
    } finally {
      setIsSending(false);
    }
  };

  const timeAgo = (date) => {
    const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    const steps = [[31536000, 'yil'], [2592000, 'oy'], [86400, 'kun'], [3600, 'soat'], [60, 'daqiqa']];
    for (const [size, unit] of steps) {
      if (seconds >= size) return `${Math.floor(seconds / size)} ${unit} oldin`;
    }
    return 'hozirgina';
  };

  const KIND = {
    new_user: { label: 'Ro‘yxatdan o‘tish', tag: '' },
    new_payment: { label: 'To‘lov', tag: 'tag--success' },
    error_report: { label: 'Xato xabari', tag: 'tag--error' },
  };

  return (
    <div className="page fade-in">
      <PageHead
        title="Xabarnomalar"
        lead="So‘nggi hodisalar va o‘quvchilarga xabar yuborish."
        actions={
          <div className="groove" role="group" aria-label="Bo‘lim">
            <button type="button" aria-pressed={activeTab === 'system'} onClick={() => setActiveTab('system')}>Hodisalar</button>
            <button type="button" aria-pressed={activeTab === 'send'} onClick={() => setActiveTab('send')}>Xabar yuborish</button>
          </div>
        }
      />
      {feedbackUi}

      {activeTab === 'system' && (
        <section className="panel admin-narrow" aria-labelledby="ev-title">
          <div className="cluster-between panel__head">
            <h2 id="ev-title" className="t-section">So‘nggi hodisalar</h2>
            <span className="t-small t-muted">Har turdan oxirgi 20 tasi</span>
          </div>
          {loadingEvents && <LoadingState />}
          {!loadingEvents && eventsError && <p className="notice notice--error" role="alert">{eventsError}</p>}
          {!loadingEvents && !eventsError && systemEvents.length === 0 && (
            <EmptyState title="Hodisa yo‘q" body="Ro‘yxatdan o‘tishlar, to‘lovlar va xato xabarlari shu yerda chiqadi." />
          )}
          {!loadingEvents && !eventsError && systemEvents.length > 0 && (
            <ol className="list-plain divided">
              {systemEvents.map((event) => (
                <li key={event.id} className="admin-event">
                  <div className="cluster-between">
                    <span className={`tag ${KIND[event.type]?.tag || ''}`}>{KIND[event.type]?.label || event.type}</span>
                    <time className="t-xs t-muted" dateTime={event.date.toISOString()}>{timeAgo(event.date)}</time>
                  </div>
                  <p className="t-strong">{event.title}</p>
                  <p className="t-small t-muted">{event.description}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {activeTab === 'send' && (
        <section className="panel admin-narrow" aria-labelledby="send-title">
          <h2 id="send-title" className="t-section panel__head">Yangi xabar</h2>
          {statusMsg.text && (
            <p className={`notice ${statusMsg.type === 'error' ? 'notice--error' : 'notice--success'}`} role={statusMsg.type === 'error' ? 'alert' : 'status'}>
              {statusMsg.text}
            </p>
          )}
          <form onSubmit={handleSend} className="stack">
            <fieldset className="field">
              <legend className="label">Kimga</legend>
              <div className="groove" role="radiogroup">
                <button type="button" role="radio" aria-checked={targetType === 'all'} onClick={() => setTargetType('all')}>Hamma foydalanuvchiga</button>
                <button type="button" role="radio" aria-checked={targetType === 'specific'} onClick={() => setTargetType('specific')}>Bitta foydalanuvchiga</button>
              </div>
            </fieldset>

            {targetType === 'specific' && (
              <label className="field">
                <span className="label">Foydalanuvchi ID (UUID)</span>
                <input type="text" className="input fig" value={targetEmail} onChange={(e) => setTargetEmail(e.target.value)} placeholder="550e8400-e29b-41d4-a716-446655440000" required />
                <span className="help">Foydalanuvchilar bo‘limidagi kartada ko‘rinadi.</span>
              </label>
            )}

            <label className="field">
              <span className="label">Sarlavha</span>
              <input type="text" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Yangi mock test qo‘shildi" required maxLength={120} />
            </label>

            <label className="field">
              <span className="label">Xabar</span>
              <textarea className="textarea" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Yangi variantni bugundan ishlashingiz mumkin." required rows={5} />
            </label>

            <div className="cluster" style={{ justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn--primary" disabled={isSending}>
                <Send size={16} aria-hidden="true" /> {isSending ? 'Yuborilmoqda…' : 'Yuborish'}
              </button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
