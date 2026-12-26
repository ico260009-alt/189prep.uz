// Exam engine API (migrations 009 to 013). Server-authoritative timing, autosave, pause, expiry
// and grading. The browser never decides a score, a deadline, ownership or whether a
// session is submitted: every request is checked here and again in the database.
//
//   POST /api/exam/state             session state + saved answers (refresh recovery)
//   POST /api/exam/save              autosave a batch of answers / flags / time spent
//   POST /api/exam/pause             server-side pause (2 per session, 5 minutes in total)
//   POST /api/exam/resume
//   POST /api/exam/abandon           leave without submitting
//   POST /api/exam/finalize-expired  grade the caller's sessions whose time ran out
//   POST /api/exam/review            results of a completed session, any time later
//   POST /api/submit-exam            (replaces the handler in server.js)
import { gradeSubmission, hasAnswer, normalizeScoringConfig, questionPoints, correctAnswerDisplay } from './scoring.js';
import { normalizeSaveBatch, mergeAnswers, buildAnalytics } from './examEngine.js';
import { rejectIfNotUuid } from './validate.js';
import { sessionQuestions, examProblem, hasPdf } from '../shared/examQuestions.js';

export const SUBMIT_GRACE_SECONDS = 60;   // late manual submits accepted (network delay)
export const SAVE_GRACE_SECONDS = 10;     // late autosaves accepted
const QUESTION_META_TTL_MS = 60_000;

// A read the answer depends on failed. The request ends with 503 and nothing is written: the
// session stays in progress, its saved answers stay, and the client can send the same
// request again. Never treated as "no rows".
export class UnavailableError extends Error {
  constructor(what, cause) {
    super(`${what} could not be read${cause?.message ? `: ${cause.message}` : ''}`);
    this.code = 'unavailable';
  }
}
export function sendError(res, label, err) {
  console.error(`${label} error:`, err?.message || err);
  if (err?.code === 'unavailable') {
    return res.set('Retry-After', '3').status(503).json({ error: 'Temporarily unavailable, please try again', code: 'retry' });
  }
  return res.status(500).json({ error: 'Internal Server Error' });
}
async function read(what, query) {
  const { data, error } = await query;
  if (error) throw new UnavailableError(what, error);
  return data;
}

// Recreates the stored answer from attempts.user_answer (text) for display.
export function parseStoredAnswer(question, text) {
  if (text === null || text === undefined) return null;
  const type = question?.question_type || 'mcq';
  if (['mcq', 'matching', 'true_false'].includes(type) && /^\d{1,3}$/.test(text)) return Number(text);
  if (type === 'multi_select' || type === 'multipart_ab') {
    try { return JSON.parse(text); } catch { return text; }
  }
  return text;
}

