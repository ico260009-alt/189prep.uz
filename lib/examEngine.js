// Exam engine helpers shared by the /api/exam/* endpoints and /api/submit-exam:
// answer normalisation (what the server accepts and stores), result analytics, and the
// review payload a student sees after an exam. Pure functions, no I/O.
import { hasAnswer, parseIndexList, parseNumber, correctAnswerDisplay } from './scoring.js';

export const ANSWER_LIMITS = Object.freeze({
  choiceIndex: 999,
  written: 2000,
  numeric: 64,
  multipartPart: 500,
  essay: 20000,
  multiSelect: 50,
});

export const MAX_SAVE_ITEMS = 200;

const isIndex = (v) => Number.isInteger(v) && v >= 0 && v <= ANSWER_LIMITS.choiceIndex;

// Turns a client answer into the value stored and graded, or throws { code: 'invalid' }.
// null/undefined/'' clear the answer. The question's type decides the accepted shape:
//   mcq, matching, true_false: an option index (number or digit string)
//   multi_select: an array (or "0,2" list) of option indexes
//   numeric: a number or numeric text, kept as the student typed it (trimmed)
//   written: text up to 2000 characters
//   multipart_ab: { a, b } text parts up to 500 characters each
//   essay: text up to 20000 characters
export function normalizeAnswer(question, value) {
  const bad = (why) => { const e = new Error(`Invalid answer: ${why}`); e.code = 'invalid'; throw e; };
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const type = question?.question_type || 'mcq';

  switch (type) {
    case 'mcq':
    case 'matching':
    case 'true_false': {
      const n = typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value.trim()) : value;
      if (!isIndex(n)) bad('expected an option number');
      const opts = Array.isArray(question.options) ? question.options : null;
      if (opts && n >= opts.length) bad('option out of range');
      if (type === 'true_false' && n > 1) bad('expected 0 or 1');
      return n;
    }
    case 'multi_select': {
      if (Array.isArray(value) && value.length === 0) return null;
      const list = parseIndexList(Array.isArray(value) ? value : String(value));
      if (!list || list.length > ANSWER_LIMITS.multiSelect) bad('expected a list of option numbers');
      const opts = Array.isArray(question.options) ? question.options : null;
      if (opts && list.some((i) => i >= opts.length)) bad('option out of range');
      return list;
    }
    case 'numeric': {
      const text = typeof value === 'number' ? String(value) : (typeof value === 'string' ? value.trim() : null);
      if (text === null || text.length > ANSWER_LIMITS.numeric || parseNumber(text) === null) bad('expected a number');
      return text;
    }
    case 'written': {
      if (typeof value !== 'string' && typeof value !== 'number') bad('expected text');
      const text = String(value).trim();
      if (text.length > ANSWER_LIMITS.written) bad('answer too long');
      return text;
    }
    case 'multipart_ab': {
      if (typeof value === 'string') {
        if (value.length > 4 * ANSWER_LIMITS.multipartPart) bad('answer too long');
        try { value = JSON.parse(value); } catch { bad('expected parts a and b'); }
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) bad('expected parts a and b');
      const part = (p) => {
        if (p === undefined || p === null) return '';
        if (typeof p !== 'string' && typeof p !== 'number') bad('expected text parts');
        const t = String(p).trim();
        if (t.length > ANSWER_LIMITS.multipartPart) bad('answer too long');
        return t;
      };
      const out = { a: part(value.a), b: part(value.b) };
      return out.a === '' && out.b === '' ? null : out;
    }
    case 'essay': {
      if (typeof value !== 'string') bad('expected text');
      if (value.length > ANSWER_LIMITS.essay) bad('essay too long');
      return value;
    }
    default:
      bad('unsupported question type');
  }
  return null;
}

// Validates an autosave batch: [{ questionId, answer, flagged, timeSpentMs, seq }].
// Returns items in the shape save_exam_answers expects. Unknown questions are refused
// here (the database checks again against the session).
export function normalizeSaveBatch(items, questionsById) {
  if (!Array.isArray(items) || items.length === 0) {
    const e = new Error('No answers to save'); e.code = 'invalid'; throw e;
  }
  if (items.length > MAX_SAVE_ITEMS) {
    const e = new Error('Too many answers'); e.code = 'invalid'; throw e;
  }
  return items.map((it) => {
    if (!it || typeof it !== 'object') { const e = new Error('Invalid answers'); e.code = 'invalid'; throw e; }
    const q = questionsById.get(it.questionId);
    if (!q) { const e = new Error('Question not in this exam'); e.code = 'invalid'; throw e; }
    const seq = Number(it.seq);
    if (!Number.isSafeInteger(seq) || seq < 0) { const e = new Error('Invalid sequence number'); e.code = 'invalid'; throw e; }
    const t = Number(it.timeSpentMs ?? 0);
    return {
      question_id: q.id,
      answer: normalizeAnswer(q, it.answer),
      flagged: it.flagged === true,
      time_spent_ms: Number.isFinite(t) && t > 0 ? Math.min(Math.round(t), 86400000) : 0,
      client_seq: seq,
    };
  });
}

