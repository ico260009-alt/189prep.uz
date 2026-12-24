// The one place that decides which questions an exam session consists of. Delivery,
// autosave, grading, review and essay grading all use it, so a student is graded on
// exactly the questions they were shown.
//
//   - A session started since migration 011 has its list fixed in
//     test_sessions.question_ids by create_exam_session (approved questions only), so
//     later edits, approvals or withdrawals do not change an exam under way.
//   - A finished session without a list (older): the questions its attempts refer to.
//   - An unfinished session without a list exists only while the migration is not applied:
//     approved questions, plus any the student has already answered.

export const SERVED_STATUSES = ['approved', 'published'];
export const isServed = (q) => SERVED_STATUSES.includes(q?.status);

const byOrder = (a, b) => (a.order_num ?? Infinity) - (b.order_num ?? Infinity) || 0;

// all: every question of the session's test. usedIds: ids with a saved answer (session in
// progress) or an attempt (session completed).
export function sessionQuestions(session, all, usedIds = []) {
  if (Array.isArray(session.question_ids)) {
    const byId = new Map(all.map((q) => [q.id, q]));
    return session.question_ids.map((id) => byId.get(id)).filter(Boolean);
  }
  const used = new Set(usedIds);
  const sorted = [...all].sort(byOrder);
  // A recorded total that the attempts account for: the paper was exactly those questions.
  if (session.status === 'completed' && session.question_total && used.size >= session.question_total) {
    return sorted.filter((q) => used.has(q.id));
  }
  return sorted.filter((q) => isServed(q) || used.has(q.id));
}

// Same rule as public.exam_question_set (migration 011): unapproved questions may not
// leave an exam empty or below its declared size.
export function isExamReady(all, declared) {
  const served = all.filter(isServed).length;
  if (served === all.length) return true;
  return served > 0 && Number(declared) > 0 && served >= Number(declared);
}
