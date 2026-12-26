// Whether the dashboard takes a student to the goal set-up. That happens once: a new account that
// has not studied yet. Leaving it, or skipping it, is respected; everybody else gets an invitation.
export const hasHistory = (s) => !!(s.lastExam || s.unfinishedExam || s.unfinishedPractice || s.reviews?.total || s.weak?.answered || s.daily?.sessionId);

const key = (userId) => `goal_setup_shown:${userId}`;
export function shouldSetUpGoal(summary, userId, storage = globalThis.localStorage) {
  if (summary?.goal?.status !== 'pending' || hasHistory(summary)) return false;
  // Without storage the visit cannot be remembered, so the student is not sent there at all.
  try { if (storage.getItem(key(userId))) return false; storage.setItem(key(userId), '1'); return true; } catch { return false; }
}
