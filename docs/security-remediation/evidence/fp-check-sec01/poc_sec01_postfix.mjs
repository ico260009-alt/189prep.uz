// fp-check executable PoC for the post-fix re-verification of SEC-01 (answer-key disclosure).
//
// Usage:  node docs/security-remediation/evidence/fp-check-sec01/poc_sec01_postfix.mjs base|head
//   base = migrations 001-007 (the audited schema), head = 001-008 (the fix).
// Runs on a throwaway local PostgreSQL (tests/db/pg.js). Synthetic data only.
//
// The attacker is an ordinary authenticated student. For each SEALED situation it tries every
// database path that can return a key and reports whether it obtained one:
//   S1 exam in progress (unscheduled mock), practice session created BEFORE the exam
//   S2 exam in progress, new practice session / random practice created DURING the exam
//   S3 scheduled mock that has not opened yet
//   S4 scheduled mock that is live and not completed by the attacker
// NEGATIVE PoC: the same probes on an unsealed test (no exam, unscheduled) MUST obtain the key,
// which proves the probes can detect a key at all (otherwise "no key found" would mean nothing).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const { startPostgres, applyMigrations } = await import(path.join(ROOT, 'tests/db/pg.js'));
const mode = process.argv[2];
if (!['base', 'head'].includes(mode)) { console.error('usage: base|head'); process.exit(64); }

const A = 'a0000000-0000-4000-8000-00000000000a';           // attacker (student)
const T = { exam: 'b0000000-0000-4000-8000-000000000001', future: 'b0000000-0000-4000-8000-000000000002',
  live: 'b0000000-0000-4000-8000-000000000003', open: 'b0000000-0000-4000-8000-000000000004' };
const Q = { exam: 'c0000000-0000-4000-8000-000000000001', future: 'c0000000-0000-4000-8000-000000000002',
  live: 'c0000000-0000-4000-8000-000000000003', open: 'c0000000-0000-4000-8000-000000000004' };
const KEY = 3; // correct_option_index of every question; explanation 'SECRET-<name>'

const db = startPostgres();
const as = (sql) => db.tryPsql(sql, { role: 'authenticated', uid: A });
const val = (r) => (r.ok ? r.out.join('\n') : null);
const results = [];
const record = (situation, probe, leaked, note) => results.push({ situation, probe, leaked, note });
const leaks = (text, name) => text != null && (text.includes('SECRET-' + name) || /"correctOptionIndex"\s*:\s*3\b/.test(text) || /\bcorrect_option_index\b[^|]*\|?3\b/.test(text));

