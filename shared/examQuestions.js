// Which questions an exam consists of, and whether it may start.
//
// A session with test_sessions.content_state 'stored' or 'stored_late' has its paper stored
// (exam_session_paper): content, order, points and scoring rules, fixed when it started.
// Delivery, autosave, grading, review and essay grading use that and nothing else.
// sessionQuestions below is only for sessions marked 'legacy' (from before migration 012),
// whose original content is not known.
import { questionProblem } from './questionKey.js';

export const SERVED_STATUSES = ['approved', 'published'];
export const isServed = (q) => SERVED_STATUSES.includes(q?.status);
export const isArchived = (q) => q?.status === 'archived';

const byOrder = (a, b) => (a.order_num ?? Infinity) - (b.order_num ?? Infinity) || 0;

//   - With a fixed list (migration 011, test_sessions.question_ids): that list.
//   - A finished session without a list (older): the questions its attempts refer to.
//   - An unfinished session without a list: approved questions, plus any already answered.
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

export const DTM_FULL = 90; // 1-30 mandatory subjects, 31-60 first main subject, 61-90 second

export const hasPdf = (test) => String(test?.pdf_url ?? '').trim() !== '';

// A question a student of this test can be given: approved, complete, and with a key that can
// be graded.
export const isUsable = (q, test) => isServed(q) && questionProblem(q, { pdf: hasPdf(test) }) === null;

// Why the exam may not start, or null. Same rule as public.exam_question_set (migration
// 013), which enforces it: 'empty', 'count', 'order', 'sections', 'no_declared_count',
// 'unapproved'. test: { question_count, exam_system, subject, pdf_url }.
export function examProblem(all, test) {
  const active = all.filter((q) => !isArchived(q));
  const usable = active.filter((q) => isUsable(q, test)).sort(byOrder);
  const declared = Number(test?.question_count) || null;
  if (usable.length === 0) return 'empty';
  if (test?.exam_system === 'dtm') {
    // Points depend on the position, so the numbers must be exactly 1..N.
    if (!declared) return 'no_declared_count';
    if (usable.length !== declared) return 'count';
    if (usable.some((q, i) => Number(q.order_num) !== i + 1)) return 'order';
    const mains = String(test.subject || '').split('|').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (declared > DTM_FULL || (declared === DTM_FULL && (mains.length !== 2 || mains[0] === mains[1]))) return 'sections';
    return null;
  }
  if (!declared) return usable.length < active.length ? 'unapproved' : null;
  return usable.length < declared ? 'count' : null;
}
