// docs/redesign/tools/preflight_012.sql predicts exactly which exams the runtime refuses.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PG_BIN, startPostgres, applyMigrations, applyMigrationFiles } from './pg.js';
import { examProblem } from '../../shared/examQuestions.js';

const skip = PG_BIN ? false : 'PostgreSQL server binaries not installed';
const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const PREFLIGHT = read('docs/redesign/tools/preflight_012.sql');
const { content } = JSON.parse(read('tests/fixtures/grading-parity.json'));
const lit = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
let db;
let n = 0;
const addTest = (title, { system = 'milliy_sertifikat', declared, subject = 'A|B', pdf = null, hidden = false }, rows) => {
  n += 1;
  const id = `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  db.psql(`INSERT INTO public.mock_tests (id, title, subject, exam_system, is_hidden, duration_minutes, question_count, pdf_url)
    VALUES ('${id}', ${lit(title)}, ${lit(subject)}, '${system}', ${hidden}, 60, ${declared ?? 'NULL'}, ${lit(pdf)});
    INSERT INTO public.questions (test_id, order_num, text, image_url, status, question_type, options, correct_option_index, correct_answer_text, answer_tolerance)
    SELECT '${id}', r.order_num, coalesce(r.text, ''), r.image_url, coalesce(r.status, 'published'), coalesce(r.question_type, 'mcq'), r.options, r.correct_option_index, r.correct_answer_text, r.answer_tolerance
    FROM jsonb_populate_recordset(NULL::public.questions, ${lit(JSON.stringify(rows))}::jsonb) r;`);
};
const mcq = (i, extra = {}) => ({ order_num: i, text: `q${i}`, options: ['1', '2', '3', '4'], correct_option_index: 1, ...extra });
const many = (count, change = {}) => Array.from({ length: count }, (_, i) => mcq(i + 1, change[i + 1]));

before(() => {
  if (skip) return;
  db = startPostgres();
  applyMigrations(db, (f) => f < '012');
  addTest('DTM complete', { system: 'dtm', declared: 90 }, many(90));
  addTest('DTM blank correct option', { system: 'dtm', declared: 90 }, many(90, { 7: { options: ['1', '', '3', '4'] } }));
  addTest('DTM repeated option', { system: 'dtm', declared: 90 }, many(90, { 8: { options: ['1', '2', '1', '4'] } }));
  addTest('DTM one question', { system: 'dtm', declared: 90 }, many(1));
  addTest('DTM one main subject', { system: 'dtm', declared: 90, subject: 'A' }, many(90));
  addTest('DTM repeated numbers', { system: 'dtm', declared: 3 }, many(3, { 2: { order_num: 1 } }));
  addTest('DTM gap', { system: 'dtm', declared: 3 }, many(3, { 3: { order_num: 5 } }));
  addTest('PDF', { declared: 2, pdf: 'exam-pdfs/x.pdf' }, many(2, { 1: { text: '', options: ['', '', '', ''] } }));
  addTest('Old keys', { declared: 5 }, [mcq(1, { correct_option_index: 0, correct_answer_text: '3' }), mcq(2, { correct_option_index: null, correct_answer_text: '3' }),
    { order_num: 3, text: 'w', question_type: 'written', correct_answer_text: '1,250' }, { order_num: 4, text: 'w', question_type: 'written', correct_answer_text: '5,6' }, { order_num: 5, text: 'n', question_type: 'numeric', correct_answer_text: '0' }]);
  addTest('No declared count', {}, many(2, { 2: { status: 'pending_review' } }));
  addTest('Hidden and empty', { declared: 3, hidden: true }, []);
  // Every kind of content problem, each as a test of one question.
  content.filter((c) => !(c.q.answer_tolerance < 0)).forEach((c) => addTest(`case: ${c.name}`, { declared: 1, pdf: c.pdf ? 'exam-pdfs/x.pdf' : null }, [{ order_num: 1, ...c.q }]));
});
after(() => db?.stop());

test('the report before migrating equals what the server refuses afterwards', { skip }, () => {
  const dump = () => db.psql(`SELECT md5(string_agg(q::text, '' ORDER BY q.id)) FROM public.questions q; SELECT md5(string_agg(t::text, '' ORDER BY t.id)) FROM public.mock_tests t; SELECT count(*) FROM pg_proc;`);
  const untouched = dump();
  const report = db.psql(PREFLIGHT);
  assert.deepEqual(dump(), untouched, 'nothing written, no function left behind');
  const lines = (start) => report.filter((l) => l.startsWith(`${start}|`)).map((l) => l.slice(start.length + 1));
  const named = (l) => !l.startsWith('case: ');

  assert.deepEqual(lines('renumbered'), ['DTM repeated numbers|dtm|3|1']);
  assert.deepEqual(lines('approved question will not count').filter(named),
    ['DTM blank correct option|empty_correct|1|7', 'DTM repeated option|duplicate_options|1|8', 'Old keys|ambiguous_key|1|3']);
  assert.deepEqual(lines('index and text key disagree').filter(named), ['Old keys|1']);
  assert.deepEqual(lines('written key read as a decimal').filter(named), ['Old keys|1|4']);
  assert.deepEqual(lines('hidden test would not start'), ['Hidden and empty|milliy_sertifikat|empty|3|0|0']);
  const refused = lines('visible test will not start');
  assert.deepEqual(refused.filter(named), [
    'DTM blank correct option|dtm|count|90|89|1', 'DTM gap|dtm|order|3|3|0', 'DTM one main subject|dtm|sections|90|90|0',
    'DTM one question|dtm|count|90|1|0', 'DTM repeated option|dtm|count|90|89|1', 'No declared count|milliy_sertifikat|unapproved||1|1', 'Old keys|milliy_sertifikat|count|5|4|1']);

  applyMigrationFiles(db, (f) => f >= '012');
  const runtime = db.psql(`SELECT t.title || '|' || s.problem FROM public.mock_tests t CROSS JOIN LATERAL public.exam_question_set(t.id) s WHERE NOT s.ready AND NOT t.is_hidden ORDER BY 1`);
  assert.deepEqual(refused.map((l) => { const [title, , problem] = l.split(/\|(?=milliy|dtm|[a-z_]+\||$)/); return `${title}|${problem?.split('|')[0]}`; }).sort(), [...runtime].sort());
  assert.ok(runtime.length > 30, `${runtime.length} refused tests compared`);
  assert.deepEqual(db.psql(PREFLIGHT).filter((l) => l.startsWith('visible')), report.filter((l) => l.startsWith('visible')), 'the same answer afterwards');

  // And JavaScript, which tells the admin.
  const all = JSON.parse(db.psql(`SELECT json_agg(json_build_object('t', t, 'q', (SELECT coalesce(json_agg(q), '[]') FROM public.questions q WHERE q.test_id = t.id), 'p', (public.exam_question_set(t.id)).problem)) FROM public.mock_tests t`).join('\n'));
  for (const x of all) assert.equal(examProblem(x.q, x.t), x.p, x.t.title);
});

test('the rules in the report are the ones in the migrations', { skip }, () => {
  const norm = (s) => s.replace(/pg_temp\./g, 'public.').replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION');
  const bodies = [...PREFLIGHT.matchAll(/CREATE FUNCTION pg_temp\.(\w+)\(.*?\n(\$\w*\$);\n/gs)];
  assert.equal(bodies.length, 14);
  const migrations = read('supabase/migrations/012_exam_content_integrity.sql') + read('supabase/migrations/013_final_grading_integrity.sql');
  for (const [text, name] of bodies) {
    if (name === 'exam_question_set') continue; // uses the future numbers; compared by result above
    assert.ok(migrations.includes(norm(text)), name);
  }
});
