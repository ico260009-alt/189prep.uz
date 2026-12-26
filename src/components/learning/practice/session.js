// What the session player keeps in the browser: an answer that is chosen but not sent yet, and
// the time spent on a question while the page is visible. No React.

const KEY = (sessionId) => `practice-draft:${sessionId}`;
export function readDrafts(sessionId, storage = globalThis.sessionStorage) {
  try { return JSON.parse(storage.getItem(KEY(sessionId))) || {}; } catch { return {}; }
}
// drafts: { questionId: { value, ms } }. Storage can be full or blocked: the draft is then
// kept in memory only.
export function writeDrafts(sessionId, drafts, storage = globalThis.sessionStorage) {
  try {
    if (Object.keys(drafts).length) storage.setItem(KEY(sessionId), JSON.stringify(drafts));
    else storage.removeItem(KEY(sessionId));
  } catch { /* memory only */ }
}

// Counts only while running. start() and stop() may be called any number of times.
export function createTimer(now = () => performance.now()) {
  let total = 0; let since = null;
  return {
    start() { if (since === null) since = now(); },
    stop() { if (since !== null) { total += now() - since; since = null; } },
    reset(ms = 0) { total = Number(ms) || 0; if (since !== null) since = now(); },
    ms: () => Math.round(total + (since === null ? 0 : now() - since)),
  };
}

// A question of the session with the answer the server has just graded.
export function withAnswer(session, questionId, userAnswer, res) {
  return {
    ...session, status: res.status || session.status, usage: res.usage || session.usage,
    questions: session.questions.map((q) => (q.id !== questionId ? q : {
      ...q, answered: true,
      result: { userAnswer, isCorrect: res.isCorrect, correctOptionIndex: res.correctOptionIndex, correctAnswer: res.correctAnswer, explanationUz: res.explanationUz, explanationRu: res.explanationRu },
    })),
  };
}
