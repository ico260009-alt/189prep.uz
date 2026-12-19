// Autosave for an exam session: queues each changed question (answer, flag, time spent),
// sends batches 800 ms after the last change, retries with back-off when offline, keeps
// unsent changes in localStorage so a reload or crash loses nothing, and reports a status
// for the save indicator. The server orders writes by `seq`, so a late request can never
// overwrite a newer answer.
import { useCallback, useEffect, useRef, useState } from 'react';
import { examApi } from '../../lib/examApiClient';
import { backoffMs, createSequencer } from '../../lib/examLogic';

const DEBOUNCE_MS = 800;
const pendingKey = (sessionId) => `exam_pending:${sessionId}`;

function readPending(sessionId) {
  try {
    const raw = localStorage.getItem(pendingKey(sessionId));
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}
function writePending(sessionId, pending) {
  try {
    if (Object.keys(pending).length === 0) localStorage.removeItem(pendingKey(sessionId));
    else localStorage.setItem(pendingKey(sessionId), JSON.stringify(pending));
  } catch { /* storage full or blocked: the server copy is still the source of truth */ }
}
export function clearPending(sessionId) {
  try { localStorage.removeItem(pendingKey(sessionId)); } catch { /* ignore */ }
}

// status: 'idle' | 'saving' | 'saved' | 'offline' | 'error' | 'closed'
export function useExamAutosave(sessionId, { enabled = true, onState, onClosed } = {}) {
  const [status, setStatus] = useState('idle');
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const pending = useRef({});          // questionId -> item not yet acknowledged
  const inFlight = useRef(false);
  const timer = useRef(null);
  const attempt = useRef(0);
  const nextSeq = useRef(createSequencer());
  const cb = useRef({ onState, onClosed });
  cb.current = { onState, onClosed };

  const schedule = useCallback((delay) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { flushRef.current(); }, delay);
  }, []);

  const flush = useCallback(async () => {
    if (!sessionId || !enabled || inFlight.current) return;
    const batch = Object.values(pending.current);
    if (batch.length === 0) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus('offline');
      return; // the 'online' listener flushes again
    }
    inFlight.current = true;
    setStatus('saving');
    try {
      const data = await examApi.save(sessionId, batch.slice(0, 200));
      // Drop only what was sent and not edited since (same seq).
      for (const it of batch.slice(0, 200)) {
        if (pending.current[it.questionId]?.seq === it.seq) delete pending.current[it.questionId];
      }
      writePending(sessionId, pending.current);
      attempt.current = 0;
      setLastSavedAt(Date.now());
      setStatus(Object.keys(pending.current).length ? 'saving' : 'saved');
      if (data?.state) cb.current.onState?.(data.state);
      if (Object.keys(pending.current).length) schedule(50);
    } catch (err) {
      if (err.status === 409 || err.status === 404) {
        setStatus('closed');
        cb.current.onClosed?.(err.code || 'closed', err);
      } else if (err.status === 400) {
        // A rejected item (e.g. an invalid value) must not block the others forever.
        for (const it of batch) delete pending.current[it.questionId];
        writePending(sessionId, pending.current);
        setStatus('error');
      } else {
        setStatus(err.code === 'network' ? 'offline' : 'error');
        schedule(backoffMs(attempt.current++));
      }
    } finally {
      inFlight.current = false;
    }
  }, [sessionId, enabled, schedule]);
  const flushRef = useRef(flush);
  flushRef.current = flush;

  // Restore unsent changes from a previous page load of this session.
  useEffect(() => {
    if (!sessionId) return undefined;
    pending.current = readPending(sessionId);
    if (Object.keys(pending.current).length) schedule(0);
    const online = () => schedule(0);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      clearTimeout(timer.current);
    };
  }, [sessionId, schedule]);

  // Send what is left when the page is hidden or closed.
  useEffect(() => {
    if (!sessionId) return undefined;
    const onHide = () => {
      const batch = Object.values(pending.current);
      if (batch.length && enabled) examApi.save(sessionId, batch.slice(0, 200), { keepalive: true }).catch(() => {});
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [sessionId, enabled]);

  const queue = useCallback((questionId, { answer, flagged, timeSpentMs }) => {
    if (!sessionId) return;
    pending.current[questionId] = {
      questionId,
      answer: answer === undefined ? null : answer,
      flagged: !!flagged,
      timeSpentMs: Math.max(0, Math.round(timeSpentMs || 0)),
      seq: nextSeq.current(),
    };
    writePending(sessionId, pending.current);
    setStatus((s) => (s === 'closed' ? s : 'saving'));
    schedule(DEBOUNCE_MS);
  }, [sessionId, schedule]);

  const hasPending = useCallback(() => Object.keys(pending.current).length > 0, []);
  const pendingItems = useCallback(() => ({ ...pending.current }), []);

  return { status, lastSavedAt, queue, flush, hasPending, pendingItems };
}