export function registerExamApi(app, deps) {
  const {
    supabaseAdmin, authMiddleware, apiLimiter, saveLimiter, requireActiveAccount,
    cacheGet, cacheSet, writtenGraderFor, withholdSealedKeys,
  } = deps;
  const active = requireActiveAccount(supabaseAdmin);

  // ---------- data helpers ----------

  async function loadSession(sessionId) {
    return read('session', supabaseAdmin.from('test_sessions').select('*').eq('id', sessionId).maybeSingle());
  }

  // State from the database (exam_session_state).
  async function loadState(session, userId) {
    const data = await read('session state', supabaseAdmin.rpc('exam_session_state', { p_session_id: session.id, p_user_id: userId }));
    if (!data) throw new UnavailableError('session state');
    return data;
  }

  async function loadSavedAnswers(sessionId) {
    return (await read('saved answers', supabaseAdmin.from('exam_session_answers')
      .select('question_id, answer, flagged, time_spent_ms, client_seq, updated_at').eq('session_id', sessionId))) || [];
  }

  // What p_answers_seen of finalize_exam_session expects: changes with every accepted save.
  const answersSeen = (rows) => `${rows.length}:${rows.reduce((n, r) => n + BigInt(r.client_seq || 0), 0n)}`;

  // The stored paper of a session, or null for a 'legacy' session (from before migration 012).
  // test_sessions.content_state, written when the session started, says which it is. For any
  // other session the paper is required: when it cannot be read, is missing, or is not this
  // session's, the request ends with 503. The current questions never take its place.
  async function loadPaper(session) {
    if (session.content_state === 'legacy') return null;
    const captured = { stored: 'start', stored_late: 'in_progress' }[session.content_state];
    if (!captured) throw new UnavailableError('content_state of the session (is migration 013 applied?)');
    const paper = await read('exam paper', supabaseAdmin.rpc('exam_session_paper', { p_session_id: session.id }));
    const ids = Array.isArray(paper?.questions) ? paper.questions.map((q) => q?.id) : [];
    const expected = session.session_type === 'exam' ? session.question_ids : ids;
    if (ids.length === 0 || String(ids) !== String(expected) || (session.session_type === 'exam' && paper.captured !== captured)) {
      throw new UnavailableError(`exam paper of session ${session.id} (missing or inconsistent)`);
    }
    return paper;
  }

  // Questions of a session WITH answer keys (grading and review only; never sent before
  // submission). usedIds: see sessionQuestions.
  //   source 'start'        the paper stored when the session started
  //          'in_progress'  stored by migration 012 while the exam was running
  //          'current'      a legacy session: the questions as they are now
  // pointsSystem is the exam system questionPoints needs, or null when points are final.
  async function loadGradingQuestions(session, usedIds) {
    const paper = await loadPaper(session);
    if (paper) {
      return {
        questions: paper.questions, examSystem: paper.examSystem, pointsSystem: null,
        scoring: normalizeScoringConfig(paper.scoringConfig), source: paper.captured, title: paper.title ?? null,
      };
    }
    if (session.session_type === 'exam') {
      const [test, qs] = await Promise.all([
        read('test', supabaseAdmin.from('mock_tests').select('*').eq('id', session.test_id).maybeSingle()),
        read('questions', supabaseAdmin.from('questions').select('*').eq('test_id', session.test_id).order('order_num', { ascending: true })),
      ]);
      if (!test?.exam_system) throw new UnavailableError('test');
      return {
        questions: sessionQuestions(session, qs || [], usedIds), examSystem: test.exam_system, pointsSystem: test.exam_system,
        scoring: normalizeScoringConfig(test.scoring_config), source: 'current', title: test.title ?? null,
      };
    }
    const rows = await read('questions', supabaseAdmin.from('session_questions').select('questions(*)').eq('session_id', session.id));
    return {
      questions: (rows || []).map((r) => r.questions).filter(Boolean), examSystem: null, pointsSystem: null,
      scoring: normalizeScoringConfig(null), source: 'current', title: null,
    };
  }

  // Questions of an exam session as the student sees them: no answer keys. ready is false
  // when the exam may not be served (only a legacy session). declared is the size the test
  // announces; hasPdf: the questions are in a PDF paper (lib/examPdf.js).
  const DELIVERED = ['id', 'test_id', 'order_num', 'text', 'image_url', 'options', 'points', 'topic', 'subtopic', 'difficulty', 'question_type'];
  async function loadDeliveryQuestions(session, saved) {
    const forStudent = (q) => Object.fromEntries(DELIVERED.map((f) => [f, q[f] ?? null]));
    const paper = await loadPaper(session);
    if (paper) return { questions: paper.questions.map(forStudent), declared: Number(paper.declaredCount) || null, ready: true, hasPdf: hasPdf({ pdf_url: paper.pdfRef }) };
    const [test, all] = await Promise.all([
      read('test', supabaseAdmin.from('mock_tests').select('question_count, exam_system, subject, pdf_url').eq('id', session.test_id).maybeSingle()),
      read('questions', supabaseAdmin.from('questions').select('*').eq('test_id', session.test_id).order('order_num', { ascending: true })),
    ]);
    if (!test) throw new UnavailableError('test');
    const fixed = Array.isArray(session.question_ids) || saved.length > 0;
    return {
      questions: sessionQuestions(session, all || [], saved.map((r) => r.question_id)).map(forStudent),
      declared: Number(test.question_count) || null,
      ready: fixed || examProblem(all || [], test) === null,
      hasPdf: hasPdf(test),
    };
  }

  // Types and options only, cached briefly: enough to validate an autosave batch.
  async function loadQuestionMeta(session) {
    const key = `qmeta:session:${session.id}`;
    const hit = cacheGet(key);
    if (hit !== undefined) return hit;
    const paper = await loadPaper(session);
    let rows;
    if (paper) rows = paper.questions;
    else if (session.session_type === 'exam') {
      rows = (await read('questions', supabaseAdmin.from('questions').select('id, question_type, options').eq('test_id', session.test_id))) || [];
      if (Array.isArray(session.question_ids)) rows = rows.filter((q) => session.question_ids.includes(q.id));
    } else {
      rows = ((await read('questions', supabaseAdmin.from('session_questions').select('questions(id, question_type, options)').eq('session_id', session.id))) || [])
        .map((r) => r.questions).filter(Boolean);
    }
    const map = new Map(rows.map((q) => [q.id, { id: q.id, question_type: q.question_type, options: q.options }]));
    cacheSet(key, map, QUESTION_META_TTL_MS);
    return map;
  }

  // Grades and completes a session. reason 'manual' merges the request's answers over the
  // saved ones; 'timeout' grades only what was saved before the deadline.
  // Returns { ok, result, finalize, alreadySubmitted } or { ok: false, status, error }.
  // Throws UnavailableError when something it needs cannot be read; nothing is written then.
  async function finalizeSession(session, userId, { reason, requestAnswers = null }) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const r = await gradeAndComplete(session, userId, { reason, requestAnswers });
      if (r) return r;
      // An autosave arrived while grading (another tab, a slow request): read and grade again.
    }
    throw new UnavailableError('a stable set of answers');
  }

  async function gradeAndComplete(session, userId, { reason, requestAnswers }) {
    const saved = await loadSavedAnswers(session.id);
    // Nothing autosaved (opened and never answered): not turned into a 0-point timeout result; it stays as it was.
    if (reason === 'timeout' && saved.length === 0) return { ok: false, status: 409, error: 'Exam time is over', code: 'expired' };
    const { questions, examSystem, pointsSystem, scoring } = await loadGradingQuestions(session, saved.map((r) => r.question_id));
    if (questions.length === 0) return { ok: false, status: 500, error: 'Failed to grade questions: No questions found' };
    const answers = mergeAnswers(questions, saved, reason === 'manual' ? requestAnswers : null);
    const result = await gradeSubmission({
      questions, answers, examSystem: pointsSystem, scoring, writtenGrader: writtenGraderFor(examSystem),
    });
    if (!result.scoreIsFinite) console.error(`exam: non-finite score for session ${session.id}; scored as 0. Check question points.`);

    const params = {
      p_session_id: session.id,
      p_user_id: userId,
      p_score: result.score,
      p_max_score: result.maxScore,
      p_correct_count: result.correctCount,
      p_answered_count: result.answeredCount,
      p_question_total: questions.length,
      p_attempts: result.attempts,
      p_reason: reason,
      p_grace_seconds: SUBMIT_GRACE_SECONDS,
      p_answers_seen: answersSeen(saved),
    };
    const { data, error } = await supabaseAdmin.rpc('finalize_exam_session', params);
    if (!error) return { ok: true, result, finalize: data, saved };

    const msg = error.message || '';
    if (/Answers changed during grading/.test(msg)) return null;
    if (/already submitted/.test(msg)) {
      const fresh = await loadSession(session.id);
      if (fresh?.status === 'completed') return { ok: true, alreadySubmitted: true, session: fresh };
      return { ok: false, status: 400, error: 'Invalid, expired, or already submitted session' };
    }
    if (/Session expired|has not expired/.test(msg)) return { ok: false, status: 409, error: 'Exam time is over', code: 'expired' };
    throw new UnavailableError('exam result (not saved)', error);
  }

  // Completes every exam of this user whose time (plus grace) has run out, grading what
  // was autosaved. Returns the session ids completed. A session that could not be graded
  // stays in progress and is tried again next time; with strict, that is an error (a new
  // exam must not start over it).
  async function finalizeExpiredFor(userId, { strict = false, graceSeconds = SUBMIT_GRACE_SECONDS } = {}) {
    const done = [];
    try {
      const { data, error } = await supabaseAdmin.rpc('list_expired_exam_sessions', { p_user_id: userId, p_grace_seconds: graceSeconds });
      if (error) throw new UnavailableError('expired exams', error);
      const ids = (data || []).map((r) => (typeof r === 'string' ? r : r?.list_expired_exam_sessions || r?.id)).filter(Boolean);
      for (const id of ids) {
        const s = await loadSession(id);
        if (!s || s.user_id !== userId || s.status !== 'in_progress') continue;
        const r = await finalizeSession(s, userId, { reason: 'timeout' });
        if (r.ok) done.push(id);
        else if (strict) throw new UnavailableError('expired exam');
      }
    } catch (err) {
      console.error('exam: finalize-expired failed:', err.message);
      if (strict) throw err.code === 'unavailable' ? err : new UnavailableError('expired exams', err);
    }
    return done;
  }

  // Shared preamble: body.sessionId is a UUID and the session belongs to the caller.
  async function ownSession(req, res, notFound = { status: 404, error: 'Session not found' }) {
    const { sessionId } = req.body || {};
    if (!sessionId) { res.status(400).json({ error: 'sessionId is required' }); return null; }
    if (rejectIfNotUuid(res, sessionId, 'sessionId')) return null;
    const session = await loadSession(sessionId);
    if (!session || session.user_id !== req.user.id) {
      res.status(notFound.status).json({ error: notFound.error });
      return null;
    }
    // Practice with immediate feedback (migration 014) is graded one answer at a time by
    // lib/learningApi.js. Submitting or reviewing it here would show the keys of questions that
    // were not answered.
    if (session.learning_kind) {
      res.status(400).json({ error: 'This is a practice session', code: 'learning_session' });
      return null;
    }
    return session;
  }

  const savedForClient = (rows) => rows.map((r) => ({
    questionId: r.question_id, answer: r.answer, flagged: !!r.flagged, timeSpentMs: Number(r.time_spent_ms) || 0, seq: Number(r.client_seq) || 0,
  }));

  const rpcError = (res, error) => {
    const msg = error?.message || '';
    if (/Invalid session/.test(msg)) return res.status(404).json({ error: 'Session not found' });
    if (/suspended/i.test(msg)) return res.status(403).json({ error: 'Account suspended' });
    if (/Session expired/.test(msg)) return res.status(409).json({ error: 'Exam time is over', code: 'expired' });
    if (/Session is paused/.test(msg)) return res.status(409).json({ error: 'Exam is paused', code: 'paused' });
    if (/not in progress/.test(msg)) return res.status(409).json({ error: 'Exam is already finished', code: 'closed' });
    if (/Pause limit reached/.test(msg)) return res.status(409).json({ error: 'No pauses left', code: 'pause_limit' });
    if (/no timer/.test(msg)) return res.status(400).json({ error: 'This session cannot be paused' });
    if (/Question not in this session|Too many answers|Invalid answers/.test(msg)) return res.status(400).json({ error: msg });
    console.error('exam rpc failed:', error);
    if (['PGRST202', '42883'].includes(error?.code)) return res.status(503).json({ error: 'Temporarily unavailable, please try again', code: 'retry' });
    return res.status(500).json({ error: 'Internal Server Error' });
  };

  // ---------- routes ----------

  app.post('/api/exam/state', authMiddleware, apiLimiter, active, async (req, res) => {
    try {
      const session = await ownSession(req, res);
      if (!session) return;
      const state = await loadState(session, req.user.id);
      const saved = session.status === 'in_progress' ? await loadSavedAnswers(session.id) : [];
      res.json({ state, saved: savedForClient(saved) });
    } catch (err) {
      sendError(res, 'exam/state', err);
    }
  });

  app.post('/api/exam/save', authMiddleware, saveLimiter, active, async (req, res) => {
    try {
      const session = await ownSession(req, res);
      if (!session) return;
      if (session.status !== 'in_progress') return res.status(409).json({ error: 'Exam is already finished', code: 'closed' });
      let items;
      try {
        items = normalizeSaveBatch(req.body.items, await loadQuestionMeta(session));
      } catch (err) {
        if (err.code === 'invalid') return res.status(400).json({ error: err.message });
        throw err;
      }
      const { data, error } = await supabaseAdmin.rpc('save_exam_answers', {
        p_session_id: session.id, p_user_id: req.user.id, p_items: items, p_grace_seconds: SAVE_GRACE_SECONDS,
      });
      if (error) return rpcError(res, error);
      res.json({ success: true, saved: data?.saved ?? 0, ignored: data?.ignored ?? 0, state: data?.state ?? null });
    } catch (err) {
      sendError(res, 'exam/save', err);
    }
  });

  for (const [path, fn] of [['pause', 'pause_exam_session'], ['resume', 'resume_exam_session'], ['abandon', 'abandon_exam_session']]) {
    app.post(`/api/exam/${path}`, authMiddleware, apiLimiter, active, async (req, res) => {
      try {
        const session = await ownSession(req, res);
        if (!session) return;
        const { data, error } = await supabaseAdmin.rpc(fn, { p_session_id: session.id, p_user_id: req.user.id });
        if (error) return rpcError(res, error);
        res.json({ success: true, state: data });
      } catch (err) {
        sendError(res, `exam/${path}`, err);
      }
    });
  }

  app.post('/api/exam/finalize-expired', authMiddleware, apiLimiter, active, async (req, res) => {
    const finalized = await finalizeExpiredFor(req.user.id);
    res.json({ success: true, finalized });
  });

  // The graded result of a completed session, rebuilt from the stored attempts. Sessions
  // completed before migration 009 have no attempts.session_id; their attempts are matched
  // by user, test and the session's time window.
  app.post('/api/exam/review', authMiddleware, apiLimiter, active, async (req, res) => {
    try {
      const session = await ownSession(req, res);
      if (!session) return;
      if (session.status !== 'completed') return res.status(409).json({ error: 'This exam is not finished yet', code: 'not_completed' });

      let attempts = await read('attempts', supabaseAdmin.from('attempts')
        .select('question_id, user_answer, is_correct, points_earned, created_at').eq('session_id', session.id)
        .order('created_at', { ascending: true }));
      if (!attempts || attempts.length === 0) {
        // Legacy session: attempts written within the session's window.
        if (session.test_id && session.started_at) {
          const until = new Date(Date.parse(session.completed_at || session.started_at) + 120_000).toISOString();
          attempts = (await read('attempts', supabaseAdmin.from('attempts')
            .select('question_id, user_answer, is_correct, points_earned, created_at')
            .eq('user_id', session.user_id).eq('test_id', session.test_id)
            .gte('created_at', session.started_at).lte('created_at', until)
            .order('created_at', { ascending: true }))) || [];
        } else {
          attempts = [];
        }
      }
      const { questions, examSystem, pointsSystem, source, title } = await loadGradingQuestions(session, attempts.map((a) => a.question_id));
      const byQ = new Map();
      for (const a of attempts) byQ.set(a.question_id, a); // latest wins (ordered by insert)

      const savedRows = await loadSavedAnswers(session.id);
      const timeByQuestion = Object.fromEntries(savedRows.map((r) => [r.question_id, Number(r.time_spent_ms) || 0]));
      const flagged = new Set(savedRows.filter((r) => r.flagged).map((r) => r.question_id));

      let maxScore = 0;
      let gradedQuestions = questions.map((q, i) => {
        const a = byQ.get(q.id);
        const userAnswer = a ? parseStoredAnswer(q, a.user_answer) : null;
        const pointsEarned = Number(a?.points_earned) || 0;
        const isCorrect = !!a?.is_correct;
        let status;
        if (!hasAnswer(userAnswer)) status = 'unanswered';
        else if (q.question_type === 'essay') status = 'pending';
        else if (isCorrect) status = 'correct';
        else if (pointsEarned > 0) status = 'partial';
        else status = 'incorrect';
        const points = questionPoints(q, i, pointsSystem);
        if (q.question_type !== 'essay') maxScore += points;
        return {
          ...q, points, correct: correctAnswerDisplay(q), user_answer: userAnswer, is_correct: isCorrect, points_earned: pointsEarned, status,
          flagged: flagged.has(q.id), time_spent_seconds: timeByQuestion[q.id] ? Math.round(timeByQuestion[q.id] / 1000) : null,
        };
      });
      const analytics = buildAnalytics(gradedQuestions, timeByQuestion);
      // The AI grade of the essay, if there was one. Not part of the score, so a failed
      // read (or a database before migration 016) only leaves it out.
      let essay = null;
      if (gradedQuestions.some((q) => q.question_type === 'essay')) {
        const { data } = await supabaseAdmin.from('essay_results').select('result').eq('session_id', session.id).maybeSingle();
        essay = data?.result ?? null;
      }
      const counts = (s) => gradedQuestions.filter((g) => g.status === s).length;
      // A user's own submitted exam is reviewed in full; custom-test questions from sealed
      // tests keep their keys withheld (audit SEC-01).
      if (session.session_type !== 'exam') gradedQuestions = await withholdSealedKeys(req.user.id, gradedQuestions);

      res.json({
        success: true,
        session: {
          id: session.id, testId: session.test_id, title, examSystem, sessionType: session.session_type,
          startedAt: session.started_at, completedAt: session.completed_at, submitReason: session.submit_reason ?? null,
          timeSpentSeconds: session.time_spent_seconds ?? (session.completed_at
            ? Math.max(0, Math.round((Date.parse(session.completed_at) - Date.parse(session.started_at)) / 1000)) : null),
        },
        // 'start': shown exactly as given. Otherwise the text or key may have changed since.
        contentSource: source,
        score: Number(session.score) || 0,
        maxScore: session.max_score != null ? Number(session.max_score) : Number(maxScore.toFixed(1)),
        correctCount: counts('correct'),
        partialCount: counts('partial'),
        incorrectCount: counts('incorrect'),
        unansweredCount: counts('unanswered'),
        analytics,
        gradedQuestions,
        essay,
      });
    } catch (err) {
      sendError(res, 'exam/review', err);
    }
  });

  app.post('/api/submit-exam', authMiddleware, apiLimiter, active, async (req, res) => {
    try {
      const { answers } = req.body || {};
      if (answers !== undefined && answers !== null && (typeof answers !== 'object' || Array.isArray(answers))) {
        return res.status(400).json({ error: 'answers must be an object' });
      }
      if (answers && Object.keys(answers).length > 500) return res.status(400).json({ error: 'Too many answers' });
      const session = await ownSession(req, res, { status: 400, error: 'Invalid, expired, or already submitted session' });
      if (!session) return;

      if (session.status === 'completed') {
        // Idempotent: a retried submit (lost response, double click, second tab) gets the
        // stored result instead of an error, and nothing is written again.
        return res.json({ success: true, alreadySubmitted: true, sessionId: session.id, score: Number(session.score) || 0, maxScore: session.max_score != null ? Number(session.max_score) : null });
      }
      if (session.status !== 'in_progress') return res.status(400).json({ error: 'Invalid, expired, or already submitted session' });

      const state = await loadState(session, req.user.id);
      const deadline = state.deadline ? Date.parse(state.deadline) : null;
      const late = deadline !== null && Date.now() > deadline + SUBMIT_GRACE_SECONDS * 1000;
      const reason = late ? 'timeout' : 'manual';

      const r = await finalizeSession(session, req.user.id, { reason, requestAnswers: answers || {} });
      if (!r.ok) return res.status(r.status).json({ error: r.error, ...(r.code ? { code: r.code } : {}) });
      if (r.alreadySubmitted) {
        return res.json({ success: true, alreadySubmitted: true, sessionId: session.id, score: Number(r.session.score) || 0, maxScore: r.session.max_score != null ? Number(r.session.max_score) : null });
      }

      let gradedQuestions = r.result.gradedQuestions;
      if (session.session_type !== 'exam') gradedQuestions = await withholdSealedKeys(req.user.id, gradedQuestions);
      const timeByQuestion = Object.fromEntries((r.saved || []).map((x) => [x.question_id, Number(x.time_spent_ms) || 0]));
      // The same per-question marks as /api/exam/review, so both show the same result.
      const flagged = new Set((r.saved || []).filter((x) => x.flagged).map((x) => x.question_id));
      gradedQuestions = gradedQuestions.map((q) => ({
        ...q, flagged: flagged.has(q.id), time_spent_seconds: timeByQuestion[q.id] ? Math.round(timeByQuestion[q.id] / 1000) : null,
      }));

      res.json({
        success: true,
        sessionId: session.id,
        submitReason: r.finalize?.reason || reason,
        timeSpentSeconds: r.finalize?.timeSpentSeconds ?? null,
        score: r.result.score,
        maxScore: r.result.maxScore,
        correctCount: r.result.correctCount,
        partialCount: r.result.partialCount,
        incorrectCount: r.result.incorrectCount,
        unansweredCount: r.result.unansweredCount,
        analytics: buildAnalytics(r.result.gradedQuestions, timeByQuestion),
        gradedQuestions,
      });
    } catch (error) {
      sendError(res, 'submit-exam', error);
    }
  });

  return { finalizeExpiredFor, loadState, loadDeliveryQuestions, loadGradingQuestions, loadSavedAnswers, loadSession, loadPaper, savedForClient, finalizeSession };
}
