// Moves exam papers that were attached before migration 011 out of the public buckets into
// the private 'exam-pdfs' bucket and points mock_tests.pdf_url at the copy.
//
//   node docs/redesign/tools/move_exam_pdfs.mjs                   lists what would be done
//   node docs/redesign/tools/move_exam_pdfs.mjs --apply           copies and repoints
//   node docs/redesign/tools/move_exam_pdfs.mjs --apply --remove-public
//                                                                 also removes the public file
//
// Needs SUPABASE_URL and SUPABASE_SECRET_KEY in the environment. Run it after migration 011
// and the API that serves /api/exam/pdf are live, and keep a copy of the printed list: it
// holds the old addresses. A public file stays readable by anyone who has its address until
// it is removed, and may stay in the CDN's cache for a while after that.
import { createClient } from '@supabase/supabase-js';
import { parsePdfRef, movedPdfPath, EXAM_PDF_BUCKET } from '../../../lib/examPdf.js';

const apply = process.argv.includes('--apply');
const removePublic = apply && process.argv.includes('--remove-public');
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY.');
  process.exit(2);
}
const db = createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

console.log(`Project ${new URL(SUPABASE_URL).host}: ${apply ? 'APPLYING' : 'dry run, nothing is changed'}`);
const tests = must(await db.from('mock_tests').select('id, title, pdf_url').not('pdf_url', 'is', null).order('id'));
const moved = [];
let failed = 0;
for (const t of tests) {
  const ref = parsePdfRef(t.pdf_url, SUPABASE_URL);
  if (!ref) { failed += 1; console.log(`SKIP  ${t.id} ${t.title}: not a file of this project: ${t.pdf_url}`); continue; }
  if (ref.bucket === EXAM_PDF_BUCKET) { console.log(`ok    ${t.id} ${t.title}: already private`); continue; }
  console.log(`move  ${t.id} ${t.title}: ${t.pdf_url}`);
  if (!apply) continue;
  try {
    const file = Buffer.from(await must(await db.storage.from(ref.bucket).download(ref.path)).arrayBuffer());
    if (file.subarray(0, 1024).indexOf('%PDF-') === -1) throw new Error('the file is not a PDF');
    // The API works this address out from the old one, for exams already under way.
    const path = movedPdfPath(t.id, t.pdf_url);
    must(await db.storage.from(EXAM_PDF_BUCKET).upload(path, file, { contentType: 'application/pdf', upsert: true }));
    const copy = Buffer.from(await must(await db.storage.from(EXAM_PDF_BUCKET).download(path)).arrayBuffer());
    if (!copy.equals(file)) throw new Error('the copy differs from the original');
    // Only if nobody attached another paper meanwhile.
    const row = must(await db.from('mock_tests').update({ pdf_url: `${EXAM_PDF_BUCKET}/${path}` }).eq('id', t.id).eq('pdf_url', t.pdf_url).select('id'));
    if (!row.length) throw new Error('the paper was changed meanwhile');
    console.log(`      -> ${EXAM_PDF_BUCKET}/${path}`);
    moved.push({ ref, old: t.pdf_url });
  } catch (err) {
    failed += 1;
    console.log(`FAIL  ${t.id}: ${err.message}`);
  }
}
if (removePublic) {
  const still = new Set(must(await db.from('mock_tests').select('pdf_url')).map((x) => x.pdf_url));
  for (const m of moved.filter((x) => !still.has(x.old))) {
    const { error } = await db.storage.from(m.ref.bucket).remove([m.ref.path]);
    console.log(`${error ? 'FAIL  could not remove' : 'removed'} ${m.ref.bucket}/${m.ref.path}${error ? `: ${error.message}` : ''}`);
    if (error) failed += 1;
  }
}
process.exit(failed ? 1 : 0);
