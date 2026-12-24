import React, { useState, useEffect } from 'react';
import { Send } from 'lucide-react';
import { PageHead, LoadingState, EmptyState } from '../../../components/ui/States';
import { useAdminFeedback } from '../useAdminFeedback';
import { supabase } from '../../../lib/supabase';
import { allRows, profilesById } from '../queries';

// error_reports.status, and what can be done next with a report in that state.
const REPORT_STATUS = {
  open: { label: 'Ochiq', tag: 'tag--error', next: [['reviewed', 'Ko‘rib chiqildi'], ['resolved', 'Hal qilindi']] },
  reviewed: { label: 'Ko‘rilgan', tag: 'tag--warning', next: [['resolved', 'Hal qilindi'], ['open', 'Qayta ochish']] },
  resolved: { label: 'Hal qilingan', tag: 'tag--success', next: [['open', 'Qayta ochish']] },
};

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
  const [show, setShow] = useState('all'); // 'all', an event type, or a report status
  const [busyReport, setBusyReport] = useState(null);
  const { confirm, notify, feedbackUi } = useAdminFeedback();

  useEffect(() => {
    if (activeTab === 'system') {
      fetchSystemEvents();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, show]);

  const fetchSystemEvents = async () => {
    setLoadingEvents(true);
    setEventsError('');
    try {
      // Each source on its own: one that fails is named, the others are still shown.
      const failed = [];
      const read = async (label, query) => {
        const { data, error } = await query;
        if (error) { console.error(label, error); failed.push(`${label}: ${error.message}`); }
        return data || [];
      };
      const reportStatus = REPORT_STATUS[show] ? show : null;
      const want = (type) => show === 'all' || show === type || (type === 'error_report' && !!reportStatus);
      const none = Promise.resolve([]);
      let reportQuery = supabase
        .from('error_reports')
        .select('id, message, status, created_at, user_id, mock_tests(title), questions(text, order_num)')
        .order('created_at', { ascending: false })
        .limit(reportStatus ? 100 : 20);
      if (reportStatus) reportQuery = reportQuery.eq('status', reportStatus);
      const [recentUsers, recentTransactions, recentReports] = await Promise.all([
        want('new_user') ? read('Foydalanuvchilar', supabase.from('profiles').select('id, full_name, created_at')
          .order('created_at', { ascending: false }).limit(20)) : none,
        want('new_payment') ? read('To‘lovlar', supabase.from('transactions').select('id, amount, plan_months, created_at, status, user_id')
          .eq('status', 'paid').order('created_at', { ascending: false }).limit(20)) : none,
        want('error_report') ? read('Xato xabarlari', reportQuery) : none,
      ]);
      const names = await profilesById(supabase, [...recentTransactions, ...recentReports].map((x) => x.user_id));
      setEventsError(failed.join('; '));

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
          description: `${names.get(tx.user_id)?.full_name || 'Foydalanuvchi'} ${tx.amount} UZS to'ladi (${tx.plan_months} oylik).`,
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
          description: `Foydalanuvchi (${names.get(r.user_id)?.full_name || 'Noma\'lum'}): "${r.message}"`,
          date: new Date(r.created_at),
          reportId: r.id,
          status: r.status,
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

  const setReportStatus = async (event, status) => {
    setBusyReport(event.reportId);
    try {
      const { data, error } = await supabase.from('error_reports').update({ status }).eq('id', event.reportId).select('id, status');
      if (error) throw error;
      if (!data.length) throw new Error('xabar topilmadi');
      setSystemEvents((prev) => prev
        .map((x) => (x.id === event.id ? { ...x, status } : x))
        .filter((x) => !REPORT_STATUS[show] || x.status === show));
      notify(`Holat: ${REPORT_STATUS[status].label}`);
    } catch (err) {
      notify('Holatni o‘zgartirib bo‘lmadi: ' + err.message, 'error');
    } finally {
      setBusyReport(null);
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
        const users = await allRows(() => supabase.from('profiles').select('id').order('id'));
        targetUserIds = users.map(u => u.id);
      } else {
        if (!targetEmail.trim()) {
          setStatusMsg({ text: 'Foydalanuvchi IDsi kiritilishi shart!', type: 'error' });
          setIsSending(false);
          return;
        }
        const { data: user, error } = await supabase.from('profiles').select('id').eq('id', targetEmail.trim()).single();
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

      for (let sent = 0; sent < notificationsToInsert.length; sent += 500) {
        const { error: insertError } = await supabase.from('notifications').insert(notificationsToInsert.slice(sent, sent + 500));
        // Says how many already have the message, so a repeat is a decision and not a surprise.
        if (insertError) throw sent ? new Error(`${sent} ta foydalanuvchiga yuborildi, qolganlariga yuborilmadi: ${insertError.message}`) : insertError;
      }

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
            <label className="cluster t-small">
              <span className="visually-hidden">Ko‘rsatish</span>
              <select className="select" value={show} onChange={(e) => setShow(e.target.value)}>
                <option value="all">Hammasi, har turdan oxirgi 20 tasi</option>
                <option value="new_user">Ro‘yxatdan o‘tishlar</option>
                <option value="new_payment">To‘lovlar</option>
                <option value="error_report">Xato xabarlari</option>
                {Object.entries(REPORT_STATUS).map(([v, s]) => <option key={v} value={v}>Xato xabarlari: {s.label.toLowerCase()}</option>)}
              </select>
            </label>
          </div>
          {loadingEvents && <LoadingState />}
          {!loadingEvents && eventsError && <p className="notice notice--error" role="alert">{eventsError}</p>}
          {!loadingEvents && !eventsError && systemEvents.length === 0 && (
            <EmptyState title="Hodisa yo‘q" body="Ro‘yxatdan o‘tishlar, to‘lovlar va xato xabarlari shu yerda chiqadi." />
          )}
          {!loadingEvents && systemEvents.length > 0 && (
            <ol className="list-plain divided">
              {systemEvents.map((event) => (
                <li key={event.id} className="admin-event">
                  <div className="cluster-between">
                    <span className="cluster" style={{ gap: 'var(--space-xs)' }}>
                      <span className={`tag ${KIND[event.type]?.tag || ''}`}>{KIND[event.type]?.label || event.type}</span>
                      {event.status && <span className={`tag ${REPORT_STATUS[event.status]?.tag || ''}`}>{REPORT_STATUS[event.status]?.label || event.status}</span>}
                    </span>
                    <time className="t-xs t-muted" dateTime={event.date.toISOString()}>{timeAgo(event.date)}</time>
                  </div>
                  <p className="t-strong">{event.title}</p>
                  <p className="t-small t-muted">{event.description}</p>
                  {event.reportId && (
                    <div className="admin-actions">
                      {(REPORT_STATUS[event.status]?.next || []).map(([status, label]) => (
                        <button key={status} type="button" className="btn btn--sm" disabled={busyReport === event.reportId} onClick={() => setReportStatus(event, status)}>{label}</button>
                      ))}
                    </div>
                  )}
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
