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
//   - essay: never auto-scored here (graded separately by /api/grade-essay).
//   - Milliy sertifikat: the raw score is scaled to 75 for display (scaleToMilliy).
//   - Ona tili essay: raw /24 -> 75 - (24 - raw) * 2 (onatiliEssayTo75).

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

export function correctAnswerDisplay(question) {
  if (question.question_type === 'written' || question.question_type === 'multipart_ab') {
    return question.correct_answer_text;
  }
  const opts = parseOptions(question.options);
  return opts ? opts[question.correct_option_index] : '';
}

// Deterministic grading of one question. Returns the fraction of its points earned
// (1, 0.5 or 0) and whether it counts as correct.
export function gradeQuestion(question, userAns) {
  if (!hasAnswer(userAns) || question.question_type === 'essay') return { isCorrect: false, fraction: 0 };

  const correctAns = (question.correct_answer_text || '').toString().trim();
  const userAnsStr = typeof userAns === 'object' ? '' : userAns.toString().trim();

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
export async function gradeSubmission({ questions, answers, examSystem = null, writtenGrader = null }) {
  const safeAnswers = answers && typeof answers === 'object' ? answers : {};
  const graded = questions.map((q, i) => {
    const userAns = safeAnswers[q.id];
    const pts = questionPoints(q, i, examSystem);
    return { q, userAns, pts, ...gradeQuestion(q, userAns) };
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
    const pointsEarned = g.pts * g.fraction;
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
    });
  }

  const finite = Number.isFinite(total);
  return {
    score: finite ? Number(total.toFixed(1)) : 0,
    scoreIsFinite: finite,
    maxScore: Number(maxScore.toFixed(1)),
    correctCount: gradedQuestions.filter((q) => q.is_correct).length,
    attempts,
    gradedQuestions,
  };
}

export function scaleToMilliy(score, maxScore) {
  if (!(maxScore > 0)) return 0;
  return Number(((score / maxScore) * 75).toFixed(1));
}

export function onatiliEssayTo75(raw) {
  let r = Number(raw);
  if (!Number.isFinite(r)) return null;
  if (r > 24) r = 24;
  const score = 75 - ((24 - r) * 2);
  return score < 0 ? 0 : score;
}
