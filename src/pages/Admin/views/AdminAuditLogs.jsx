import React, { useState, useEffect, useCallback } from 'react';
import { supabase } from '../../../lib/supabase';
import { PageHead, LoadingState, ErrorState, EmptyState } from '../../../components/ui/States';
import { formatDayTime } from '../../../lib/format';

function Json({ value }) {
  if (!value) return <span className="t-muted">—</span>;
  const text = JSON.stringify(value, null, 2);
  return (
    <details className="admin-json">
      <summary className="truncate fig">{JSON.stringify(value).slice(0, 48)}</summary>
      <pre className="fig">{text}</pre>
    </details>
  );
}

export default function AdminAuditLogs() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  const loadLogs = useCallback(async () => {
    try {
      const { data, error: err } = await supabase
        .from('admin_audit_logs')
        .select('id, action_type, table_name, record_id, old_data, new_data, created_at, ip_address, profiles(full_name, email)')
        .order('created_at', { ascending: false })
        .limit(100);
      if (err) throw err;
      setLogs(data || []);
      setError('');
    } catch (err) {
      console.error('Audit log error:', err);
      setError(err?.message || "Jurnalni yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLogs();
    const channel = supabase
      .channel('admin-audit-logs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_audit_logs' }, () => loadLogs())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [loadLogs]);

  const term = searchTerm.trim().toLowerCase();
  const filteredLogs = logs.filter((log) => !term
    || (log.action_type || '').toLowerCase().includes(term)
    || (log.table_name || '').toLowerCase().includes(term)
    || (log.profiles?.full_name || '').toLowerCase().includes(term));

  return (
    <div className="page fade-in">
      <PageHead title="Audit jurnali" lead="Adminlarning har bir o‘zgarishi: kim, qachon, nimani va qaysi IP’dan. Oxirgi 100 ta yozuv." />

      <div className="panel stack">
        <label className="field admin-search">
          <span className="visually-hidden">Qidirish</span>
          <input type="search" className="input" placeholder="Ism, amal yoki jadval bo‘yicha qidirish" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
        </label>

        {loading && <LoadingState />}
        {!loading && error && <ErrorState title="Yuklab bo'lmadi" body={error} onRetry={loadLogs} />}
        {!loading && !error && filteredLogs.length === 0 && (
          <EmptyState title={term ? 'Mos yozuv topilmadi' : 'Jurnal bo‘sh'} body={term ? 'Boshqa so‘z bilan qidirib ko‘ring.' : 'Adminlar biror narsani o‘zgartirganda shu yerda paydo bo‘ladi.'} />
        )}
        {!loading && !error && filteredLogs.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Kim</th>
                  <th scope="col">Qachon</th>
                  <th scope="col">Amal</th>
                  <th scope="col">Eski qiymat</th>
                  <th scope="col">Yangi qiymat</th>
                  <th scope="col">IP</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => (
                  <tr key={log.id}>
                    <td>
                      <div className="t-strong">{log.profiles?.full_name || 'Noma’lum'}</div>
                      <div className="t-xs t-muted">{log.profiles?.email}</div>
                    </td>
                    <td className="t-small" style={{ whiteSpace: 'nowrap' }}>{formatDayTime(log.created_at, 'uz')}</td>
                    <td>
                      <span className="tag">{(log.action_type || '').toLowerCase()}</span> <span className="t-small">{log.table_name}</span>
                      <div className="t-xs t-muted fig truncate" style={{ maxWidth: '22ch' }} title={log.record_id}>{log.record_id}</div>
                    </td>
                    <td><Json value={log.old_data} /></td>
                    <td><Json value={log.new_data} /></td>
                    <td className="fig t-small">{log.ip_address || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
