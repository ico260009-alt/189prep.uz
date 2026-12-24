import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Save, Trash2, Pencil, Sparkles, Check, X, Plus, Image as ImageIcon, FileSpreadsheet, FileText } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import MathText from '../../../components/MathText';
import Modal from '../../../components/ui/Modal';
import { PageHead, LoadingState, ErrorState, EmptyState } from '../../../components/ui/States';
import { useAdminFeedback } from '../useAdminFeedback';
import { examProblemText, questionError } from '../validate';
import { draftStore, mergeQuestions, changedFields, uuidFrom, fileHash, withType } from '../drafts';
import { READ_OPTIONS, sheetRows, parseQuestionRows } from '../import/excel';
import { runAiImport, newJob, ImportStopped } from '../import/aiPdf';
import { examProblem, isArchived, isServed, hasPdf } from '../../../../shared/examQuestions';

const STATUS_LABEL = { published: 'Nashr qilingan', approved: 'Tasdiqlangan', pending_review: 'Kutilmoqda', draft: 'Qaytarilgan', rejected: 'Rad etilgan', archived: 'Arxivlangan' };
const STATUS_TONE = { published: 'tag--success', approved: 'tag--success', pending_review: 'tag--warning', draft: 'tag--error', rejected: 'tag--error' };
const DIFFICULTY_LABEL = { easy: 'Oson', medium: 'O‘rtacha', hard: 'Qiyin' };
const TYPE_LABEL = {
  mcq: 'Variantli (A, B, C, D)',
  written: 'Yozma javob (ochiq savol)',
  multipart_ab: 'Ikki qismli yozma (A, B)',
  matching: 'Moslashtirish (A–F)',
  true_false: 'To‘g‘ri / noto‘g‘ri',
  multi_select: 'Bir nechta to‘g‘ri javob',
  numeric: 'Sonli javob',
  essay: 'Esse (AI taxminiy baholaydi)',
};
const LETTERS = 'ABCDEF';

const apiBase = () => import.meta.env.VITE_API_URL || (window.location.hostname === 'localhost' ? 'http://localhost:3001' : '');
const authHeader = async () => 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '');
const browserStorage = () => { try { return window.localStorage; } catch { return null; } };
const FIELD_LABEL = {
  text: 'savol matni', options: 'variantlar', correct_option_index: 'to‘g‘ri javob', correct_answer_text: 'to‘g‘ri javob', answer_tolerance: 'xatolik chegarasi',
  explanation_uz: 'tushuntirish (o‘zbekcha)', explanation_ru: 'tushuntirish (ruscha)', topic: 'mavzu', difficulty: 'qiyinlik', question_type: 'savol turi', image_url: 'rasm', order_num: 'tartib raqami',
};

// Why a draft cannot be saved yet, or null.
function draftError(q, context) {
  if (q.importErrors?.length) return q.importErrors.join('; ');
  return questionError(q, context);
}

function parseMultipart(text) {
  try { return { a: '', b: '', ...JSON.parse(text || '{}') }; } catch { return { a: text || '', b: '' }; }
}

// The id is the row's future id, so saving the same draft twice cannot create two rows.
let draftCounter = 0;
function blankQuestion(id = crypto.randomUUID()) {
  draftCounter += 1;
  return {
    id,
    isNew: true,
    isManualNew: true,
    draftOrder: Date.now() * 1000 + (draftCounter % 1000),
    text: '',
    options: ['', '', '', ''],
    correct_option_index: null,
    explanation_uz: '',
    explanation_ru: '',
    topic: '',
    difficulty: 'medium',
    question_type: 'mcq',
    image_url: '',
    correct_answer_text: '',
    status: 'pending_review',
  };
}

function multiKey(text) {
  try { const k = JSON.parse(text || '[]'); return Array.isArray(k) ? k : []; } catch { return []; }
}

function Answer({ q }) {
  const type = q.question_type || 'mcq';
  if (type === 'numeric') {
    return (
      <div className="well t-small">
        <span className="t-strong">To‘g‘ri javob: </span><span className="fig">{q.correct_answer_text ?? '-'}</span>
        {Number(q.answer_tolerance) > 0 && <span className="t-muted"> (± {q.answer_tolerance})</span>}
      </div>
    );
  }
  if (type === 'written' || type === 'essay') {
    return (
      <div className="well t-small">
        <span className="t-strong">To‘g‘ri javob: </span>
        {type === 'essay' ? 'Esse, AI taxminiy baholaydi' : <MathText>{String(q.correct_answer_text ?? '-')}</MathText>}
      </div>
    );
  }
  if (type === 'multipart_ab') {
    const ans = parseMultipart(q.correct_answer_text);
    return (
      <div className="admin-q__opts">
        <div className="well t-small"><span className="t-strong">A qismi: </span><MathText>{String(ans.a ?? '') || '-'}</MathText></div>
        <div className="well t-small"><span className="t-strong">B qismi: </span><MathText>{String(ans.b ?? '') || '-'}</MathText></div>
      </div>
    );
  }
  return (
    <div className="admin-q__opts">
      {(q.options || []).map((opt, i) => {
        const right = type === 'multi_select' ? multiKey(q.correct_answer_text).includes(i) : q.correct_option_index === i;
        return (
          <div key={i} className="admin-q__opt" data-correct={right || undefined}>
            <span className={`tag ${right ? 'tag--success' : ''}`}>{LETTERS[i]}</span>
            <div className="t-small">{String(opt ?? '').trim() ? <MathText>{String(opt)}</MathText> : <span className="t-muted">Bo‘sh</span>}</div>
          </div>
        );
      })}
    </div>
  );
}

