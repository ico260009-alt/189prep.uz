// Thin client for the exam API. Every call carries the user's Supabase access token;
// errors keep the HTTP status and the server's error code so callers can react to
// 'expired', 'paused', 'closed' and 'completed'.
import { supabase } from './supabase';
import { withRetry } from './retry.js';

export class ExamApiError extends Error {
  constructor(message, status, code, body) {
    super(message);
    this.status = status;
    this.code = code || null;
    this.body = body || null;
  }
}

async function token() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || '';
}

export async function examPost(path, body, { keepalive = false, signal } = {}) {
  const jwt = await token();
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body ?? {}),
      keepalive,
      signal,
    });
  } catch (err) {
    throw new ExamApiError(err?.message || 'Network error', 0, 'network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new ExamApiError(data?.code === 'retry' ? 'server vaqtincha javob bermayapti' : data?.error || `Request failed (${res.status})`, res.status, data?.code, data);
  return data;
}

export const examApi = {
  start: (testId) => withRetry(() => examPost('/api/start-exam', { testId })),
  questions: (sessionId) => withRetry(() => examPost('/api/get-exam-questions', { sessionId })),
  pdf: (sessionId) => examPost('/api/exam/pdf', { sessionId }),
  state: (sessionId) => examPost('/api/exam/state', { sessionId }),
  save: (sessionId, items, opts) => examPost('/api/exam/save', { sessionId, items }, opts),
  pause: (sessionId) => examPost('/api/exam/pause', { sessionId }),
  resume: (sessionId) => examPost('/api/exam/resume', { sessionId }),
  abandon: (sessionId) => examPost('/api/exam/abandon', { sessionId }),
  submit: (sessionId, answers) => withRetry(() => examPost('/api/submit-exam', { sessionId, answers })),
  review: (sessionId) => withRetry(() => examPost('/api/exam/review', { sessionId })),
  finalizeExpired: () => examPost('/api/exam/finalize-expired', {}),
};
