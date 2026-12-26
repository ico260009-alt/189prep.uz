// Test content for the QA run, in a LOCAL Supabase stack only.
import { createClient } from '@supabase/supabase-js';

export const URL_ = process.env.VITE_SUPABASE_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(URL_ || '')) throw new Error('QA suite runs only against a local Supabase');
export const db = createClient(URL_, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

const id = (n) => `aaaa0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const T = {
  MIX: id(1), SHORT: id(2), PREM: id(3), HIDDEN: id(4), FUTURE: id(5), CLOSED: id(6), DTM: id(7), ESSAY: id(8),
  PDF: id(9), AL1: id(10), AL2: id(11), ENG: id(12), ONA: id(13), NOQ: id(14),
  MATH1: '41137828-73b8-5f99-988d-ce5253c21c3b', MATH2: '9e12eb25-46db-5f67-8349-76fc3dc27ba2',
};
const day = 86400e3;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const test = (key, title, subject, more = {}) => ({ id: T[key], title, subject, exam_system: 'milliy_sertifikat', duration_minutes: 30, question_count: 4, is_premium: false, is_hidden: false, available_from: null, available_until: null, paper_number: null, pdf_url: null, essay_topic: null, scoring_config: {}, ...more });
const mcq = (text, options, i, more = {}) => ({ text, options, correct_option_index: i, question_type: 'mcq', explanation_uz: 'Izoh: ' + options[i], explanation_ru: 'Пояснение: ' + options[i], topic: 'Umumiy', difficulty: 'easy', points: 1, ...more });
const four = (s) => [0, 1, 2, 3].map((i) => mcq(`${s} savoli ${i + 1}: ${i + 2} + 1 = ?`, [String(i + 3), '20', '30', '40'], 0));

export const TESTS = [
  test('MIX', 'QA Aralash sinov', 'Matematika', { question_count: 7 }),
  test('SHORT', 'QA Bir daqiqalik sinov', 'Matematika', { duration_minutes: 1 }),
  test('PREM', 'QA Premium sinov', 'Matematika', { is_premium: true }),
  test('HIDDEN', 'QA Yashirin sinov', 'Matematika', { is_hidden: true }),
  test('FUTURE', 'QA Kelajakdagi sinov', 'Matematika', { available_from: iso(5 * day), available_until: iso(9 * day) }),
  test('CLOSED', 'QA Yopilgan sinov', 'Matematika', { available_from: iso(-9 * day), available_until: iso(-2 * day) }),
  test('DTM', 'QA DTM blok', 'Matematika | Fizika', { exam_system: 'dtm', duration_minutes: 180, question_count: 90 }),
  test('ESSAY', 'QA Esse sinovi', 'Ona tili va adabiyot', { question_count: 1, essay_topic: 'Kitobning inson hayotidagi o‘rni' }),
  test('PDF', 'QA PDF sinovi', 'Matematika', { question_count: 4 }),
  test('AL1', 'QA A-Level - Paper 1', 'Matematika', { exam_system: 'alevel', paper_number: 1, duration_minutes: 20 }),
  test('AL2', 'QA A-Level - Paper 2', 'Matematika', { exam_system: 'alevel', paper_number: 2, duration_minutes: 25 }),
  test('ENG', 'QA Ingliz tili', 'Ingliz tili', { exam_system: 'ielts' }),
  test('ONA', 'QA Ona tili', 'Ona tili va adabiyot', {}),
  test('NOQ', 'QA Savolsiz sinov', 'Kimyo', { question_count: null }),
];
const QUESTIONS = {
  MIX: [
    mcq('Hisoblang: $\\frac{1}{2}+\\frac{1}{2}$', ['$0$', '$1$', '$2$', '$3$'], 1, { topic: 'Arifmetika' }),
    { text: '7 tub son.', options: ['To‘g‘ri', 'Noto‘g‘ri'], correct_option_index: 0, question_type: 'true_false', points: 1, topic: 'Sonlar', difficulty: 'easy' },
    { text: '√2,25 ni toping.', options: null, correct_answer_text: '1,5', answer_tolerance: 0, question_type: 'numeric', points: 2, topic: 'Algebra', difficulty: 'medium' },
    { text: 'Juft sonlarni belgilang.', options: ['3', '4', '9', '10'], correct_answer_text: '[1,3]', question_type: 'multi_select', points: 2, topic: 'Sonlar', difficulty: 'medium' },
    { text: 'Uchburchak ichki burchaklari yig‘indisi necha gradus?', options: null, correct_answer_text: '180', question_type: 'written', points: 1, topic: 'Geometriya', difficulty: 'easy' },
    { text: 'a) 2+2 b) 3+3', options: null, correct_answer_text: '{"a":"4","b":"6"}', question_type: 'multipart_ab', points: 2, topic: 'Arifmetika', difficulty: 'easy' },
    { text: 'Moslang: poytaxt - Toshkent (A), Samarqand (B)', options: ['A', 'B', 'C', 'D', 'E', 'F'], correct_option_index: 0, question_type: 'matching', points: 1, topic: 'Umumiy', difficulty: 'easy' },
  ],
  DTM: Array.from({ length: 90 }, (_, i) => mcq(`Savol matni ${i + 1}: ${i + 1} + 1 = ?`, [String(i + 2), 'x', 'y', 'z'], 0, { topic: `Mavzu ${i % 9 + 1}` })),
  ESSAY: [{ text: 'Kitobning inson hayotidagi o‘rni haqida esse yozing.', options: null, question_type: 'essay', points: 24, topic: 'Esse', difficulty: 'medium' }],
  NOQ: [],
};

async function must(p) { const r = await p; if (r.error) throw new Error(JSON.stringify(r.error)); return r.data; }

export async function seed() {
  // Questions are inserted while the test is hidden, then the test is opened.
  const have = new Set((await must(db.from('mock_tests').select('id').in('id', Object.values(T)))).map((t) => t.id));
  for (const t of TESTS) {
    if (have.has(t.id)) continue;
    await must(db.from('mock_tests').insert(t));
    const key = Object.keys(T).find((k) => T[k] === t.id);
    const qs = (QUESTIONS[key] || four(t.title)).map((q, i) => ({ status: 'published', ...q, test_id: t.id, order_num: i + 1 }));
    for (const q of qs) for (const k of ['options', 'correct_option_index', 'correct_answer_text', 'answer_tolerance', 'explanation_uz', 'explanation_ru']) q[k] ??= null;
    if (qs.length) await must(db.from('questions').insert(qs));
  }
  await must(db.from('mock_tests').update({ is_hidden: false }).in('id', [T.MATH1, T.MATH2]));
}

let n = 0;
export const PASSWORD = 'Sinov-parol-2026';
// A fresh account per test case, so cases never depend on each other.
export async function makeUser({ name = 'Sinov Oquvchi', tier = 'free', role = 'user', suspended = false, until = iso(30 * day), prefix = 'qa', goal = null } = {}) {
  const email = `${prefix}.${Date.now().toString(36)}${process.pid}${n++}@example.test`;
  const { user } = await must(db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name } }));
  const patch = { full_name: name };
  if (tier !== 'free') Object.assign(patch, { subscription_tier: tier, subscription_until: until });
  if (role !== 'user') patch.role = role;
  if (suspended) patch.is_suspended = true;
  await must(db.from('profiles').update(patch).eq('id', user.id));
  // The home page takes a brand-new student to the goal set-up. Here that is put off, or a goal is set.
  await must(db.rpc('learning_save_goals', { p_user_id: user.id, p: { status: goal ? 'completed' : 'skipped', ...goal } }));
  return { id: user.id, email, password: PASSWORD, name };
}
if (process.argv[1]?.endsWith('seed.mjs')) { await seed(); console.log('seeded'); }
