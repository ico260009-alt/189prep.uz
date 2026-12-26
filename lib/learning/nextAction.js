// The one thing to do now. Order: finish what was started, today's plan, the daily set, due
// reviews, the weakest topic, a mock exam. Pure, so every screen gives the same advice. Nothing
// is offered that today's allowance or the question bank would refuse.
export function nextAction({ unfinishedExam, unfinishedPractice, plan, daily, reviews, usage, weak, mock }) {
  if (unfinishedExam) return { kind: 'continue_exam', testId: unfinishedExam.testId, title: unfinishedExam.title, sessionId: unfinishedExam.id };
  if (daily?.status === 'in_progress' && daily.answered > 0) return { kind: 'continue_daily', sessionId: daily.sessionId, answered: daily.answered, total: daily.total };
  const practiceLeft = usage?.practice?.remaining ?? Infinity; const reviewsLeft = usage?.review?.remaining ?? Infinity;
  const used = { topic: practiceLeft === 0, review: reviewsLeft === 0 }; // the rest of the set waits for tomorrow
  if (unfinishedPractice && !used[unfinishedPractice.kind]) return { kind: 'continue_practice', sessionId: unfinishedPractice.id, practiceKind: unfinishedPractice.kind, answered: unfinishedPractice.answered, total: unfinishedPractice.total };
  // A free account's preview of the plan is made of the steps below.
  const task = plan?.status === 'ready' && plan.today.find((t) => t.status === 'pending');
  if (task && task.kind !== 'daily') return { kind: 'plan_task', task };
  if (daily && daily.status !== 'completed' && daily.available !== false) return { kind: 'daily', total: daily.total };
  if (reviews?.due > 0 && reviewsLeft > 0) return { kind: 'review', count: Math.min(reviews.due, reviewsLeft) };
  const topic = weak?.status === 'ready' && practiceLeft > 0 && weak.topics.find((t) => t.available !== 0 && !t.doneToday);
  if (topic) return { kind: 'weak_topic', topic };
  if (mock) return { kind: 'mock', testId: mock.id, title: mock.title, minutes: mock.minutes, premium: mock.premium };
  return { kind: 'done' };
}
