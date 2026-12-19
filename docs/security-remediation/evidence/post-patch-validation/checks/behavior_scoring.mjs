// Unchanged behaviour: server-side grading and Telegram hash computation give identical output.
const c = process.env.PPV_CHECKOUT;
const { gradeSubmission } = await import(c + '/lib/scoring.js');
const { computeTelegramHash } = await import(c + '/lib/telegramAuth.js');
const questions = [
  { id: 'q1', test_id: 't', question_type: 'mcq', options: ['a', 'b'], correct_option_index: 1, points: 1 },
  { id: 'q2', test_id: 't', question_type: 'written', correct_answer_text: '3/4, 0.75', points: 2 },
  { id: 'q3', test_id: 't', question_type: 'mcq', options: ['a', 'b'], correct_option_index: 0, points: 1 },
];
const r = await gradeSubmission({ questions, answers: { q1: 1, q2: '0.75', q3: 1 } });
console.log(JSON.stringify({ score: r.score, maxScore: r.maxScore, correctCount: r.correctCount, attempts: r.attempts }));
console.log(computeTelegramHash({ id: 777, first_name: 'Ali', auth_date: '1700000000' }, '123456:TEST'));