// Merges stored autosave rows with the answers sent on submit. The submit request is
// the newest state of what the student sees, so it wins for any question it includes.
// Every value is normalised; invalid values from the request are dropped (not fatal),
// so a malformed answer can never block a submission.
export function mergeAnswers(questions, savedRows, requestAnswers) {
  const out = {};
  const byId = new Map(questions.map((q) => [q.id, q]));
  for (const row of savedRows || []) {
    if (byId.has(row.question_id) && hasAnswer(row.answer)) out[row.question_id] = row.answer;
  }
  if (requestAnswers && typeof requestAnswers === 'object' && !Array.isArray(requestAnswers)) {
    for (const [qid, value] of Object.entries(requestAnswers)) {
      const q = byId.get(qid);
      if (!q) continue;
      try {
        const v = normalizeAnswer(q, value);
        if (v === null) delete out[qid]; else out[qid] = v;
      } catch { /* keep the saved value */ }
    }
  }
  return out;
}

const round1 = (n) => Number((Number(n) || 0).toFixed(1));

// Per-topic and per-difficulty breakdown, and time per question when known.
export function buildAnalytics(gradedQuestions, timeByQuestion = {}) {
  const groups = { topics: new Map(), difficulty: new Map() };
  const add = (map, key, g) => {
    const k = key || 'Boshqa';
    const cur = map.get(k) || { name: k, total: 0, correct: 0, partial: 0, incorrect: 0, unanswered: 0, points: 0, maxPoints: 0 };
    cur.total += 1;
    if (g.status === 'correct') cur.correct += 1;
    else if (g.status === 'partial') cur.partial += 1;
    else if (g.status === 'unanswered') cur.unanswered += 1;
    else if (g.status === 'incorrect') cur.incorrect += 1;
    cur.points += Number(g.points_earned) || 0;
    if (g.question_type !== 'essay') cur.maxPoints += Number(g.points) || 0;
    map.set(k, cur);
  };
  let timed = 0;
  let totalMs = 0;
  for (const g of gradedQuestions) {
    add(groups.topics, g.topic, g);
    add(groups.difficulty, g.difficulty, g);
    const ms = Number(timeByQuestion[g.id]) || 0;
    if (ms > 0) { timed += 1; totalMs += ms; }
  }
  const finish = (m) => [...m.values()].map((x) => ({
    ...x,
    points: round1(x.points),
    maxPoints: round1(x.maxPoints),
    percent: x.maxPoints > 0 ? Math.round((Math.max(0, x.points) / x.maxPoints) * 100) : 0,
  })).sort((a, b) => a.percent - b.percent || b.total - a.total);
  return {
    topics: finish(groups.topics),
    difficulty: finish(groups.difficulty),
    averageSecondsPerAnsweredQuestion: timed > 0 ? Math.round(totalMs / timed / 1000) : null,
  };
}

// The question list a student sees in review. Answer keys and explanations are included
// only when `revealKeys` is true (the exam is finished and its keys are not sealed).
export function buildReviewQuestions(gradedQuestions, { revealKeys, timeByQuestion = {}, flagged = new Set() }) {
  return gradedQuestions.map((g, i) => ({
    id: g.id,
    number: i + 1,
    order_num: g.order_num ?? i + 1,
    text: g.text,
    image_url: g.image_url ?? null,
    options: g.options ?? null,
    question_type: g.question_type || 'mcq',
    topic: g.topic ?? null,
    subtopic: g.subtopic ?? null,
    difficulty: g.difficulty ?? null,
    points: g.points,
    points_earned: round1(g.points_earned),
    user_answer: g.user_answer ?? null,
    status: g.status,
    is_correct: g.is_correct,
    flagged: flagged.has(g.id),
    time_spent_seconds: timeByQuestion[g.id] ? Math.round(Number(timeByQuestion[g.id]) / 1000) : null,
    correct: revealKeys ? correctAnswerDisplay(g) : null,
    correct_option_index: revealKeys ? (g.correct_option_index ?? null) : null,
    correct_answer_text: revealKeys ? (g.correct_answer_text ?? null) : null,
    explanation: revealKeys ? (g.explanation ?? null) : null,
  }));
}
