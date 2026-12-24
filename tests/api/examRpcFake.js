// In-memory models of the migration 009 RPCs (exam engine), for the route tests in
// tests/api/exam-engine.test.js and the browser harness tests/e2e/exam_stack.mjs. They
// follow supabase/migrations/009_exam_engine.sql (and 011, 012) closely enough to exercise the API;
// the SQL itself is tested against real PostgreSQL in tests/db/exam_engine.test.js.
import { examProblem, isUsable } from '../../shared/examQuestions.js';
import { questionPoints } from '../../lib/scoring.js';

export const MAX_PAUSES = 2;
export const PAUSE_ALLOWANCE = 300;
let counter = 0;
export const newUuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

export const now = () => Date.now();
export const iso = (ms) => new Date(ms).toISOString();
function currentPause(s) {
  if (!s.paused_at) return 0;
  return Math.max(0, Math.min((now() - Date.parse(s.paused_at)) / 1000, PAUSE_ALLOWANCE - (s.paused_seconds || 0)));
}
const deadline = (s) => (s.expires_at ? Date.parse(s.expires_at) + currentPause(s) * 1000 : null);
const isPaused = (s) => !!s.paused_at && (now() - Date.parse(s.paused_at)) / 1000 < PAUSE_ALLOWANCE - (s.paused_seconds || 0);
function closePause(s) {
  if (!s.paused_at) return;
  const p = Math.ceil(currentPause(s));
  s.expires_at = iso(Date.parse(s.expires_at) + p * 1000);
  s.paused_seconds = (s.paused_seconds || 0) + p;
  s.paused_at = null;
}
function stateOf(s) {
  const d = deadline(s);
  return {
    sessionId: s.id, testId: s.test_id, sessionType: s.session_type, status: s.status, startedAt: s.started_at,
    deadline: d ? iso(d) : null, serverNow: iso(now()), paused: isPaused(s), pausedAt: isPaused(s) ? s.paused_at : null,
    pauseCount: s.pause_count || 0, pausedSeconds: Math.floor((s.paused_seconds || 0) + currentPause(s)),
    maxPauses: MAX_PAUSES, pauseAllowanceSeconds: PAUSE_ALLOWANCE,
    expired: s.status === 'in_progress' && d !== null && now() >= d, submitReason: s.submit_reason || null,
  };
}
function own(db, args) {
  const s = db.tables.test_sessions.find((x) => x.id === args.p_session_id);
  if (!s || s.user_id !== args.p_user_id) throw new Error('Invalid session');
  if (s.paused_at && !isPaused(s)) closePause(s);
  return s;
}
export function makeExamRpcs({ sealed = new Set() } = {}) {
  return {
    exam_session_state: (args, { db }) => stateOf(own(db, args)),
    save_exam_answers: (args, { db }) => {
      const s = own(db, args);
      if (s.status !== 'in_progress') throw new Error('Session is not in progress');
      if (isPaused(s)) throw new Error('Session is paused');
      if (s.expires_at && now() > deadline(s) + args.p_grace_seconds * 1000) throw new Error('Session expired');
      const allowed = s.session_type === 'exam'
        ? new Set(db.tables.questions.filter((q) => q.test_id === s.test_id && (!s.question_ids || s.question_ids.includes(q.id))).map((q) => q.id))
        : new Set(db.tables.session_questions.filter((q) => q.session_id === s.id).map((q) => q.question_id));
      if (args.p_items.some((i) => !allowed.has(i.question_id))) throw new Error('Question not in this session');
      let saved = 0;
      for (const it of args.p_items) {
        const row = db.tables.exam_session_answers.find((r) => r.session_id === s.id && r.question_id === it.question_id);
        if (row && row.client_seq >= it.client_seq) continue;
        const next = { session_id: s.id, question_id: it.question_id, user_id: s.user_id, answer: it.answer, flagged: it.flagged, time_spent_ms: Math.max(row?.time_spent_ms || 0, it.time_spent_ms), client_seq: it.client_seq };
        if (row) Object.assign(row, next); else db.tables.exam_session_answers.push(next);
        saved += 1;
      }
      return { saved, ignored: args.p_items.length - saved, state: stateOf(s) };
    },
    pause_exam_session: (args, { db }) => {
      const s = own(db, args);
      if (s.status !== 'in_progress') throw new Error('Session is not in progress');
      if (!s.expires_at) throw new Error('This session has no timer');
      if (isPaused(s)) return stateOf(s);
      if (now() >= deadline(s)) throw new Error('Session expired');
      if ((s.pause_count || 0) >= MAX_PAUSES || (s.paused_seconds || 0) >= PAUSE_ALLOWANCE) throw new Error('Pause limit reached');
      s.paused_at = iso(now()); s.pause_count = (s.pause_count || 0) + 1;
      return stateOf(s);
    },
    resume_exam_session: (args, { db }) => { const s = own(db, args); if (s.status === 'in_progress') closePause(s); return stateOf(s); },
    abandon_exam_session: (args, { db }) => {
      const s = own(db, args);
      if (s.status === 'in_progress') s.status = 'abandoned';
      else if (s.status !== 'abandoned') throw new Error('Session is not in progress');
      return stateOf(s);
    },
    list_expired_exam_sessions: (args, { db }) => db.tables.test_sessions
      .filter((s) => s.user_id === args.p_user_id && s.status === 'in_progress' && s.session_type === 'exam' && s.expires_at
        && now() > deadline(s) + args.p_grace_seconds * 1000
        && db.tables.exam_session_answers.some((a) => a.session_id === s.id))
      .map((s) => s.id),
    finalize_exam_session: (args, { db }) => {
      const s = db.tables.test_sessions.find((x) => x.id === args.p_session_id);
      if (!s || s.user_id !== args.p_user_id || s.status !== 'in_progress') throw new Error('Invalid, expired, or already submitted session');
      const rows = db.tables.exam_session_answers.filter((r) => r.session_id === s.id);
      if (args.p_answers_seen && args.p_answers_seen !== `${rows.length}:${rows.reduce((n, r) => n + BigInt(r.client_seq), 0n)}`) throw new Error('Answers changed during grading');
      if (s.content_state !== 'legacy') { // migration 013
        const paper = db.papers?.get(s.id);
        if (!paper) throw new Error('Stored exam paper is missing or incomplete');
        const ids = new Set(paper.questions.map((q) => q.id));
        if (args.p_question_total !== ids.size || new Set(args.p_attempts.map((a) => a.question_id)).size !== args.p_attempts.length
          || args.p_attempts.some((a) => !ids.has(a.question_id))) throw new Error('Result does not match the stored exam paper');
      }
      closePause(s);
      const exp = s.expires_at ? Date.parse(s.expires_at) : null;
      if (args.p_reason === 'manual' && exp && now() > exp + args.p_grace_seconds * 1000) throw new Error('Session expired');
      if (args.p_reason === 'timeout' && (!exp || now() < exp)) throw new Error('Session has not expired');
      const end = exp ? Math.min(now(), exp) : now();
      const spent = Math.max(0, Math.floor((end - Date.parse(s.started_at)) / 1000) - (s.paused_seconds || 0));
      Object.assign(s, {
        status: 'completed', completed_at: iso(end), score: args.p_score, max_score: args.p_max_score,
        correct_count: args.p_correct_count, answered_count: args.p_answered_count, question_total: args.p_question_total,
        time_spent_seconds: spent, submit_reason: args.p_reason,
      });
      for (const a of args.p_attempts) db.tables.attempts.push({ ...a, user_id: s.user_id, test_id: a.test_id ?? s.test_id, session_id: s.id, created_at: iso(now()) });
      return { attempts: args.p_attempts.length, timeSpentSeconds: spent, completedAt: iso(end), reason: args.p_reason };
    },
    create_exam_session: (args, { db, user }) => {
      const same = db.tables.test_sessions.find((s) => s.user_id === user.id && s.test_id === args.p_test_id && s.status === 'in_progress' && Date.parse(s.expires_at) > now());
      if (same) return same.id;
      const test = (db.tables.mock_tests || []).find((t) => t.id === args.p_test_id);
      // migration 012: complete exams only; the content is stored when the session starts
      const all = (db.tables.questions || []).filter((q) => q.test_id === args.p_test_id).sort((a, b) => a.order_num - b.order_num);
      if (examProblem(all, test)) throw new Error('Test is not ready');
      const served = all.filter((q) => isUsable(q, test));
      if (db.tables.test_sessions.some((s) => s.user_id === user.id && s.status === 'in_progress' && s.session_type === 'exam' && deadline(s) <= now()
        && db.tables.exam_session_answers.some((a) => a.session_id === s.id))) throw new Error('Previous exam is still being graded');
      for (const s of db.tables.test_sessions) if (s.user_id === user.id && s.status === 'in_progress' && s.session_type === 'exam') s.status = 'abandoned';
      const minutes = Number(test?.duration_minutes) || 60;
      const id = addSession(db, user.id, args.p_test_id, { started_at: iso(now()), expires_at: iso(now() + minutes * 60e3), question_ids: served.map((q) => q.id) });
      storePaper(db, id);
      return id;
    },
    exam_session_paper: (args, { db }) => {
      const s = db.tables.test_sessions.find((x) => x.id === args.p_session_id);
      if (!s || s.content_state === 'legacy') return null;
      const paper = db.papers?.get(s.id);
      if (!paper) throw new Error('Stored exam paper is missing or incomplete');
      return paper;
    },
    answer_key_locked_tests: (args) => args.p_test_ids.filter((t) => sealed.has(t)),
  };
}

