// Access to an exam's PDF paper. mock_tests.pdf_url holds either 'exam-pdfs/<path>' (the
// private bucket, migration 011) or, for papers attached earlier, a public storage URL of
// this project. Students never use that value: they ask here, with an exam session of their
// own that is running, and get a link that expires.
import { createHash } from 'node:crypto';
import { rejectIfNotUuid } from './validate.js';
import { sendError, UnavailableError } from './examApi.js';

export const EXAM_PDF_BUCKET = 'exam-pdfs';
export const PDF_LINK_SECONDS = 60;

// { bucket, path } inside this Supabase project, or null. Other hosts are refused: the
// server only signs its own storage objects.
export function parsePdfRef(ref, supabaseUrl) {
  if (typeof ref !== 'string') return null;
  let full = ref.trim();
  if (/^https?:/i.test(full)) {
    let url;
    let own;
    try { url = new URL(full); own = new URL(supabaseUrl); } catch { return null; }
    const prefix = '/storage/v1/object/public/';
    if (url.host !== own.host || !url.pathname.startsWith(prefix)) return null;
    try { full = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return null; }
    if (!/^(question-images|mock-test-pdfs)\//.test(full)) return null;
  } else if (!full.startsWith(`${EXAM_PDF_BUCKET}/`)) {
    return null;
  }
  const slash = full.indexOf('/');
  const path = full.slice(slash + 1);
  if (!path || path.split('/').some((p) => p === '' || p === '.' || p === '..')) return null;
  return { bucket: full.slice(0, slash), path };
}

// Where docs/redesign/tools/move_exam_pdfs.mjs puts the copy of a file that was attached
// before migration 011. It depends only on the old address, so the paper of an exam that
// started before the move still leads to the same file, and never to a newer one.
export function movedPdfPath(testId, oldRef) {
  return `tests/${testId}/${createHash('sha256').update(String(oldRef)).digest('hex').slice(0, 32)}.pdf`;
}

export function registerExamPdf(app, { supabaseAdmin, supabaseUrl, authMiddleware, apiLimiter, requireActiveAccount, loadState, loadSession, loadPaper }) {
  // The session is the entitlement: create_exam_session checks the subscription, the
  // availability window and visibility, and a session cannot be created any other way.
  app.post('/api/exam/pdf', authMiddleware, apiLimiter, requireActiveAccount(supabaseAdmin), async (req, res) => {
    try {
      const { sessionId } = req.body || {};
      if (!sessionId) return res.status(400).json({ error: 'sessionId is required' });
      if (rejectIfNotUuid(res, sessionId, 'sessionId')) return;
      const session = await loadSession(sessionId);
      if (!session || session.user_id !== req.user.id || session.session_type !== 'exam') {
        return res.status(404).json({ error: 'Session not found' });
      }
      if (session.status !== 'in_progress') return res.status(409).json({ error: 'Exam is already finished', code: 'closed' });
      const state = await loadState(session, req.user.id);
      if (state.expired) return res.status(409).json({ error: 'Exam time is over', code: 'expired' });
      if (state.paused) return res.status(409).json({ error: 'Exam is paused', code: 'paused' });

      // The PDF this exam started with, at its old address or where it was moved. The test's
      // current PDF is used only for a legacy session, which has no stored paper.
      const paper = await loadPaper(session);
      let refs;
      if (paper) refs = paper.pdfRef ? [paper.pdfRef, `${EXAM_PDF_BUCKET}/${movedPdfPath(session.test_id, paper.pdfRef)}`] : [];
      else {
        const { data: test, error: testError } = await supabaseAdmin.from('mock_tests').select('pdf_url').eq('id', session.test_id).maybeSingle();
        if (testError) throw new UnavailableError('test', testError);
        refs = test?.pdf_url ? [test.pdf_url] : [];
      }
      if (!refs.length) return res.status(404).json({ error: 'This exam has no PDF', code: 'no_pdf' });
      const parsed = refs.map((r) => parsePdfRef(r, supabaseUrl)).filter(Boolean);
      if (!parsePdfRef(refs[0], supabaseUrl)) {
        console.error('exam/pdf: unsupported pdf_url on test', session.test_id);
        return res.status(422).json({ error: 'The PDF of this exam cannot be opened', code: 'pdf_unavailable' });
      }
      let data; let error;
      for (const ref of parsed) {
        ({ data, error } = await supabaseAdmin.storage.from(ref.bucket).createSignedUrl(ref.path, PDF_LINK_SECONDS));
        if (data?.signedUrl) break;
      }
      if (error || !data?.signedUrl) {
        console.error('exam/pdf: signing failed for test', session.test_id, error?.message);
        return res.status(502).json({ error: 'The PDF of this exam cannot be opened', code: 'pdf_unavailable' });
      }
      res.set('Cache-Control', 'no-store');
      res.json({ url: data.signedUrl, expiresIn: PDF_LINK_SECONDS });
    } catch (err) {
      sendError(res, 'exam/pdf', err);
    }
  });
}