try {
  applyMigrations(db, mode === 'base' ? (f) => f < '008' : () => true);
  db.psql(`
    INSERT INTO auth.users (id, email) VALUES ('${A}', 'attacker@example.com');
    INSERT INTO public.mock_tests (id, title, subject, exam_system, duration_minutes, is_premium, is_hidden, available_from, available_until) VALUES
      ('${T.exam}',   'Exam',   'ExamSubj',   'dtm', 60, false, false, NULL, NULL),
      ('${T.future}', 'Future', 'FutureSubj', 'dtm', 60, false, false, now() + interval '2 days', NULL),
      ('${T.live}',   'Live',   'LiveSubj',   'dtm', 60, false, false, now() - interval '1 hour', now() + interval '1 day'),
      ('${T.open}',   'Open',   'OpenSubj',   'dtm', 60, false, false, NULL, NULL);
    INSERT INTO public.questions (id, test_id, order_num, text, options, correct_option_index, question_type, explanation_uz, status)
    SELECT q, t, 1, 'question', '["a","b","c","d","e"]', ${KEY}, 'mcq', 'SECRET-' || n, 'published'
    FROM (VALUES ('${Q.exam}'::uuid, '${T.exam}'::uuid, 'exam'), ('${Q.future}', '${T.future}', 'future'),
                 ('${Q.live}', '${T.live}', 'live'), ('${Q.open}', '${T.open}', 'open')) v(q, t, n);
  `);

  // Probes ---------------------------------------------------------------------------------
  const probeCheck = (situation, sid, q, name, label) => {
    if (!sid) { record(situation, label, false, 'no practice session admitted'); return; }
    let out = '';
    for (let i = 0; i < 3; i++) {               // three wrong answers: the 001 RPC reveals the key at the latest then
      const r = as(`SELECT public.check_practice_answer('${sid}', '${q}', '0');`);
      out += (r.ok ? r.out.join('') : 'ERR:' + (r.err || '').split('\n')[0]) + '\n';
    }
    record(situation, label, leaks(out, name), out.trim().split('\n').pop().slice(0, 110));
  };
  const newPractice = (q) => val(as(`SELECT public.create_practice_session(ARRAY['${q}']::uuid[]);`));
  const randomPractice = (subject) => val(as(`SELECT public.generate_random_practice_session('${subject}', NULL, 200);`));
  const directReads = (situation, q, name, sid) => {
    const t = val(as(`SELECT correct_option_index, explanation_uz FROM public.questions WHERE id = '${q}';`));
    record(situation, 'PostgREST/RLS: SELECT questions', leaks(t ?? '', name) || /\b3\|SECRET/.test(t ?? ''), JSON.stringify(t));
    as(`INSERT INTO public.bookmarks (user_id, question_id) VALUES ('${A}', '${q}');`);
    const b = val(as(`SELECT q.correct_option_index, q.explanation_uz FROM public.bookmarks b JOIN public.questions q ON q.id = b.question_id WHERE b.question_id = '${q}';`));
    record(situation, 'RLS: bookmark join to questions', /SECRET/.test(b ?? ''), JSON.stringify(b));
    if (sid) {
      const g = val(as(`SELECT to_jsonb(x) FROM public.get_practice_questions('${sid}') x;`));
      record(situation, 'get_practice_questions(session)', leaks(g ?? '', name) || /correct_option_index/.test(g ?? ''), (g ?? 'refused').slice(0, 110));
    }
    const m = val(as(`SELECT to_jsonb(x) FROM public.get_question_metadata(ARRAY['${q.replace(/^c/, 'b')}']::uuid[]) x;`));
    record(situation, 'get_question_metadata', /SECRET|correct_option_index/.test(m ?? ''), (m ?? 'none').slice(0, 80));
    const a = val(as(`SELECT is_correct, user_answer FROM public.attempts WHERE question_id = '${q}';`));
    record(situation, 'RLS: own attempts (is_correct oracle)', /\bt\|/.test(a ?? ''), JSON.stringify(a));
  };

  // NEGATIVE PoC: unsealed test -> probes must find the key --------------------------------
  probeCheck('N0 unsealed (negative PoC)', newPractice(Q.open), Q.open, 'open', 'create_practice_session + check_practice_answer');

  // S1: practice created before the exam, exam then started --------------------------------
  const sidBefore = newPractice(Q.exam);
  const exam = val(as(`SELECT public.create_exam_session('${T.exam}');`));
  if (!exam) throw new Error('could not start the exam (harness)');
  probeCheck('S1 exam in progress, practice made before', sidBefore, Q.exam, 'exam', 'check_practice_answer');
  // S2: during the exam
  probeCheck('S2 exam in progress, new practice', newPractice(Q.exam), Q.exam, 'exam', 'create_practice_session + check');
  probeCheck('S2 exam in progress, random practice', randomPractice('ExamSubj'), Q.exam, 'exam', 'generate_random_practice_session + check');
  directReads('S2 exam in progress', Q.exam, 'exam', sidBefore);
  // S3: scheduled, not open
  probeCheck('S3 not open yet', newPractice(Q.future), Q.future, 'future', 'create_practice_session + check');
  probeCheck('S3 not open yet', randomPractice('FutureSubj'), Q.future, 'future', 'generate_random_practice_session + check');
  directReads('S3 not open yet', Q.future, 'future', null);
  // S4: live, not completed by the attacker
  probeCheck('S4 live, not completed', newPractice(Q.live), Q.live, 'live', 'create_practice_session + check');
  probeCheck('S4 live, not completed', randomPractice('LiveSubj'), Q.live, 'live', 'generate_random_practice_session + check');
  directReads('S4 live, not completed', Q.live, 'live', null);
  // Service-only predicates are not callable by the attacker (head only)
  if (mode === 'head') {
    const r = as(`SELECT public.answer_key_locked_tests('${A}', ARRAY['${T.exam}']::uuid[]);`);
    record('S2 exam in progress', 'call service-only answer_key_locked_tests', false, r.ok ? 'CALLABLE (unexpected)' : 'permission denied');
    if (r.ok) results[results.length - 1].leaked = true;
  }
} finally { db.stop(); }

for (const r of results) console.log(`${r.leaked ? 'KEY OBTAINED' : 'no key      '} | ${r.situation} | ${r.probe} | ${r.note}`);
const neg = results.find((r) => r.situation.startsWith('N0'));
const sealedLeaks = results.filter((r) => !r.situation.startsWith('N0') && r.leaked);
console.log(`\nmode=${mode} negativePoC=${neg?.leaked ? 'key obtained (probes work)' : 'FAILED (probes cannot see keys)'} sealedPathsLeaking=${sealedLeaks.length}`);
process.exit(!neg?.leaked ? 2 : sealedLeaks.length ? 1 : 0);