export function addSession(db, userId, testId, extra = {}) {
  // Without a stored paper unless storePaper follows: a session from before migration 012.
  const id = newUuid();
  db.tables.test_sessions.push({
    id, user_id: userId, test_id: testId, status: 'in_progress', session_type: 'exam',
    started_at: iso(now() - 60e3), expires_at: iso(now() + 3600e3), completed_at: null,
    paused_at: null, pause_count: 0, paused_seconds: 0, score: null, content_state: 'legacy', ...extra,
  });
  return id;
}

// What store_exam_paper keeps: a copy, so later edits of the tables do not reach it.
export function storePaper(db, sessionId) {
  const s = db.tables.test_sessions.find((x) => x.id === sessionId);
  const t = db.tables.mock_tests.find((x) => x.id === s.test_id);
  s.content_state = 'stored';
  const questions = s.question_ids.map((id, i) => {
    const { status: _s, ...q } = db.tables.questions.find((x) => x.id === id);
    return { ...q, points: questionPoints(q, i, t.exam_system) };
  });
  db.papers ||= new Map();
  db.papers.set(sessionId, structuredClone({
    captured: 'start', title: t.title, subject: t.subject, examSystem: t.exam_system, scoringConfig: t.scoring_config || {},
    declaredCount: t.question_count, pdfRef: t.pdf_url ?? null, questions,
  }));
}
