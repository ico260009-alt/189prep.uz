// Admin: completed attempts of one test, with score distribution and average time.
// Read-only. Admins read test_sessions through the "Admins manage sessions" policy; a
// completed score cannot be changed through the API (trigger, migration 009).
import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../../../components/ui/Modal';
import { LoadingState, ErrorState, EmptyState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';
import { formatDayTime } from '../../../lib/format';

const fmtTime = (s) => (s ? `${Math.floor(s / 60)} daq ${s % 60} s` : '—');

export default function AdminTestResults({ test, onClose }) {
  const [rows, setRows] = useState(null);
  const [names, setNames] = useState({});
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!test) return undefined;
    let ignore = false;
    (async () => {
      try {
        let res = await supabase.from('test_sessions')
          .select('id, user_id, score, max_score, correct_count, question_total, time_spent_seconds, submit_reason, completed_at')
          .eq('test_id', test.id).eq('status', 'completed').order('completed_at', { ascending: false }).limit(500);
        if (res.error) {
          res = await supabase.from('test_sessions').select('id, user_id, score, completed_at')
            .eq('test_id', test.id).eq('status', 'completed').order('completed_at', { ascending: false }).limit(500);
        }
        if (res.error) throw res.error;
        const ids = [...new Set((res.data || []).map((r) => r.user_id))].slice(0, 500);
        const profiles = ids.length ? await supabase.from('profiles').select('id, full_name, email').in('id', ids) : { data: [] };
        if (ignore) return;
        setRows(res.data || []);
        setNames(Object.fromEntries((profiles.data || []).map((p) => [p.id, p.full_name || p.email || p.id])));
      } catch (err) {
        console.error('Admin test results failed:', err);
        if (!ignore) setFailed(true);
      }
    })();
    return () => { ignore = true; };
  }, [test]);

  const summary = useMemo(() => {
    if (!rows || rows.length === 0) return null;
    const pct = rows.filter((r) => r.max_score > 0).map((r) => (Number(r.score) / Number(r.max_score)) * 100);
    const times = rows.map((r) => r.time_spent_seconds).filter(Boolean);
    const buckets = [0, 0, 0, 0, 0];
    for (const p of pct) buckets[Math.min(4, Math.floor(p / 20))] += 1;
    return {
      count: rows.length,
      average: pct.length ? Math.round(pct.reduce((a, b) => a + b, 0) / pct.length) : null,
      avgTime: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
      timeouts: rows.filter((r) => r.submit_reason === 'timeout').length,
      buckets,
    };
  }, [rows]);

  return (
    <Modal open={!!test} onClose={onClose} title={`Natijalar: ${test?.title || ''}`} width="760px">
      {failed ? <ErrorState title="Natijalarni yuklab bo‘lmadi" />
        : rows === null ? <LoadingState label="Yuklanmoqda…" />
          : rows.length === 0 ? <EmptyState title="Hali hech kim topshirmagan" />
            : (
              <div className="stack">
                <dl className="stats">
                  <div className="stat"><dt className="stat__label">Urinishlar</dt><dd className="stat__value fig">{summary.count}</dd></div>
                  <div className="stat"><dt className="stat__label">O‘rtacha</dt><dd className="stat__value fig">{summary.average === null ? '—' : `${summary.average}%`}</dd></div>
                  <div className="stat"><dt className="stat__label">O‘rtacha vaqt</dt><dd className="stat__value fig">{fmtTime(summary.avgTime)}</dd></div>
                  <div className="stat"><dt className="stat__label">Vaqt tugagan</dt><dd className="stat__value fig">{summary.timeouts}</dd></div>
                </dl>
                <div className="table-wrap">
                  <table className="table">
                    <caption className="visually-hidden">Natijalar taqsimoti</caption>
                    <thead><tr>{['0–19%', '20–39%', '40–59%', '60–79%', '80–100%'].map((b) => <th key={b} scope="col" className="num">{b}</th>)}</tr></thead>
                    <tbody><tr>{summary.buckets.map((n, i) => <td key={i} className="num fig">{n}</td>)}</tr></tbody>
                  </table>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th scope="col">O‘quvchi</th><th scope="col">Sana</th><th scope="col" className="num">Ball</th><th scope="col" className="num">To‘g‘ri</th><th scope="col" className="num">Vaqt</th></tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td className="t-small">{names[r.user_id] || r.user_id}</td>
                          <td className="t-small">{r.completed_at ? formatDayTime(r.completed_at, 'uz') : '—'}</td>
                          <td className="num fig">{r.score ?? '—'}{r.max_score ? ` / ${r.max_score}` : ''}</td>
                          <td className="num fig">{r.correct_count ?? '—'}{r.question_total ? ` / ${r.question_total}` : ''}</td>
                          <td className="num fig">{fmtTime(r.time_spent_seconds)}{r.submit_reason === 'timeout' ? ' ⏱' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
    </Modal>
  );
}
