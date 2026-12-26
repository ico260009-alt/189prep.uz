// Calls to the learning API (lib/learningApi.js and lib/learning/*Api.js). Errors are
// LearningApiError with the server's code ('practice_limit', 'subscription_required', ...).
import { supabase } from './supabase';
import { withRetry } from './retry';

export class LearningApiError extends Error {
  constructor(message, status, code, data) {
    super(message);
    this.status = status; this.code = code; this.data = data;
  }
}

// An answer that has not been confirmed for this long is sent again; the first one counts.
const ANSWER_TIMEOUT_MS = 15_000;

async function call(method, path, body, { signal, timeout } = {}) {
  const { data: auth } = await supabase.auth.getSession();
  let res;
  try {
    res = await fetch(`/api/learning/${path}`, {
      method, signal: timeout ? AbortSignal.timeout(timeout) : signal,
      headers: { Authorization: `Bearer ${auth.session?.access_token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new LearningApiError(err?.message || 'Network error', 0, 'network');
  }
  let data = null;
  try { data = await res.json(); } catch (err) { if (err?.name === 'TimeoutError') throw new LearningApiError('Timed out', 0, 'network'); /* else an empty body */ }
  if (!res.ok) throw new LearningApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code || (res.status === 429 ? 'rate_limited' : 'error'), data);
  return data;
}
const query = (params) => {
  const q = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  return q ? `?${q}` : '';
};
const get = (path, opts) => withRetry(() => call('GET', path, undefined, opts));
const post = (path, body = {}, opts) => call('POST', path, body, opts);

export const learningApi = {
  options: (o) => get('options', o),
  summary: (o) => get('summary', o),
  goals: (o) => get('goals', o),
  saveGoals: (goal) => post('goals', goal),
  weakTopics: (o) => get('weak-topics', o),
  reviews: (filter, o) => get(`reviews${query(filter)}`, o),
  bookmarks: (o) => get('bookmarks', o),
  history: (o) => get('history', o),
  startDaily: () => withRetry(() => post('daily/start')), // one set a day: repeating is safe
  startPractice: (body) => post('practice/start', body),
  startReview: (body) => post('review/start', body),
  startRetry: (body) => post('retry/start', body),
  session: (id, o) => get(`session/${id}`, o),
  answer: (id, body) => withRetry(() => post(`session/${id}/answer`, body, { timeout: ANSWER_TIMEOUT_MS })), // the first submission counts
  finish: (id) => withRetry(() => post(`session/${id}/finish`)),
  plan: (o) => get('plan', o),
  planAction: (action, body) => post(`plan/${action}`, body),
  points: (o) => get('points', o),
  analytics: (params, o) => get(`analytics${query(params)}`, o),
  explain: (body, o) => post('explain', body, o),
  explainAllowance: (o) => get('explain/allowance', o),
};
