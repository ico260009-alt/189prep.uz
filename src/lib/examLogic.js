// Pure exam-client logic (no React, no network): server clock, remaining time, autosave
// back-off, answer helpers and the result object the results page renders. Kept free of
// imports so it is unit-tested in Node (tests/unit/exam-client.test.js).

// Offset between the server clock and this device, from one request/response pair.
// The server stamped serverNow somewhere between sentAt and receivedAt; assume midway.
export function clockOffsetMs(serverNowIso, sentAt, receivedAt) {
  const server = Date.parse(serverNowIso);
  if (!Number.isFinite(server)) return 0;
  return server - (sentAt + (receivedAt - sentAt) / 2);
}

// Whole seconds left until the server deadline, by the server's clock. Never negative.
export function remainingSeconds(deadlineIso, offsetMs, nowMs = Date.now()) {
  if (!deadlineIso) return null;
  const deadline = Date.parse(deadlineIso);
  if (!Number.isFinite(deadline)) return null;
  return Math.max(0, Math.ceil((deadline - (nowMs + offsetMs)) / 1000));
}

// Seconds left in the current pause. The server's pausedSeconds already counts the
// running pause up to serverNow; add what has passed since.
export function pauseSecondsLeft(state, offsetMs, nowMs = Date.now()) {
  if (!state?.paused) return 0;
  const serverNow = Date.parse(state.serverNow);
  const since = Number.isFinite(serverNow) ? Math.max(0, (nowMs + offsetMs - serverNow) / 1000) : 0;
  return Math.max(0, Math.floor((state.pauseAllowanceSeconds || 0) - (state.pausedSeconds || 0) - since));
}

// What the exam clock shows. The deadline of a paused exam already includes the pause up to
// serverNow, so while it is paused the clock stands at that moment.
export function examSecondsLeft(state, offsetMs, nowMs = Date.now()) {
  const pausedAt = state?.paused ? Date.parse(state.serverNow) : NaN;
  return Number.isFinite(pausedAt)
    ? remainingSeconds(state.deadline, 0, pausedAt)
    : remainingSeconds(state?.deadline, offsetMs, nowMs);
}

// The five subject blocks of a 90-question DTM paper and the weight of a question in each.
export const DTM_BLOCKS = [
  { from: 0, to: 10, points: 1.1 }, { from: 10, to: 20, points: 1.1 }, { from: 20, to: 30, points: 1.1 },
  { from: 30, to: 60, points: 3.1 }, { from: 60, to: 90, points: 2.1 },
];
export const dtmBlock = (index) => DTM_BLOCKS.findIndex((b) => index >= b.from && index < b.to);

// "18 / 24" (the AI's grade of an essay) -> { score: 18, max: 24, feedback }.
export function essayGrade(feedback, examSystem) {
  const match = feedback?.score ? /[0-9]+(?:[.,][0-9]+)?/.exec(String(feedback.score)) : null;
  if (!match) return null;
  return { score: parseFloat(match[0].replace(',', '.')), max: examSystem === 'ielts' ? 9 : 24, feedback };
}

export function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

// Retry delays for autosave after a failure: 1 s, 2 s, 4 s ... capped at 30 s.
export function backoffMs(attempt) {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
}

// Monotonic sequence numbers for autosave items: later edits always carry a larger
// number, also across a page reload on the same device (time-based, with a counter).
export function createSequencer(start = 0) {
  let last = start;
  return () => {
    const candidate = Date.now() * 100;
    last = candidate > last ? candidate : last + 1;
    return last;
  };
}

export function isAnswered(question, value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') {
    if (question?.question_type === 'multipart_ab') {
      try {
        const v = JSON.parse(value);
        return !!(String(v?.a ?? '').trim() || String(v?.b ?? '').trim());
      } catch { return value.trim() !== ''; }
    }
    return value.trim() !== '';
  }
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return !!(String(value.a ?? '').trim() || String(value.b ?? '').trim());
  return true;
}

// Server autosave stores normalised values; the UI keeps multipart answers as JSON text.
export function answerForUi(question, value) {
  if (question?.question_type === 'multipart_ab' && value && typeof value === 'object') return JSON.stringify(value);
  return value;
}

function parseOptions(options) {
  if (typeof options === 'string') {
    try { return JSON.parse(options); } catch { return null; }
  }
  return Array.isArray(options) ? options : null;
}

// Human-readable answer for the results page.
export function answerText(question, value) {
  if (!isAnswered(question, value)) return null;
  const type = question?.question_type || 'mcq';
  const opts = parseOptions(question?.options);
  if (['mcq', 'matching', 'true_false'].includes(type)) {
    const i = typeof value === 'number' ? value : (/^\d+$/.test(String(value)) ? Number(value) : null);
    if (i === null) return String(value);
    return opts && opts[i] !== undefined ? `${String.fromCharCode(65 + i)}) ${opts[i]}` : String.fromCharCode(65 + i);
  }
  if (type === 'multi_select') {
    const list = Array.isArray(value) ? value : String(value).replace(/[[\]\s]/g, '').split(',').filter(Boolean).map(Number);
    return list.map((i) => (opts && opts[i] !== undefined ? `${String.fromCharCode(65 + i)}) ${opts[i]}` : String.fromCharCode(65 + i))).join('; ');
  }
  if (type === 'multipart_ab') {
    let v = value;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return v; } }
    return `a) ${v?.a ?? ''}   b) ${v?.b ?? ''}`;
  }
  return String(value);
}

// Builds what ScoreReportModal renders from /api/submit-exam or /api/exam/review.
// The score always comes from the server; the browser only formats it.
export function buildResult(data, { subjectName, testId, examSystem, essay: gradedNow = null } = {}) {
  const graded = Array.isArray(data?.gradedQuestions) ? data.gradedQuestions : [];
  const system = examSystem || data?.session?.examSystem || 'dtm';
  const essay = gradedNow || essayGrade(data?.essay, system);
  const raw = Number(data?.score) || 0;
  const rawMax = Number(data?.maxScore) || 0;
  const milliy = system === 'milliy_sertifikat' && rawMax > 0;
  const earned = milliy ? Number(((raw / rawMax) * 75).toFixed(1)) : Number(raw.toFixed(1));
  const max = milliy ? 75 : Number(rawMax.toFixed(1));
  const spent = data?.timeSpentSeconds ?? data?.session?.timeSpentSeconds ?? null;
  return {
    sessionId: data?.sessionId || data?.session?.id || null,
    subject: { name: subjectName || data?.session?.title || 'Test', id: testId ?? data?.session?.testId ?? null, system },
    questions: graded.map((q) => ({ ...q, displayAnswer: answerText(q, q.user_answer) })),
    answers: Object.fromEntries(graded.map((q) => [q.id, answerText(q, q.user_answer)])),
    correctCount: Number(data?.correctCount ?? graded.filter((q) => q.is_correct).length),
    partialCount: Number(data?.partialCount ?? 0),
    unansweredCount: Number(data?.unansweredCount ?? graded.filter((q) => q.status === 'unanswered').length),
    earnedBall: earned,
    maxBall: max,
    rawScore: raw,
    rawMax,
    testScore: earned,
    timeSpent: spent === null ? null : formatClock(spent),
    timeSpentSeconds: spent,
    submitReason: data?.submitReason ?? data?.session?.submitReason ?? null,
    analytics: data?.analytics ?? null,
    completedAt: data?.session?.completedAt ?? null,
    contentSource: data?.contentSource ?? null,
    essayScore: essay?.score ?? null,
    essayMax: essay?.max ?? null,
    essayFeedback: essay?.feedback ?? null,
  };
}
