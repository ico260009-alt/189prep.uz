// Authoritative exam scoring, used by POST /api/submit-exam. Extracted unchanged from
// server.js so the rules can be regression-tested, with the fixes noted inline.
//
// Rules (docs/redesign/technical-constraints.md §6):
//   - DTM block tests: points by position. Questions 1-30 = 1.1, 31-60 = 3.1, 61-90 = 2.1.
//   - Every other exam: the question's own `points` (default 1).
//   - multipart_ab: full points if both parts match, half if exactly one part matches.
//   - written: case-insensitive match against any comma-separated accepted answer.
//     A-Level written answers that don't match exactly may additionally be checked for
//     mathematical equivalence by an AI grader (see gradeSubmission's writtenGrader).
//   - mcq / matching: the chosen option index (or option text) equals the answer key.
//   - true_false: two options, graded like mcq by index.
//   - numeric: the answer is a number (comma or dot decimal); correct when it is within
//     questions.answer_tolerance (default 0) of the key in correct_answer_text.
//   - multi_select: the key is a list of option indexes ("[0,2]" or "0,2"). Strict scoring
//     gives credit only for the exact set; partial scoring (the default) gives
//     (right picks - wrong picks) / number of right options, floored at 0.
//   - Optional per-test negative marking (mock_tests.scoring_config.negativeMarking, 0..1):
//     a wrong single-choice answer (mcq, true_false) loses that fraction of its points.
//     Unanswered questions never lose points, and the total never goes below 0.
//   - essay: never auto-scored here (graded separately by /api/grade-essay).
//   - Milliy sertifikat: the raw score is scaled to 75 for display (scaleToMilliy).
//   - Ona tili essay: reported as the AI's raw score out of 24, labelled an estimate.
//     No conversion to the 75-point scale is published, so none is applied.

export function dtmPointsForIndex(index) {
  if (index < 30) return 1.1;
  if (index < 60) return 3.1;
  return 2.1;
}

export function questionPoints(question, index, examSystem) {
  if (examSystem === 'dtm') return dtmPointsForIndex(index);
  if (question.points === null || question.points === undefined || question.points === '') return 1;
  const pts = Number(question.points);
  return Number.isFinite(pts) ? pts : 1;
}

export function hasAnswer(value) {
  return value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '');
}