export default function AdminQuestionsManager({ test: openedTest, onBack }) {
  const [pdfUrl, setPdfUrl] = useState(openedTest.pdf_url);
  const test = useMemo(() => ({ ...openedTest, pdf_url: pdfUrl }), [openedTest, pdfUrl]);
  const context = useMemo(() => ({ pdf: hasPdf(test) }), [test]); // which content rules apply
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkTopic, setBulkTopic] = useState('');
  const [bulkDifficulty, setBulkDifficulty] = useState('');
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [editBase, setEditBase] = useState(null); // the question as it was when editing began
  const [asking, setAsking] = useState(false); // a confirm dialog is open over the editor
  const [savingEdit, setSavingEdit] = useState(false);
  const [report, setReport] = useState(null); // what an import could not read
  const [resumable, setResumable] = useState(null); // a stopped AI import: { file, reason }
  const [draftsAtRisk, setDraftsAtRisk] = useState(false); // the browser refuses to store drafts
  const storeRef = useRef(draftStore(null, '', ''));
  const loadId = useRef(0);
  const importCancelled = useRef(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const excelInputRef = useRef(null);
  const { confirm, notify, dismiss, feedbackUi } = useAdminFeedback();

  // Database rows are replaced; unsaved questions stay in the list.
  const fetchQuestions = useCallback(async () => {
    loadId.current += 1;
    const mine = loadId.current;
    setLoading(true);
    setLoadError('');
    const { data, error } = await supabase.from('questions').select('*').eq('test_id', test.id).order('order_num').order('created_at');
    if (mine !== loadId.current) return; // a newer refresh is on its way
    if (error) setLoadError(error.message);
    else {
      const ids = new Set(data.map((q) => q.id));
      for (const d of storeRef.current.load()) if (ids.has(d.id)) storeRef.current.remove(d.id);
      setQuestions((prev) => mergeQuestions(data, prev));
    }
    setLoading(false);
  }, [test.id]);

  useEffect(() => {
    let live = true;
    let onStorage = null;
    importCancelled.current = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      if (!live) return;
      const store = draftStore(browserStorage(), data.session?.user?.id || 'unknown', test.id);
      storeRef.current = store;
      setQuestions(store.load());
      const edit = store.loadEdit();
      if (edit?.value && edit.base) {
        setEditBase(edit.base);
        setEditingQuestion(edit.value);
        notify('Oxirgi tugallanmagan tahrir tiklandi.', 'warning');
      }
      // Drafts added, changed, saved or deleted in another tab.
      onStorage = (event) => {
        const change = store.fromEvent(event);
        if (!change) return;
        setQuestions((prev) => {
          if (!change.draft) return prev.filter((q) => !(q.isNew && q.id === change.id));
          if (!prev.some((q) => q.id === change.id)) return [...prev, change.draft];
          return prev.map((q) => (q.isNew && q.id === change.id ? change.draft : q));
        });
        if (!change.draft) fetchQuestions();
      };
      window.addEventListener('storage', onStorage);
      fetchQuestions();
    })();
    return () => {
      live = false;
      importCancelled.current = true;
      if (onStorage) window.removeEventListener('storage', onStorage);
    };
  }, [fetchQuestions, notify, test.id]);

  const dirty = !!editingQuestion && JSON.stringify(editingQuestion) !== JSON.stringify(editBase);
  useEffect(() => {
    storeRef.current.saveEdit(dirty ? { base: editBase, value: editingQuestion } : null);
  }, [dirty, editBase, editingQuestion]);

  // Adds or replaces an unsaved question, in the list and in the browser's storage.
  const putDraft = useCallback((q) => {
    if (!storeRef.current.put(q)) setDraftsAtRisk(true);
    setQuestions((prev) => (prev.some((x) => x.id === q.id) ? prev.map((x) => (x.id === q.id && x.isNew ? q : x)) : [...prev, q]));
  }, []);

  const hasDrafts = questions.some((q) => q.isNew);
  useEffect(() => {
    if (!dirty && !uploading && !(draftsAtRisk && hasDrafts)) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, uploading, draftsAtRisk, hasDrafts]);

  const askOverEditor = async (message, opts) => {
    setAsking(true);
    try { return await confirm(message, opts); } finally { setAsking(false); }
  };

  const openEditor = (q) => { setEditBase(q); setEditingQuestion(q); };
  const closeEditor = async () => {
    if (dirty) {
      const ok = await askOverEditor('Bu savoldagi o‘zgarishlar saqlanmagan. Yopsangiz, ular yo‘qoladi.', { title: 'Saqlanmagan o‘zgarishlar', confirmLabel: 'Saqlamasdan yopish', danger: true });
      if (!ok) return;
    }
    setEditingQuestion(null);
    setEditBase(null);
  };

  const leave = async () => {
    const n = questions.filter((q) => q.isNew).length;
    if (uploading || n > 0) {
      const text = [
        uploading && 'Import hali tugamagan. Chiqsangiz, u to‘xtaydi.',
        n > 0 && (draftsAtRisk
          ? `${n} ta savol saqlanmagan va brauzer ularni saqlab qola olmaydi. Chiqsangiz, ular yo‘qoladi.`
          : `${n} ta savol hali bazaga saqlanmagan. Ular shu brauzerda turadi va qaytganingizda yana chiqadi.`),
      ].filter(Boolean).join(' ');
      if (!await confirm(text, { title: 'Testlarga qaytish', confirmLabel: 'Chiqish', danger: draftsAtRisk })) return;
    }
    onBack();
  };

  // AI import: each PDF page is rendered, the server finds question boxes, then reads each
  // crop. A question is added to the list as soon as it is read, and the progress is stored,
  // so an import that stops can be continued (import/aiPdf.js).
  const importAiPdf = async (file) => {
    setUploading(true);
    setReport(null);
    setResumable(null);
    setUploadStatus('PDF yuklanmoqda…');
    importCancelled.current = false;
    let added = 0;
    try {
      const store = storeRef.current;
      const buffer = await file.arrayBuffer();
      const hash = await fileHash(buffer);
      let job = store.loadJob(hash);
      if (job?.completed) {
        const again = await confirm('Bu fayl avval to‘liq o‘qilgan. Qaytadan o‘qilsa, savollar ikkinchi marta qo‘shiladi.', { title: 'Qaytadan o‘qilsinmi?', confirmLabel: 'Qaytadan o‘qish' });
        if (!again) return;
        job = null;
      }
      job ||= newJob(crypto.randomUUID());

      // pdf.js and its worker ship in our own bundle (loaded on demand), so the CSP's script-src 'self' allows them.
      const [pdfjs, { default: workerSrc }] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
      const pdf = await pdfjs.getDocument({ data: buffer }).promise;

      const renderPage = async (n) => {
        const page = await pdf.getPage(n);
        const viewport = page.getViewport({ scale: 2.0 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        return {
          image: canvas.toDataURL('image/jpeg', 0.8).split(',')[1],
          crop: (box) => {
            const x0 = Math.floor((box.xmin / 1000) * canvas.width);
            const y0 = Math.floor((box.ymin / 1000) * canvas.height);
            const crop = document.createElement('canvas');
            crop.width = Math.max(1, Math.ceil((box.xmax / 1000) * canvas.width) - x0);
            crop.height = Math.max(1, Math.ceil((box.ymax / 1000) * canvas.height) - y0);
            crop.getContext('2d').drawImage(canvas, x0, y0, crop.width, crop.height, 0, 0, crop.width, crop.height);
            return crop.toDataURL('image/jpeg', 0.9).split(',')[1];
          },
        };
      };
      const post = async (path, body) => {
        try {
          const res = await fetch(`${apiBase()}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: await authHeader() },
            body: JSON.stringify(body),
          });
          const data = await res.json().catch(() => null);
          return { status: res.status, data, retryAfter: Number(res.headers.get('Retry-After')) || 0 };
        } catch {
          return { status: 0, data: null, retryAfter: 0 };
        }
      };

      const result = await runAiImport(job, {
        pageCount: pdf.numPages,
        renderPage,
        post,
        onQuestion: async (q, key) => {
          const { isManualNew: _m, ...blank } = blankQuestion(await uuidFrom(key));
          putDraft({ ...blank, ...q });
          added += 1;
          setActiveTab('all');
        },
        onStatus: setUploadStatus,
        saveJob: (j) => store.saveJob(hash, j),
        sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
        isCancelled: () => importCancelled.current,
      });
      if (result.skipped.length) {
        setReport({
          title: `O‘qilmadi: ${result.skipped.length} ta. Ularni qo‘lda qo‘shing yoki shu faylni qayta tanlang, faqat o‘qilmaganlari yana sinab ko‘riladi.`,
          items: result.skipped.map((x) => `${x.page}-sahifa${x.box ? `, ${x.box}-savol` : ''}: ${x.reason}`),
        });
      }
      if (added) notify(`${added} ta savol o‘qildi. Ko‘rib chiqing va saqlang.`);
      else notify(result.skipped.length ? 'Yangi savol o‘qilmadi.' : 'AI hech qanday savol aniqlay olmadi.', 'warning');
    } catch (err) {
      const kept = added ? ` O‘qilgan ${added} ta savol ro‘yxatda qoldi.` : '';
      if (err instanceof ImportStopped) {
        setResumable({ file, reason: err.message });
        notify(`${err.message}${kept}`, err.reason === 'cancelled' ? 'warning' : 'error');
      } else {
        console.error(err);
        notify(`Xatolik: ${err.message || 'PDF o‘qilmadi.'}${kept}`, 'error');
      }
    } finally {
      setUploading(false);
      setUploadStatus('');
    }
  };

  const handleAiPdf = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || file.type !== 'application/pdf') {
      notify('Faqat PDF formatdagi fayllarni yuklang.', 'error');
      return;
    }
    importAiPdf(file);
  };

  const handleExcel = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setReport(null);
    setUploadStatus('Excel o‘qilmoqda…');
    try {
      // The spreadsheet library is large; load it only when a file is imported.
      const XLSX = await import('xlsx');
      const wb = XLSX.read(await file.arrayBuffer(), { ...READ_OPTIONS, type: 'array' });
      const { error, questions: parsed, problems } = parseQuestionRows(sheetRows(XLSX, wb));
      if (error) { notify(error, 'error'); return; }
      for (const { row: _r, ...q } of parsed) {
        const { isManualNew: _m, ...blank } = blankQuestion();
        putDraft({ ...blank, ...q });
      }
      if (problems.length) {
        setReport({ title: `Tekshirish kerak: ${problems.length} ta. Javobi noaniq savollar belgilandi, to‘g‘ri javobi tanlanmaguncha saqlanmaydi.`, items: problems.map((p) => `${p.row}-qator: ${p.message}`) });
      }
      const flagged = parsed.filter((q) => q.importErrors).length;
      if (parsed.length) {
        setActiveTab('all');
        notify(`${parsed.length} ta savol o‘qildi${flagged ? `, ${flagged} tasini tekshirish kerak` : ''}. Ko‘rib chiqing va saqlang.`, flagged ? 'warning' : 'success');
      } else {
        notify('Faylda savol topilmadi.', 'warning');
      }
    } catch (err) {
      console.error(err);
      notify('Excel faylini o‘qib bo‘lmadi.', 'error');
    } finally {
      setUploading(false);
      setUploadStatus('');
    }
  };

  const handleMainPdf = async (e) => {
    const file = e.target.files[0];
    if (!file || file.type !== 'application/pdf') {
      notify('Faqat PDF formatdagi fayllarni yuklang.', 'error');
      e.target.value = '';
      return;
    }
    setUploading(true);
    setUploadStatus('Asosiy PDF saqlanmoqda…');
    try {
      // A private bucket: students get a short-lived link from the API (lib/examPdf.js).
      const path = `tests/${test.id}/${crypto.randomUUID()}.pdf`;
      const { error: upErr } = await supabase.storage.from('exam-pdfs').upload(path, file, { contentType: 'application/pdf' });
      if (upErr) throw upErr;
      const { error: updErr } = await supabase.from('mock_tests').update({ pdf_url: `exam-pdfs/${path}` }).eq('id', test.id);
      if (updErr) throw updErr;
      setPdfUrl(`exam-pdfs/${path}`);
      notify('Asosiy PDF saqlandi. U o‘quvchilarga test oynasida ko‘rinadi.');
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    } finally {
      setUploading(false);
      setUploadStatus('');
      e.target.value = '';
    }
  };

  const saveAllToDB = async () => {
    const fresh = questions.filter((q) => q.isNew);
    const ready = fresh.filter((q) => !draftError(q, context));
    const held = fresh.length - ready.length;
    if (!ready.length) {
      if (held) notify(`${held} ta savolni avval to‘g‘rilash kerak: ${draftError(fresh[0], context)}`, 'error');
      return;
    }
    setSaving(true);
    try {
      // No order_num: the database numbers them after the questions it has at that moment.
      const inserts = ready.map((q) => ({
        id: q.id,
        test_id: test.id,
        text: q.text,
        options: q.options,
        correct_option_index: q.correct_option_index,
        explanation_uz: q.explanation_uz,
        explanation_ru: q.explanation_ru,
        points: 1,
        status: q.status || 'pending_review',
        question_type: q.question_type || 'mcq',
        image_url: q.image_url || null,
        correct_answer_text: String(q.correct_answer_text ?? '') || null,
        answer_tolerance: q.question_type === 'numeric' && q.answer_tolerance !== '' && q.answer_tolerance != null ? Number(q.answer_tolerance) : null,
        topic: q.topic || null,
        difficulty: q.difficulty || null,
      }));
      // Rows that a save with a lost reply already created are left as they are.
      const { error } = await supabase.from('questions').upsert(inserts, { onConflict: 'id', ignoreDuplicates: true });
      if (error) throw error;
      const done = new Set(ready.map((q) => q.id));
      for (const id of done) storeRef.current.remove(id);
      setQuestions((prev) => prev.filter((q) => !(q.isNew && done.has(q.id))));
      notify(`${ready.length} ta savol saqlandi.${held ? ` ${held} tasi to‘g‘rilanishini kutmoqda.` : ''}`, held ? 'warning' : 'success');
      fetchQuestions();
    } catch (error) {
      notify('Saqlab bo‘lmadi: ' + error.message + '. Savollar ro‘yxatda turibdi, qayta urinib ko‘ring.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const deleteQuestion = async (q) => {
    if (q.isNew) {
      storeRef.current.remove(q.id);
      setQuestions((prev) => prev.filter((x) => x.id !== q.id));
      setSelectedIds((prev) => { const n = new Set(prev); n.delete(q.id); return n; });
      return;
    }
    const ok = await confirm(`Savol ${q.order_num ?? ''} butunlay o‘chiriladi.`, { title: 'Savolni o‘chirish', confirmLabel: 'O‘chirish', danger: true });
    if (!ok) return;
    const { error } = await supabase.from('questions').delete().eq('id', q.id);
    if (error && ['23503', '23001'].includes(error.code)) {
      // Students were given this question: their results refer to it.
      if (isArchived(q)) { notify('Bu savol o‘quvchilar natijalarida bor, u arxivda qoladi.', 'warning'); return; }
      const archive = await confirm('Bu savol o‘quvchilarga berilgan, shuning uchun o‘chirilmaydi. Arxivlansa, yangi imtihonlarda chiqmaydi, eski natijalar o‘zgarmaydi.',
        { title: 'Savolni arxivlash', confirmLabel: 'Arxivlash' });
      if (archive) await updateStatus(q, 'archived');
      return;
    }
    if (error) { notify('O‘chirib bo‘lmadi: ' + error.message, 'error'); return; }
    notify('Savol o‘chirildi.');
    fetchQuestions();
  };

  // Moves a question to a position, or without one closes the gaps in the numbers.
  const setOrder = async (q, position) => {
    const { error } = await supabase.rpc('admin_set_question_order', { p_test_id: test.id, p_question_id: q?.id ?? null, p_position: position ?? null });
    if (error) notify('Tartibni o‘zgartirib bo‘lmadi: ' + error.message, 'error');
    await fetchQuestions();
    return !error;
  };

  const replaceRow = (row) => setQuestions((prev) => prev.map((x) => (x.id === row.id ? row : x)));

  const updateStatus = async (q, status) => {
    if (isServed({ status })) {
      const problem = q.isNew ? draftError(q, context) : questionError(q, context);
      if (problem) { notify(`Savolni tasdiqlab bo‘lmaydi: ${problem}`, 'error'); return; }
    }
    if (q.isNew) { putDraft({ ...q, status }); return; }
    // Only the version shown here is approved: if someone changed the question meanwhile,
    // nothing is written.
    const { data, error } = await supabase.from('questions').update({ status, updated_at: new Date().toISOString() })
      .eq('id', q.id).eq('updated_at', q.updated_at).select();
    if (error) { notify('Holatni o‘zgartirib bo‘lmadi: ' + error.message, 'error'); return; }
    if (!data.length) {
      notify(`Savol ${q.order_num} boshqa joyda o‘zgartirilgan. Yangi holati yuklandi, qayta ko‘rib chiqing.`, 'warning');
      fetchQuestions();
      return;
    }
    replaceRow(data[0]);
    if (isArchived(data[0])) notify('Savol arxivlandi. Tartibda bo‘sh raqam qoldi.');
  };

  // Only the fields that were filled in are changed.
  const handleBulkUpdate = async () => {
    const patch = {};
    if (bulkTopic.trim()) patch.topic = bulkTopic.trim();
    if (bulkDifficulty) patch.difficulty = bulkDifficulty;
    const chosen = questions.filter((q) => selectedIds.has(q.id));
    if (!chosen.length || !Object.keys(patch).length) return;
    setIsBulkUpdating(true);
    try {
      const saved = chosen.filter((q) => !q.isNew).map((q) => q.id);
      if (saved.length) {
        const { data, error } = await supabase.from('questions').update({ ...patch, updated_at: new Date().toISOString() }).in('id', saved).select();
        if (error) throw error;
        const rows = new Map(data.map((row) => [row.id, row]));
        setQuestions((prev) => prev.map((q) => rows.get(q.id) || q));
      }
      chosen.filter((q) => q.isNew).forEach((q) => putDraft({ ...q, ...patch }));
      notify(`${chosen.length} ta savol yangilandi.`);
      setSelectedIds(new Set());
      setBulkTopic('');
      setBulkDifficulty('');
    } catch (error) {
      notify('Yangilab bo‘lmadi: ' + error.message, 'error');
    } finally {
      setIsBulkUpdating(false);
    }
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const forId = editingQuestion.id;
    setUploadingImage(true);
    try {
      const name = `${Math.random()}.${file.name.split('.').pop()}`;
      const { error } = await supabase.storage.from('question-images').upload(name, file);
      if (error) throw error;
      const { data } = supabase.storage.from('question-images').getPublicUrl(name);
      setEditingQuestion((prev) => (prev?.id === forId ? { ...prev, image_url: data.publicUrl } : prev));
    } catch (err) {
      notify('Rasmni yuklab bo‘lmadi: ' + err.message, 'error');
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    const keyError = questionError(editingQuestion, context);
    if (keyError) { notify(keyError, 'error'); return; }
    const q = { ...editingQuestion };
    if (q.question_type === 'numeric') q.answer_tolerance = q.answer_tolerance === '' || q.answer_tolerance == null ? null : Number(q.answer_tolerance);
    const close = () => { setEditingQuestion(null); setEditBase(null); };
    if (q.isNew) {
      // Checked by hand now: the import's remarks no longer apply.
      const { isManualNew, importErrors: _e, importNote: _i, ...draft } = q;
      putDraft(draft);
      if (isManualNew) setActiveTab('all');
      close();
      return;
    }
    if (savingEdit) return;
    setSavingEdit(true);
    try {
      let base = editBase;
      for (;;) {
        const changes = changedFields(base, q);
        const moved = Number.isInteger(q.position) && q.position >= 1 && q.position !== editBase.order_num;
        if (!Object.keys(changes).length) {
          if (moved && !(await setOrder(q, q.position))) return;
          close();
          return;
        }
        const { data, error } = await supabase.from('questions').update({ ...changes, updated_at: new Date().toISOString() })
          .eq('id', q.id).eq('updated_at', base.updated_at).select();
        if (error) throw error;
        if (data.length) {
          replaceRow(data[0]);
          if (moved) await setOrder(q, q.position);
          close();
          notify('Savol yangilandi.');
          return;
        }
        // Nothing was written: the question changed after this editor was opened.
        const { data: now, error: nowError } = await supabase.from('questions').select('*').eq('id', q.id).maybeSingle();
        if (nowError) throw nowError;
        if (!now) throw new Error('bu savol o‘chirilgan. Matningiz oynada turibdi, kerak bo‘lsa nusxa oling');
        const mine = changedFields(editBase, q);
        const theirs = changedFields(editBase, now);
        const both = [...new Set(Object.keys(mine).filter((f) => f in theirs).map((f) => FIELD_LABEL[f] || f))];
        const other = [...new Set(Object.keys(theirs).map((f) => FIELD_LABEL[f] || (f === 'status' ? 'holat' : f)))].join(', ') || 'savol';
        // Only its number changed, because another question was moved: nothing to decide.
        const ok = Object.keys(theirs).every((f) => f === 'order_num') || await askOverEditor(
          both.length
            ? `Siz tahrirlayotganda bu savol o‘zgartirildi (${other}). Saqlasangiz, sizning variantingiz ustidan yoziladi: ${both.join(', ')}.`
            : `Siz tahrirlayotganda bu savol o‘zgartirildi (${other}). Sizning o‘zgarishlaringiz boshqa maydonlarda, ikkalasi ham saqlanadi.`,
          { title: 'Savol o‘zgargan', confirmLabel: 'Saqlash', danger: both.length > 0 },
        );
        if (!ok) return;
        // Write only what was changed here, on top of the current row.
        base = now;
        for (const f of Object.keys(now)) if (!(f in mine)) q[f] = now[f];
      }
    } catch (error) {
      notify('Saqlab bo‘lmadi: ' + error.message, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const edit = (patch) => setEditingQuestion((prev) => ({ ...prev, ...patch }));

  const changeType = (type) => setEditingQuestion((prev) => withType(prev, type));

  const toggleSelect = (id) => setSelectedIds((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const counts = {
    all: questions.filter((q) => !isArchived(q)).length,
    pending_review: questions.filter((q) => q.status === 'pending_review').length,
    published: questions.filter((q) => q.status === 'published').length,
    archived: questions.filter(isArchived).length,
  };
  const visible = activeTab === 'all' ? questions.filter((q) => !isArchived(q)) : questions.filter((q) => q.status === activeTab);
  const unsaved = questions.filter((q) => q.isNew).length;
  const inDatabase = questions.filter((q) => !q.isNew);
  const lastNumber = inDatabase.reduce((m, q) => Math.max(m, q.order_num || 0), 0);
  const draftNumber = new Map(questions.filter((q) => q.isNew).map((q, i) => [q.id, lastNumber + i + 1]));
  const numberOf = (q) => draftNumber.get(q.id) ?? q.order_num;
  const closedReason = loading || loadError ? null : examProblemText(inDatabase, test);
  // Why an unsaved question cannot be saved, or an approved one is not counted.
  const problemOf = (q) => (q.isNew ? draftError(q, context) : isServed(q) ? questionError(q, context) : null);
  const eq = editingQuestion;
  const eqType = eq?.question_type || 'mcq';
  const multipart = eq && eqType === 'multipart_ab' ? parseMultipart(eq.correct_answer_text) : null;

  return (
    <div className="page fade-in">
      <div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={leave}>
          <ArrowLeft size={16} aria-hidden="true" /> Testlarga qaytish
        </button>
      </div>
      <PageHead
        title={test.title}
        lead={`Savollarni boshqarish: ${counts.all} ta savol${unsaved ? `, ${unsaved} tasi hali saqlanmagan` : ''}.`}
        actions={unsaved > 0 && (
          <button type="button" className="btn btn--primary" onClick={saveAllToDB} disabled={saving}>
            <Save size={16} aria-hidden="true" /> {saving ? 'Saqlanmoqda…' : `Yangi savollarni saqlash (${unsaved})`}
          </button>
        )}
      />
      {feedbackUi}
      {closedReason && (
        <div className="notice notice--warning stack-sm" role="status">
          <p style={{ margin: 0 }}>O‘quvchilar bu testni boshlay olmaydi: {closedReason}.</p>
          {examProblem(inDatabase, test) === 'order' && (
            <div><button type="button" className="btn btn--sm" onClick={() => setOrder(null)}>Savollarni 1 dan boshlab raqamlash</button></div>
          )}
        </div>
      )}
      {draftsAtRisk && unsaved > 0 && (
        <p className="notice notice--error" role="alert">Brauzer yangi savollarni saqlab tura olmayapti. Oynani yopishdan oldin ularni bazaga saqlang.</p>
      )}

      <section className="panel stack-sm" aria-label="Savol qo‘shish">
        <div className="admin-actions">
          <button type="button" className="btn" onClick={() => openEditor(blankQuestion())}>
            <Plus size={16} aria-hidden="true" /> Qo‘lda savol qo‘shish
          </button>
          <input type="file" accept=".xlsx, .xls" hidden ref={excelInputRef} onChange={handleExcel} disabled={uploading} />
          <button type="button" className="btn" onClick={() => excelInputRef.current?.click()} disabled={uploading}>
            <FileSpreadsheet size={16} aria-hidden="true" /> Excel orqali yuklash
          </button>
          <label className="btn" aria-disabled={uploading || undefined}>
            <input type="file" accept="application/pdf" className="visually-hidden" onChange={handleAiPdf} disabled={uploading} />
            <Sparkles size={16} aria-hidden="true" /> AI orqali PDF o‘qish
          </label>
          <label className="btn" aria-disabled={uploading || undefined}>
            <input type="file" accept="application/pdf" className="visually-hidden" onChange={handleMainPdf} disabled={uploading} />
            <FileText size={16} aria-hidden="true" /> Asosiy PDF biriktirish
          </label>
        </div>
        {uploading && (
          <div className="cluster t-small" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" /> {uploadStatus}
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => { importCancelled.current = true; }}>To‘xtatish</button>
          </div>
        )}
        {!uploading && resumable && (
          <div className="cluster t-small" role="status">
            <span>{resumable.reason} O‘qilgan savollar saqlanib qoldi.</span>
            <button type="button" className="btn btn--sm" onClick={() => importAiPdf(resumable.file)}>Davom ettirish</button>
          </div>
        )}
        {report && (
          <div className="notice notice--warning stack-sm" role="status">
            <div className="cluster cluster-between">
              <span className="t-strong">{report.title}</span>
              <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Ro‘yxatni yopish" onClick={() => setReport(null)}><X size={16} /></button>
            </div>
            <ul className="t-small" style={{ margin: 0, maxHeight: '12rem', overflowY: 'auto' }}>
              {report.items.map((item, i) => <li key={i}>{item}</li>)}
            </ul>
          </div>
        )}
        <p className="help">Import qilingan savollar avval “Kutilmoqda” holatida qo‘shiladi. Bazaga saqlamaguningizcha ular shu brauzerda turadi.</p>
      </section>

      <div className="cluster cluster-between">
        <div className="groove" role="tablist" aria-label="Savol holati">
          {[['all', 'Barchasi'], ['pending_review', 'Kutilmoqda'], ['published', 'Nashr qilingan'], ...(counts.archived ? [['archived', 'Arxiv']] : [])].map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={activeTab === key} onClick={() => setActiveTab(key)}>
              {label} ({counts[key]})
            </button>
          ))}
        </div>
      </div>

      {selectedIds.size > 0 && (
        <section className="panel admin-filters" aria-label="Tanlangan savollar">
          <span className="t-strong">{selectedIds.size} ta savol tanlandi</span>
          <label className="visually-hidden" htmlFor="bulk-topic">Mavzu</label>
          <input id="bulk-topic" className="input" type="text" placeholder="Mavzu (bo‘sh: o‘zgarmaydi)" value={bulkTopic} onChange={(e) => setBulkTopic(e.target.value)} style={{ maxWidth: '16rem' }} />
          <label className="visually-hidden" htmlFor="bulk-diff">Qiyinlik</label>
          <select id="bulk-diff" className="select" value={bulkDifficulty} onChange={(e) => setBulkDifficulty(e.target.value)} style={{ maxWidth: '12rem' }}>
            <option value="">Qiyinlik: o‘zgarmaydi</option>
            {Object.entries(DIFFICULTY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="button" className="btn btn--primary btn--sm" onClick={handleBulkUpdate} disabled={isBulkUpdating || (!bulkTopic.trim() && !bulkDifficulty)}>Qo‘llash</button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setSelectedIds(new Set())}>Tanlovni bekor qilish</button>
        </section>
      )}

      {loading && <LoadingState />}
      {!loading && loadError && <ErrorState title="Savollarni yuklab bo‘lmadi" body={loadError} onRetry={fetchQuestions} />}
      {!loading && !loadError && visible.length === 0 && (
        <EmptyState title="Savol yo‘q" body={activeTab === 'all' ? 'Qo‘lda qo‘shing yoki Excel, PDF orqali import qiling.' : 'Bu holatda savol yo‘q.'} />
      )}

      {!loading && !loadError && visible.length > 0 && (
        <ol className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {visible.map((q) => (
            <li key={q.id} className="panel admin-q" data-unsaved={q.isNew || undefined}>
              <div className="cluster cluster-between">
                <div className="cluster" style={{ gap: 'var(--space-xs)' }}>
                  <label className="check">
                    <input type="checkbox" checked={selectedIds.has(q.id)} onChange={() => toggleSelect(q.id)} />
                    <span className="t-strong">Savol {numberOf(q) ?? '(raqamsiz)'}</span>
                  </label>
                  {q.isNew && <span className="tag tag--ink">Saqlanmagan</span>}
                  {problemOf(q) && <span className="tag tag--error">Tekshirish kerak</span>}
                  <span className={`tag ${STATUS_TONE[q.status || 'published'] || ''}`}>{STATUS_LABEL[q.status || 'published'] || q.status}</span>
                  {q.question_type && q.question_type !== 'mcq' && <span className="tag">{TYPE_LABEL[q.question_type] || q.question_type}</span>}
                  {q.topic && <span className="tag">{q.topic}</span>}
                  {q.difficulty && <span className="tag">{DIFFICULTY_LABEL[q.difficulty] || q.difficulty}</span>}
                </div>
                <div className="admin-actions">
                  {q.status === 'pending_review' && (
                    <>
                      <button type="button" className="btn btn--sm" disabled={saving && q.isNew} onClick={() => updateStatus(q, 'published')}><Check size={14} aria-hidden="true" /> Tasdiqlash</button>
                      <button type="button" className="btn btn--sm" disabled={saving && q.isNew} onClick={() => updateStatus(q, 'draft')}><X size={14} aria-hidden="true" /> Qaytarish</button>
                    </>
                  )}
                  {isArchived(q) && <button type="button" className="btn btn--sm" onClick={() => updateStatus(q, 'pending_review')}>Arxivdan qaytarish</button>}
                  <button type="button" className="btn btn--ghost btn--icon btn--sm" title="Tahrirlash" disabled={saving && q.isNew} aria-label={`Savol ${numberOf(q)}: tahrirlash`} onClick={() => openEditor(q)}><Pencil size={16} /></button>
                  <button type="button" className="btn btn--ghost btn--icon btn--sm btn--danger" title="O‘chirish" disabled={saving && q.isNew} aria-label={`Savol ${numberOf(q)}: o‘chirish`} onClick={() => deleteQuestion(q)}><Trash2 size={16} /></button>
                </div>
              </div>
              {q.image_url && <img src={q.image_url} alt={`Savol ${numberOf(q)} rasmi`} className="admin-q__img" />}
              <div><MathText>{q.text}</MathText></div>
              <Answer q={q} />
              {problemOf(q) && <p className="t-small notice notice--error">{problemOf(q)}{!q.isNew && ' To‘g‘rilanmaguncha bu savol imtihonda hisobga olinmaydi.'}</p>}
              {q.importNote && <p className="t-small t-muted">{q.importNote}</p>}
            </li>
          ))}
        </ol>
      )}

      <Modal
        open={!!eq}
        dismissible={!asking}
        onClose={closeEditor}
        title={eq?.isManualNew ? 'Yangi savol' : 'Savolni tahrirlash'}
        width="44rem"
        footer={
          <>
            <button type="button" className="btn" onClick={closeEditor}>Bekor qilish</button>
            <button type="submit" form="question-form" className="btn btn--primary" disabled={savingEdit}>Saqlash</button>
          </>
        }
      >
        {eq && (
          <form id="question-form" className="stack" onSubmit={handleSaveEdit} onInput={dismiss}>
            <p className="notice notice--warning t-small">Platforma ikki tilda ishlaydi. Alohida maydon bo‘lmasa, matnni “O‘zbekcha matn / Русский текст” ko‘rinishida kiriting.</p>

            <div className="field">
              <label className="label" htmlFor="q-text">Savol matni</label>
              <textarea id="q-text" className="textarea" required={!eq.image_url && !context.pdf} rows={4} value={eq.text || ''} onChange={(e) => edit({ text: e.target.value })} />
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="q-type">Savol turi</label>
                <select id="q-type" className="select" value={eqType} onChange={(e) => changeType(e.target.value)}>
                  {Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="field">
                <span className="label">Rasm (ixtiyoriy)</span>
                <div className="cluster">
                  <label className="btn btn--sm" aria-disabled={uploadingImage || undefined}>
                    <input type="file" accept="image/*" className="visually-hidden" onChange={handleImageUpload} disabled={uploadingImage} />
                    <ImageIcon size={16} aria-hidden="true" /> {uploadingImage ? 'Yuklanmoqda…' : 'Rasm tanlash'}
                  </label>
                  {eq.image_url && (
                    <>
                      <span className="tag tag--success">Rasm biriktirilgan</span>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => edit({ image_url: '' })}>Olib tashlash</button>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label className="label" htmlFor="q-topic">Mavzu</label>
                <input id="q-topic" className="input" type="text" value={eq.topic || ''} onChange={(e) => edit({ topic: e.target.value })} />
              </div>
              <div className="field">
                <label className="label" htmlFor="q-diff">Qiyinlik darajasi</label>
                <select id="q-diff" className="select" value={eq.difficulty || 'medium'} onChange={(e) => edit({ difficulty: e.target.value })}>
                  {Object.entries(DIFFICULTY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
            </div>

            {!eq.isNew && !isArchived(eq) && (
              <div className="field">
                <label className="label" htmlFor="q-position">Tartib raqami</label>
                <input id="q-position" className="input fig" type="number" min="1" max={counts.all - unsaved} step="1" value={eq.position ?? eq.order_num ?? ''} onChange={(e) => edit({ position: parseInt(e.target.value, 10) || '' })} style={{ maxWidth: '8rem' }} />
                <p className="help">Raqam o‘zgarsa, qolgan savollar suriladi. DTMda ball raqamga bog‘liq.</p>
              </div>
            )}

            {eqType === 'multi_select' && (
              <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="label">Variantlar, barcha to‘g‘rilarini belgilang</legend>
                <div className="stack-sm">
                  {(eq.options || []).map((opt, idx) => {
                    const key = multiKey(eq.correct_answer_text);
                    return (
                      <div key={idx} className="admin-q__opt" style={{ gridTemplateColumns: '2.5rem minmax(0, 1fr)' }}>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={key.includes(idx)}
                            onChange={(e) => {
                              const next = e.target.checked ? [...new Set([...key, idx])] : key.filter((i) => i !== idx);
                              edit({ correct_answer_text: JSON.stringify(next.sort((a, b) => a - b)) });
                            }}
                          />
                          <span className="visually-hidden">To‘g‘ri javob </span>{LETTERS[idx]}
                        </label>
                        <input
                          className="input"
                          type="text"
                          aria-label={`${LETTERS[idx]} varianti`}
                          value={opt}
                          onChange={(e) => { const options = [...eq.options]; options[idx] = e.target.value; edit({ options }); }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="cluster">
                  {(eq.options || []).length < 6 && <button type="button" className="btn btn--sm" onClick={() => edit({ options: [...eq.options, ''] })}>Variant qo‘shish</button>}
                  {(eq.options || []).length > 2 && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        const options = eq.options.slice(0, -1);
                        edit({ options, correct_answer_text: JSON.stringify(multiKey(eq.correct_answer_text).filter((i) => i < options.length)) });
                      }}
                    >
                      Oxirgi variantni olib tashlash
                    </button>
                  )}
                </div>
                <p className="help">Ball sozlamasi testda: qisman ball (standart) yoki faqat to‘liq to‘g‘ri javobga ball.</p>
              </fieldset>
            )}

            {eqType === 'numeric' && (
              <div className="grid-2">
                <div className="field">
                  <label className="label" htmlFor="q-numeric">To‘g‘ri javob (son)</label>
                  <input id="q-numeric" className="input fig" type="text" inputMode="decimal" required value={eq.correct_answer_text ?? ''} onChange={(e) => edit({ correct_answer_text: e.target.value })} />
                  <p className="help">Vergul yoki nuqta: 2,5 = 2.5. Minglik sonni vergulsiz yozing: 1250</p>
                </div>
                <div className="field">
                  <label className="label" htmlFor="q-tolerance">Ruxsat etilgan xatolik (±)</label>
                  <input id="q-tolerance" className="input fig" type="number" min="0" step="any" value={eq.answer_tolerance ?? ''} onChange={(e) => edit({ answer_tolerance: e.target.value })} />
                  <p className="help">Bo‘sh yoki 0: aniq javob talab qilinadi.</p>
                </div>
              </div>
            )}

            {(eqType === 'mcq' || eqType === 'matching' || eqType === 'true_false') && (
              <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="label">Variantlar, to‘g‘risini belgilang</legend>
                <div className="stack-sm">
                  {(eq.options || []).map((opt, idx) => (
                    <div key={idx} className="admin-q__opt" style={{ gridTemplateColumns: '2.5rem minmax(0, 1fr)' }}>
                      <label className="check">
                        <input type="radio" name="correct_option" checked={eq.correct_option_index === idx} onChange={() => edit({ correct_option_index: idx })} />
                        <span className="visually-hidden">To‘g‘ri javob </span>{LETTERS[idx]}
                      </label>
                      <input
                        className="input"
                        type="text"
                        aria-label={`${LETTERS[idx]} varianti`}
                        value={opt}
                        placeholder={eqType === 'matching' ? 'Ixtiyoriy matn' : ''}
                        readOnly={eqType === 'true_false'}
                        onChange={(e) => {
                          const options = [...eq.options];
                          options[idx] = e.target.value;
                          edit({ options });
                        }}
                      />
                    </div>
                  ))}
                </div>
                {eqType !== 'true_false' && (
                  <div className="cluster">
                    {(eq.options || []).length < 6 && <button type="button" className="btn btn--sm" onClick={() => edit({ options: [...(eq.options || []), ''] })}>Variant qo‘shish</button>}
                    {(eq.options || []).length > 2 && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => {
                          const options = eq.options.slice(0, -1);
                          edit({ options, correct_option_index: eq.correct_option_index < options.length ? eq.correct_option_index : null });
                        }}
                      >
                        Oxirgi variantni olib tashlash
                      </button>
                    )}
                  </div>
                )}
              </fieldset>
            )}

            {eqType === 'essay' && (
              <p className="notice t-small">O‘quvchiga esse yozish maydoni ochiladi. “Savol matni”ga esse mavzusini yozing. AI bahosi taxminiy va umumiy ballga qo‘shilmaydi.</p>
            )}

            {eqType === 'written' && (
              <div className="field">
                <label className="label" htmlFor="q-written">To‘g‘ri javob</label>
                <input id="q-written" className="input" type="text" required value={eq.correct_answer_text ?? ''} onChange={(e) => edit({ correct_answer_text: e.target.value })} />
                <p className="help">Bir nechta qabul qilinadigan javobni vergul va bo‘shliq bilan ajrating: qirq besh, 45. “3,5” bitta son (3.5) hisoblanadi.</p>
              </div>
            )}

            {multipart && (
              <div className="grid-2">
                {['a', 'b'].map((part) => (
                  <div className="field" key={part}>
                    <label className="label" htmlFor={`q-part-${part}`}>{part.toUpperCase()} qismi to‘g‘ri javobi</label>
                    <input
                      id={`q-part-${part}`}
                      className="input"
                      type="text"
                      required
                      value={String(multipart[part] ?? '')}
                      onChange={(e) => edit({ correct_answer_text: JSON.stringify({ ...multipart, [part]: e.target.value }) })}
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="field">
              <label className="label" htmlFor="q-exp-uz">Tushuntirish (o‘zbekcha)</label>
              <textarea id="q-exp-uz" className="textarea" rows={2} value={eq.explanation_uz || ''} onChange={(e) => edit({ explanation_uz: e.target.value })} />
            </div>
            <div className="field">
              <label className="label" htmlFor="q-exp-ru">Tushuntirish (ruscha)</label>
              <textarea id="q-exp-ru" className="textarea" rows={2} value={eq.explanation_ru || ''} onChange={(e) => edit({ explanation_ru: e.target.value })} />
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
