// Client-side exam logic (src/lib/examLogic.js): server clock, timer, pause countdown,
// back-off, sequence numbers, answer display and the result object.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  clockOffsetMs, remainingSeconds, pauseSecondsLeft, formatClock, backoffMs, createSequencer,
  isAnswered, answerForUi, answerText, buildResult,
} from '../../src/lib/examLogic.js';

describe('server clock', () => {
  test('offset assumes the server stamped the middle of the round trip', () => {
    assert.equal(clockOffsetMs(new Date(10_500).toISOString(), 10_000, 10_200), 400);
    assert.equal(clockOffsetMs('garbage', 0, 0), 0);
  });

  test('remaining time follows the server deadline, not the device clock', () => {
    const deadline = new Date(100_000).toISOString();
    // Device clock 30 s behind the server: 40 s on the device is 70 s on the server.
    assert.equal(remainingSeconds(deadline, 30_000, 40_000), 30);
    assert.equal(remainingSeconds(deadline, 0, 200_000), 0, 'never negative');
    assert.equal(remainingSeconds(null, 0, 0), null);
  });

  test('pause countdown uses the server’s pause total', () => {
    const state = { paused: true, serverNow: new Date(50_000).toISOString(), pausedSeconds: 100, pauseAllowanceSeconds: 300 };
    assert.equal(pauseSecondsLeft(state, 0, 50_000), 200);
    assert.equal(pauseSecondsLeft(state, 0, 110_000), 140);
    assert.equal(pauseSecondsLeft(state, 0, 999_000), 0);
    assert.equal(pauseSecondsLeft({ paused: false }, 0, 0), 0);
  });

  test('clock format', () => {
    assert.equal(formatClock(3725), '01:02:05');
    assert.equal(formatClock(-4), '00:00:00');
  });
});

describe('autosave helpers', () => {
  test('back-off doubles up to 30 s', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  });

  test('sequence numbers strictly increase and stay safe integers', () => {
    const next = createSequencer();
    const a = next(); const b = next(); const c = next();
    assert.ok(a < b && b < c);
    assert.ok(Number.isSafeInteger(c));
    const resumed = createSequencer(c + 1e9);
    assert.ok(resumed() > c);
  });
});

describe('answers', () => {
  const mcq = { question_type: 'mcq', options: ['3', '4'] };
  test('isAnswered by type', () => {
    assert.equal(isAnswered(mcq, 0), true, 'option A counts');
    assert.equal(isAnswered(mcq, undefined), false);
    assert.equal(isAnswered({ question_type: 'written' }, '   '), false);
    assert.equal(isAnswered({ question_type: 'multi_select' }, []), false);
    assert.equal(isAnswered({ question_type: 'multipart_ab' }, '{"a":"","b":" "}'), false);
    assert.equal(isAnswered({ question_type: 'multipart_ab' }, '{"a":"1","b":""}'), true);
  });
  test('multipart answers are kept as JSON text in the UI', () => {
    assert.equal(answerForUi({ question_type: 'multipart_ab' }, { a: '1', b: '2' }), '{"a":"1","b":"2"}');
    assert.equal(answerForUi(mcq, 1), 1);
  });
  test('answer text for results', () => {
    assert.equal(answerText(mcq, 1), 'B) 4');
    assert.equal(answerText({ question_type: 'multi_select', options: ['a', 'b', 'c'] }, [0, 2]), 'A) a; C) c');
    assert.equal(answerText({ question_type: 'numeric' }, '2,5'), '2,5');
    assert.equal(answerText(mcq, null), null);
  });
});

describe('result object', () => {
  const data = {
    sessionId: 's1', score: 3, maxScore: 4, correctCount: 1, partialCount: 1, unansweredCount: 1, timeSpentSeconds: 95,
    submitReason: 'timeout', analytics: { topics: [] },
    gradedQuestions: [
      { id: 'a', question_type: 'mcq', options: ['x', 'y'], user_answer: 1, status: 'correct', is_correct: true },
      { id: 'b', question_type: 'multi_select', options: ['x', 'y'], user_answer: [0], status: 'partial' },
      { id: 'c', question_type: 'mcq', options: ['x', 'y'], user_answer: null, status: 'unanswered' },
    ],
  };
  test('score comes from the server; Milliy is shown on the 75 scale', () => {
    const r = buildResult(data, { subjectName: 'Matematika', testId: 't', examSystem: 'milliy_sertifikat' });
    assert.equal(r.earnedBall, 56.3);
    assert.equal(r.maxBall, 75);
    assert.equal(r.rawScore, 3);
    assert.equal(r.timeSpent, '00:01:35');
    assert.equal(r.submitReason, 'timeout');
    assert.equal(r.answers.a, 'B) y');
    assert.equal(r.answers.c, null);
    assert.equal(r.sessionId, 's1');
  });
  test('other systems keep raw points', () => {
    const r = buildResult(data, { examSystem: 'dtm' });
    assert.deepEqual([r.earnedBall, r.maxBall, r.unansweredCount], [3, 4, 1]);
  });
});