// Text stored in attempts.user_answer. Fix: index 0 (option A) used to be stored as NULL
// because of a truthiness check, and multipart answers as "[object Object]".
export function serializeAnswer(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function parseOptions(options) {
  if (typeof options === 'string') {
    try { return JSON.parse(options); } catch { return null; }
  }
  return options;
}

const NUMBER_RE = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$/;

// "2,5" and "2.5" both mean 2.5. Returns null when the text is not a plain number.
export function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(',', '.');
  if (!NUMBER_RE.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

// Option indexes from [0,2], "[0,2]" or "0, 2"; null when malformed. Sorted, unique.
export function parseIndexList(value) {
  let list = value;
  if (typeof value === 'string') {
    const t = value.replace(/[[\]\s]/g, '');
    if (!/^\d{1,3}(,\d{1,3})*$/.test(t)) return null;
    list = t.split(',').map(Number);
  }
  if (!Array.isArray(list) || list.length === 0 || list.length > 50) return null;
  if (!list.every((n) => Number.isInteger(n) && n >= 0 && n < 1000)) return null;
  return [...new Set(list)].sort((a, b) => a - b);
}

export function normalizeScoringConfig(config) {
  const c = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
  const neg = Number(c.negativeMarking);
  return {
    multiSelect: c.multiSelect === 'strict' ? 'strict' : 'partial',
    negativeMarking: Number.isFinite(neg) && neg > 0 && neg <= 1 ? neg : 0,
  };
}

export function correctAnswerDisplay(question) {
  if (question.question_type === 'written' || question.question_type === 'multipart_ab'
    || question.question_type === 'numeric') {
    return question.correct_answer_text;
  }
  const opts = parseOptions(question.options);
  if (question.question_type === 'multi_select') {
    const idx = parseIndexList(question.correct_answer_text);
    if (!idx) return '';
    return idx.map((i) => (opts && opts[i] !== undefined ? opts[i] : String(i))).join('; ');
  }
  return opts ? opts[question.correct_option_index] : '';
}

// Deterministic grading of one question. Returns the fraction of its points earned
// (0..1) and whether it counts as correct.
export function gradeQuestion(question, userAns, scoring = {}) {
  if (!hasAnswer(userAns) || question.question_type === 'essay') return { isCorrect: false, fraction: 0 };
  if (Array.isArray(userAns) && userAns.length === 0) return { isCorrect: false, fraction: 0 };

  if (question.question_type === 'numeric') {
    const given = parseNumber(userAns);
    const key = parseNumber((question.correct_answer_text ?? '').toString());
    if (given === null || key === null) return { isCorrect: false, fraction: 0 };
    const tol = Number(question.answer_tolerance);
    const ok = Math.abs(given - key) <= (Number.isFinite(tol) && tol > 0 ? tol : 0) + 1e-12;
    return { isCorrect: ok, fraction: ok ? 1 : 0 };
  }

  if (question.question_type === 'multi_select') {
    const given = parseIndexList(userAns);
    const key = parseIndexList(question.correct_answer_text);
    if (!given || !key) return { isCorrect: false, fraction: 0 };
    const hits = given.filter((i) => key.includes(i)).length;
    const exact = hits === key.length && given.length === key.length;
    if (exact) return { isCorrect: true, fraction: 1 };
    if (normalizeScoringConfig(scoring).multiSelect === 'strict') return { isCorrect: false, fraction: 0 };
    const wrong = given.length - hits;
    return { isCorrect: false, fraction: Math.max(0, (hits - wrong) / key.length) };
  }

  const correctAns = (question.correct_answer_text || '').toString().trim();
  const userAnsStr = typeof userAns === 'object' ? '' : userAns.toString().trim();
  if (question.question_type === 'true_false') {
    const ok = /^\d+$/.test(userAnsStr) && question.correct_option_index !== null
      && question.correct_option_index !== undefined && Number(userAnsStr) === Number(question.correct_option_index);
    return { isCorrect: ok, fraction: ok ? 1 : 0 };
  }

  if (question.question_type === 'multipart_ab') {
    try {
      const u = typeof userAns === 'string' ? JSON.parse(userAns) : userAns;
      const c = JSON.parse(correctAns);
      const uA = (u.a || '').toString().trim().toLowerCase();
      const uB = (u.b || '').toString().trim().toLowerCase();
      const cA = (c.a || '').toString().trim().toLowerCase();
      const cB = (c.b || '').toString().trim().toLowerCase();
      if (uA !== '' && uB !== '' && uA === cA && uB === cB) return { isCorrect: true, fraction: 1 };
      if ((uA !== '' && uA === cA) || (uB !== '' && uB === cB)) return { isCorrect: false, fraction: 0.5 };
    } catch { /* malformed answer or key: no credit */ }
    return { isCorrect: false, fraction: 0 };
  }

  if (question.question_type === 'written') {
    const accepted = correctAns.split(',').map((s) => s.trim().toLowerCase()).filter((s) => s !== '');
    const ok = accepted.includes(userAnsStr.toLowerCase());
    return { isCorrect: ok, fraction: ok ? 1 : 0 };
  }

  // mcq / matching: compare by option index or by option text.
  const opts = parseOptions(question.options);
  const idx = question.correct_option_index;
  const correctOptionStr = opts && idx !== null && idx !== undefined && opts[idx] !== undefined && opts[idx] !== null
    ? opts[idx].toString().trim() : '';
  if ((correctAns !== '' && userAnsStr === correctAns) || (correctOptionStr !== '' && userAnsStr === correctOptionStr)) {
    return { isCorrect: true, fraction: 1 };
  }
  if (/^\d+$/.test(userAnsStr) && idx !== undefined && idx !== null && parseInt(userAnsStr, 10) === Number(idx)) {
    return { isCorrect: true, fraction: 1 };
  }
  return { isCorrect: false, fraction: 0 };
}

// Grades a whole submission.
//   questions: rows from public.questions (with answer keys), in exam order
//   answers:   { [questionId]: answer } as sent by the client
//   examSystem: mock_tests.exam_system, or null for practice/custom sessions
//   writtenGrader: optional async (question, userAnswerString) => boolean|null, called only
//     for written questions that did not match exactly. Used for A-Level equivalence
//     checks against the server-side answer key; a null/throw keeps the exact-match result.
//   scoring: mock_tests.scoring_config ({ multiSelect, negativeMarking }), optional
export const NEGATIVE_MARKING_TYPES = new Set(['mcq', 'true_false', null, undefined]);

export function questionStatus(g) {
  if (g.q.question_type === 'essay') return hasAnswer(g.userAns) ? 'pending' : 'unanswered';
  if (!hasAnswer(g.userAns) || (Array.isArray(g.userAns) && g.userAns.length === 0)) return 'unanswered';
  if (g.isCorrect) return 'correct';
  if (g.fraction > 0) return 'partial';
  return 'incorrect';
}

export async function gradeSubmission({ questions, answers, examSystem = null, writtenGrader = null, scoring = null }) {
  const safeAnswers = answers && typeof answers === 'object' ? answers : {};
  const config = normalizeScoringConfig(scoring);
  const graded = questions.map((q, i) => {
    const userAns = safeAnswers[q.id];
    const pts = questionPoints(q, i, examSystem);
    return { q, userAns, pts, ...gradeQuestion(q, userAns, config) };
  });

  if (writtenGrader) {
    const pending = graded.filter((g) => g.q.question_type === 'written' && !g.isCorrect && hasAnswer(g.userAns)
      && (g.q.correct_answer_text || '').toString().trim() !== '');
    const CONCURRENCY = 4;
    for (let i = 0; i < pending.length; i += CONCURRENCY) {
      await Promise.all(pending.slice(i, i + CONCURRENCY).map(async (g) => {
        try {
          const verdict = await writtenGrader(g.q, String(g.userAns).trim());
          if (verdict === true) { g.isCorrect = true; g.fraction = 1; }
        } catch (err) {
          console.error('Written answer AI grading failed; keeping exact-match result:', err.message);
        }
      }));
    }
  }

  let total = 0;
  let maxScore = 0;
  const attempts = [];
  const gradedQuestions = [];
  for (const g of graded) {
    const status = questionStatus(g);
    let pointsEarned = g.pts * g.fraction;
    if (status === 'incorrect' && config.negativeMarking > 0 && NEGATIVE_MARKING_TYPES.has(g.q.question_type)) {
      pointsEarned = -g.pts * config.negativeMarking;
    }
    total += pointsEarned;
    if (g.q.question_type !== 'essay') maxScore += g.pts;
    attempts.push({
      test_id: g.q.test_id ?? null,
      question_id: g.q.id,
      user_answer: serializeAnswer(g.userAns),
      is_correct: g.isCorrect,
      points_earned: pointsEarned,
    });
    gradedQuestions.push({
      ...g.q,
      points: g.pts,
      is_correct: g.isCorrect,
      points_earned: pointsEarned,
      user_answer: g.userAns,
      correct: correctAnswerDisplay(g.q),
      status,
    });
  }

  const finite = Number.isFinite(total);
  const count = (s) => gradedQuestions.filter((q) => q.status === s).length;
  return {
    score: finite ? Number(Math.max(0, total).toFixed(1)) : 0,
    scoreIsFinite: finite,
    maxScore: Number(maxScore.toFixed(1)),
    correctCount: gradedQuestions.filter((q) => q.is_correct).length,
    partialCount: count('partial'),
    incorrectCount: count('incorrect'),
    unansweredCount: count('unanswered'),
    answeredCount: gradedQuestions.length - count('unanswered'),
    attempts,
    gradedQuestions,
  };
}

export function scaleToMilliy(score, maxScore) {
  if (!(maxScore > 0)) return 0;
  return Number(((score / maxScore) * 75).toFixed(1));
}

