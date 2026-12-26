// Question bank and ten students for the learning tests. Test data only: it is loaded into the
// throwaway database of localStack.mjs and nowhere else.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const q = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb` : `'${String(v).replace(/'/g, "''")}'`);
export const uuid = (name) => { const h = crypto.createHash('sha256').update(`189prep-test:${name}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

const TOPICS = {
  ona_tili: ['Fonetika', 'Leksikologiya', 'Morfologiya', 'Sintaksis', 'Imlo qoidalari'],
  matematika: ['Algebra', 'Geometriya', 'Trigonometriya', 'Funksiyalar', 'Matnli masalalar'],
  tarix: ['Qadimgi davr', 'Temuriylar davri', 'Xonliklar davri', 'Mustaqillik davri'],
  fizika: ['Kinematika', 'Dinamika', 'Elektrostatika', 'Optika', 'Termodinamika'],
  ingliz_tili: ['Tenses', 'Articles', 'Prepositions', 'Reading comprehension'],
};
const LABEL = { ona_tili: 'ona tili', matematika: 'matematika', tarix: 'tarix', fizika: 'fizika', ingliz_tili: 'ingliz tili' };

// Every answer can be computed from the text, so a browser test can answer on purpose.
function question(testId, n, subject, { topicless = false, type = 'mcq' } = {}) {
  const a = 3 + ((n * 7) % 40); const b = 2 + ((n * 5) % 30); const sum = a + b;
  const topic = topicless ? null : TOPICS[subject][n % TOPICS[subject].length];
  const base = { id: uuid(`${testId}:${n}`), test_id: testId, order_num: n, topic, subtopic: topicless || n % 3 ? null : `${topic}: takrorlash`, difficulty: ['easy', 'medium', 'hard'][n % 3], status: 'published', points: 1,
    explanation_uz: `${a} va ${b} sonlarini qo'shamiz: $${a} + ${b} = ${sum}$.`, explanation_ru: `Складываем ${a} и ${b}: $${a} + ${b} = ${sum}$.`, question_type: type, options: null, correct_option_index: null, correct_answer_text: null };
  const text = `(${LABEL[subject]}, ${n}-savol) $${a} + ${b}$ yig'indini toping.`;
  if (type === 'numeric' || type === 'written') return { ...base, text, correct_answer_text: String(sum) };
  if (type === 'true_false') return { ...base, text: `(${n}-savol) $${a} + ${b} = ${sum}$ tengligi to'g'rimi?`, options: ["To'g'ri", "Noto'g'ri"], correct_option_index: 0 };
  if (type === 'multi_select') return { ...base, text: `(${n}-savol) Juft sonlarni belgilang.`, options: ['3', '4', '9', '10'], correct_answer_text: '[1,3]' };
  if (type === 'multipart_ab') return { ...base, text: `(${n}-savol) a) $${a} + 1$ ni toping. b) $${b} + 1$ ni toping.`, correct_answer_text: JSON.stringify({ a: String(a + 1), b: String(b + 1) }) };
  const k = n % 4; const options = [sum + 1, sum + 2, sum - 1, sum + 10]; options[k] = sum;
  return { ...base, text, options: options.map((o) => `$${o}$`), correct_option_index: k };
}
function insertTest({ id, title, subject, system, minutes, questions, premium = false }) {
  const cols = ['id', 'test_id', 'order_num', 'text', 'options', 'correct_option_index', 'correct_answer_text', 'explanation_uz', 'explanation_ru', 'points', 'topic', 'subtopic', 'difficulty', 'question_type', 'status'];
  return `INSERT INTO mock_tests (id, title, subject, exam_system, duration_minutes, question_count, is_premium, is_hidden) VALUES (${[id, title, subject, system, minutes, questions.length, premium, false].map(q).join(', ')});
INSERT INTO questions (${cols.join(', ')}) VALUES\n${questions.map((x) => `(${cols.map((c) => q(x[c])).join(', ')})`).join(',\n')};\n`;
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
function dtmPaper(name, title, second, premium = false) {
  const id = uuid(name);
  const subjectOf = (n) => (n <= 10 ? 'ona_tili' : n <= 20 ? 'matematika' : n <= 30 ? 'tarix' : n <= 60 ? 'matematika' : second);
  return { id, title, subject: `Matematika|${second === 'fizika' ? 'Fizika' : 'Ingliz tili'}`, system: 'dtm', minutes: 180, premium, questions: range(1, 90).map((n) => question(id, n, subjectOf(n))) };
}
export const TESTS = {
  dtm1: dtmPaper('dtm1', 'DTM blok test 1: Matematika va Fizika', 'fizika'), dtm2: dtmPaper('dtm2', 'DTM blok test 2: Matematika va Fizika', 'fizika'),
  dtm3: dtmPaper('dtm3', 'DTM blok test 3: Matematika va Fizika', 'fizika'), dtmPro: dtmPaper('dtmPro', 'DTM PRO blok test: Matematika va Fizika', 'fizika', true),
  dtmEng: dtmPaper('dtmEng', 'DTM blok test: Matematika va Ingliz tili', 'ingliz_tili'),
};
// One short national-certificate paper with every question type, and one without any topics.
TESTS.types = { id: uuid('types'), title: 'Milliy sertifikat: savol turlari', subject: 'Matematika', system: 'milliy_sertifikat', minutes: 40, questions: [] };
TESTS.types.questions = ['mcq', 'true_false', 'numeric', 'written', 'multi_select', 'multipart_ab', 'mcq', 'numeric'].map((type, i) => question(TESTS.types.id, i + 1, 'matematika', { type }));
TESTS.untagged = { id: uuid('untagged'), title: 'Milliy sertifikat: Fizika (mavzusiz)', subject: 'Fizika', system: 'milliy_sertifikat', minutes: 60, questions: [] };
TESTS.untagged.questions = range(1, 30).map((n) => question(TESTS.untagged.id, n, 'fizika', { topicless: true }));

const correctAnswer = (x) => (x.correct_option_index !== null ? String(x.correct_option_index) : x.correct_answer_text);
const wrongAnswer = (x) => (x.correct_option_index !== null ? String((x.correct_option_index + 1) % x.options.length) : x.question_type === 'multi_select' ? '[0]' : x.question_type === 'multipart_ab' ? '{"a":"0","b":"0"}' : '99999');
export const answerTo = (x, right = true) => (right ? correctAnswer(x) : wrongAnswer(x));
export const questionById = new Map(Object.values(TESTS).flatMap((t) => t.questions.map((x) => [x.id, x])));

// A finished exam `daysAgo` days ago. isRight(question, n) decides each answer; null leaves it out.
export function takeExam(db, userId, test, daysAgo, isRight) {
  const [sid] = db.psql(`SELECT create_exam_session('${test.id}');`, { role: 'authenticated', uid: userId });
  const dtm = (n) => (n <= 30 ? 1.1 : n <= 60 ? 3.1 : 2.1);
  const rows = test.questions.map((x) => { const r = isRight(x, x.order_num); return { x, r, pts: test.system === 'dtm' ? dtm(x.order_num) : 1, ms: 40_000 + ((x.order_num * 7919) % 90_000) }; });
  const score = rows.reduce((s, r) => s + (r.r ? r.pts : 0), 0); const max = rows.reduce((s, r) => s + r.pts, 0);
  const at = `now() - interval '${daysAgo} days'`;
  // Review scheduling follows the date an answer was given, as it does for a live answer.
  db.psql(`ALTER TABLE attempts DISABLE TRIGGER trg_attempts_to_reviews;
INSERT INTO attempts (user_id, test_id, question_id, session_id, user_answer, is_correct, points_earned, created_at) VALUES
${rows.map((r) => `('${userId}', '${test.id}', '${r.x.id}', '${sid}', ${r.r === null ? 'NULL' : q(answerTo(r.x, r.r))}, ${!!r.r}, ${r.r ? r.pts : 0}, ${at})`).join(',\n')};
INSERT INTO exam_session_answers (session_id, question_id, user_id, answer, time_spent_ms, client_seq) VALUES
${rows.map((r) => `('${sid}', '${r.x.id}', '${userId}', ${r.r === null ? 'NULL' : `to_jsonb(${q(answerTo(r.x, r.r))}::text)`}, ${r.ms}, 1)`).join(',\n')};
UPDATE test_sessions SET status = 'completed', score = ${score.toFixed(1)}, max_score = ${max.toFixed(1)}, correct_count = ${rows.filter((r) => r.r).length}, answered_count = ${rows.filter((r) => r.r !== null).length},
  question_total = ${rows.length}, time_spent_seconds = ${Math.round(rows.reduce((s, r) => s + r.ms, 0) / 1000)}, submit_reason = 'manual', started_at = ${at} - interval '2 hours', completed_at = ${at}, expires_at = ${at} WHERE id = '${sid}';
DO $$ DECLARE a record; BEGIN FOR a IN SELECT * FROM attempts WHERE session_id = '${sid}' AND user_answer IS NOT NULL LOOP
  PERFORM learning_apply_review(a.user_id, a.question_id, a.session_id, a.is_correct, (a.created_at AT TIME ZONE 'Asia/Tashkent')::date); END LOOP; END $$;
ALTER TABLE attempts ENABLE TRIGGER trg_attempts_to_reviews;`);
  return sid;
}

const inDays = (n) => new Date(Date.now() + 5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const DTM_GOAL = { examSystem: 'dtm', subjects: ['matematika', 'fizika'], targetScore: '160', minutesPerDay: 45, studyDays: [1, 2, 3, 4, 5, 6], status: 'completed' };

// key: what the student is for. Sign in with <key>@test.local and PASSWORD (localStack.mjs).
export const STUDENTS = ['new', 'returning', 'exhausted', 'premium', 'expired', 'nohistory', 'substantial', 'untagged', 'tomorrow', 'nodate'];

export function seedBank(stack) {
  for (const t of Object.values(TESTS)) stack.db.psql(insertTest(t));
  // The 1,200 original mathematics questions of the repository, published locally.
  stack.db.psql(fs.readFileSync(path.join(ROOT, 'supabase/seed/original_math_mocks.sql'), 'utf8'));
  stack.db.psql("UPDATE mock_tests SET is_hidden = false WHERE title LIKE '%mualliflik varianti 0%';");
}
export function seedStudents(stack) {
  const { db } = stack; const users = {};
  for (const key of STUDENTS) users[key] = stack.createUser({ id: uuid(`user:${key}`), email: `${key}@test.local`, name: { new: 'Aziza Yangi', returning: 'Bobur Qaytgan', exhausted: 'Dilnoza Limit', premium: 'Eldor Pro', expired: 'Feruza Tugagan', nohistory: 'Gulnora Tarixsiz', substantial: 'Husan Tajribali', untagged: 'Iroda Mavzusiz', tomorrow: 'Jasur Ertaga', nodate: 'Kamola Sanasiz' }[key] });
  const goal = (key, g) => db.psql(`SELECT learning_save_goals('${users[key].id}', ${q({ ...DTM_GOAL, ...g })});`);
  const pro = (key, until) => db.psql(`UPDATE profiles SET subscription_tier = 'pro', subscription_until = now() + interval '${until}' WHERE id = '${users[key].id}';`);
  // Weak in geometry, trigonometry and optics; strong in algebra.
  const typical = (seed) => (x, n) => { if ((n + seed) % 17 === 0) return null; const weak = ['Geometriya', 'Trigonometriya', 'Optika'].includes(x.topic); const strong = x.topic === 'Algebra'; return (n * 13 + seed * 7) % 10 < (weak ? 3 : strong ? 9 : 7); };

  takeExam(db, users.returning.id, TESTS.dtm1, 12, typical(1)); // no goal yet: onboarding is optional
  goal('exhausted', { examDateKind: 'exact', examDate: inDays(90) }); takeExam(db, users.exhausted.id, TESTS.dtm1, 5, typical(2));
  db.psql(`INSERT INTO learning_usage (user_id, day, metric, used) SELECT '${users.exhausted.id}', learning_today(), m, l FROM (VALUES ('practice', learning_setting('practice_free_daily')), ('review', learning_setting('review_free_daily'))) v(m, l);`);
  pro('premium', '60 days'); goal('premium', { examDateKind: 'exact', examDate: inDays(75) });
  takeExam(db, users.premium.id, TESTS.dtm1, 30, typical(3)); takeExam(db, users.premium.id, TESTS.dtm2, 9, typical(5));
  pro('expired', '-3 days'); goal('expired', { examDateKind: 'exact', examDate: inDays(60) }); takeExam(db, users.expired.id, TESTS.dtm1, 20, typical(4));
  goal('nohistory', { examDateKind: 'approximate', examPeriod: inDays(150).slice(0, 7), examDate: `${inDays(150).slice(0, 7)}-01` });
  pro('substantial', '200 days'); goal('substantial', { examDateKind: 'exact', examDate: inDays(120), targetScore: '175' });
  [[80, TESTS.dtm1], [62, TESTS.dtm2], [45, TESTS.dtm3], [31, TESTS.dtmPro], [16, TESTS.dtm1], [4, TESTS.dtm2]].forEach(([d, t], i) => {
    // Improves over time.
    const base = typical(i + 1); takeExam(db, users.substantial.id, t, d, (x, n) => { const r = base(x, n); return r === false && (n * 31 + i) % 12 < i ? true : r; });
  });
  goal('untagged', { examSystem: 'milliy_sertifikat', subjects: ['fizika'], targetScore: '60', examDateKind: 'exact', examDate: inDays(100) }); takeExam(db, users.untagged.id, TESTS.untagged, 6, (x, n) => n % 3 !== 0);
  pro('tomorrow', '30 days'); goal('tomorrow', { examDateKind: 'exact', examDate: inDays(1) }); takeExam(db, users.tomorrow.id, TESTS.dtm1, 3, typical(6));
  pro('nodate', '30 days'); goal('nodate', { examDateKind: 'unknown', examDate: null }); takeExam(db, users.nodate.id, TESTS.dtm2, 7, typical(7));
  return users;
}
