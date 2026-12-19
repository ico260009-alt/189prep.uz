import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Save, Trash2, Pencil, Sparkles, Check, X, Plus, Image as ImageIcon, FileSpreadsheet, FileText } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import MathText from '../../../components/MathText';
import Modal from '../../../components/ui/Modal';
import { PageHead, LoadingState, ErrorState, EmptyState } from '../../../components/ui/States';
import { useAdminFeedback } from '../useAdminFeedback';
import { questionKeyError } from '../validate';

const STATUS_LABEL = { published: 'Nashr qilingan', pending_review: 'Kutilmoqda', draft: 'Qaytarilgan' };
const STATUS_TONE = { published: 'tag--success', pending_review: 'tag--warning', draft: 'tag--error' };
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
const isTemp = (id) => String(id).startsWith('temp-');

function parseMultipart(text) {
  try { return { a: '', b: '', ...JSON.parse(text || '{}') }; } catch { return { a: text || '', b: '' }; }
}

function blankQuestion(orderNum) {
  return {
    id: `temp-${Date.now()}`,
    isNew: true,
    isManualNew: true,
    order_num: orderNum,
    text: '',
    options: ['', '', '', ''],
    correct_option_index: 0,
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
        <span className="t-strong">To‘g‘ri javob: </span><span className="fig">{q.correct_answer_text || '-'}</span>
        {Number(q.answer_tolerance) > 0 && <span className="t-muted"> (± {q.answer_tolerance})</span>}
      </div>
    );
  }
  if (type === 'written' || type === 'essay') {
    return (
      <div className="well t-small">
        <span className="t-strong">To‘g‘ri javob: </span>
        {type === 'essay' ? 'Esse, AI taxminiy baholaydi' : <MathText>{q.correct_answer_text || '-'}</MathText>}
      </div>
    );
  }
  if (type === 'multipart_ab') {
    const ans = parseMultipart(q.correct_answer_text);
    return (
      <div className="admin-q__opts">
        <div className="well t-small"><span className="t-strong">A qismi: </span><MathText>{ans.a || '-'}</MathText></div>
        <div className="well t-small"><span className="t-strong">B qismi: </span><MathText>{ans.b || '-'}</MathText></div>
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
            <div className="t-small">{opt ? <MathText>{opt}</MathText> : <span className="t-muted">Bo‘sh</span>}</div>
          </div>
        );
      })}
    </div>
  );
}

export default function AdminQuestionsManager({ test, onBack }) {
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkTopic, setBulkTopic] = useState('');
  const [bulkDifficulty, setBulkDifficulty] = useState('medium');
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const excelInputRef = useRef(null);
  const { confirm, notify, feedbackUi } = useAdminFeedback();

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const { data, error } = await supabase.from('questions').select('*').eq('test_id', test.id).order('order_num');
    if (error) setLoadError(error.message);
    else setQuestions(data || []);
    setSelectedIds(new Set());
    setLoading(false);
  }, [test.id]);

  useEffect(() => { fetchQuestions(); }, [fetchQuestions]);

  const addParsed = (parsed) => {
    setQuestions((prev) => [...prev, ...parsed.map((q, idx) => ({ ...q, order_num: prev.length + idx + 1 }))]);
    setActiveTab('pending_review');
  };

  // AI import: each PDF page is rendered, the server finds question boxes, then reads each crop.
  const handleAiPdf = async (e) => {
    const file = e.target.files[0];
    if (!file || file.type !== 'application/pdf') {
      notify('Faqat PDF formatdagi fayllarni yuklang.', 'error');
      e.target.value = '';
      return;
    }
    setUploading(true);
    setUploadStatus('PDF yuklanmoqda…');
    try {
      // pdf.js and its worker ship in our own bundle (loaded on demand), so the CSP's script-src 'self' allows them.
      const [pdfjs, { default: workerSrc }] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
      const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
      const found = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        setUploadStatus(`Sahifa ${i} / ${pdf.numPages} tayyorlanmoqda…`);
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 2.0 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        const pageBase64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];

        setUploadStatus(`Sahifa ${i} / ${pdf.numPages}: AI savollarni qidirmoqda…`);
        const detectRes = await fetch(`${apiBase()}/api/detect-boxes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: await authHeader() },
          body: JSON.stringify({ pageBase64 }),
        });
        const detectData = await detectRes.json();
        if (!detectRes.ok) throw new Error(detectData.error || 'Savollarni aniqlab bo‘lmadi');
        const boxes = (detectData.boxes || []).sort((a, b) => a.ymin - b.ymin);

        for (let j = 0; j < boxes.length; j++) {
          const box = boxes[j];
          if (!box.isValid) continue;
          setUploadStatus(`Sahifa ${i}: savol ${j + 1} / ${boxes.length} o‘qilmoqda…`);
          const x0 = Math.floor((box.xmin / 1000) * canvas.width);
          const y0 = Math.floor((box.ymin / 1000) * canvas.height);
          const w = Math.ceil((box.xmax / 1000) * canvas.width) - x0;
          const h = Math.ceil((box.ymax / 1000) * canvas.height) - y0;
          if (!(w > 0 && h > 0)) continue;
          const crop = document.createElement('canvas');
          crop.width = w;
          crop.height = h;
          crop.getContext('2d').drawImage(canvas, x0, y0, w, h, 0, 0, w, h);
          const parseRes = await fetch(`${apiBase()}/api/parse-cropped`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: await authHeader() },
            body: JSON.stringify({ imageBase64: crop.toDataURL('image/jpeg', 0.9).split(',')[1] }),
          });
          const parseData = await parseRes.json();
          if (parseRes.ok && parseData.question) found.push(parseData.question);
          // Stay under the AI provider's free-tier limit of 15 requests a minute.
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
      if (found.length) {
        addParsed(found.map((q, idx) => ({ ...q, id: `temp-${Date.now()}-${idx}`, isNew: true, status: 'pending_review' })));
        notify(`${found.length} ta savol topildi. Ko‘rib chiqing va saqlang.`);
      } else {
        notify('AI hech qanday savol aniqlay olmadi.', 'warning');
      }
    } catch (err) {
      console.error(err);
      notify('Xatolik: ' + (err.message || 'server bilan bog‘lanib bo‘lmadi.'), 'error');
    } finally {
      setUploading(false);
      setUploadStatus('');
      e.target.value = '';
    }
  };

  const handleExcel = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploading(true);
    setUploadStatus('Excel o‘qilmoqda…');
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        // The spreadsheet library is large; load it only when a file is imported.
        const XLSX = await import('xlsx');
        const wb = XLSX.read(evt.target.result, { type: 'binary' });
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 });
        const headerRow = rows.findIndex((r) => r && r.some((c) => typeof c === 'string' && c.toLowerCase().includes('savol matni')));
        if (headerRow === -1) {
          notify('Excel faylida "Savol matni" ustuni topilmadi.', 'error');
          return;
        }
        const headers = rows[headerRow];
        const parsed = [];
        for (let i = headerRow + 1; i < rows.length; i++) {
          const row = rows[i];
          if (!row || row.length === 0) continue;
          let uz = '', ru = '', ans = '';
          const opts = ['', '', '', ''];
          headers.forEach((raw, j) => {
            const h = (raw || '').toString().toLowerCase();
            const val = row[j] || '';
            if (h.includes("o'zbek tilida") || h.includes('savol matni')) uz = val;
            if (h.includes('на русском языке') || h.includes('текст вопроса')) ru = val;
            ['a', 'b', 'c', 'd'].forEach((l, k) => { if (h.includes(`${l} varianti`) || h === l) opts[k] = val; });
            if (h.includes("to'g'ri javob") || h.includes('ответ') || h.includes('answer')) ans = val;
          });
          if (!uz && !ru) continue;
          let text = uz;
          if (ru && ru.toString().trim() !== '' && ru !== uz) text += `\n\n(Rus): ${ru}`;
          const a = ans.toString().trim().toUpperCase();
          let correct = 'ABCD'.indexOf(a);
          if (a.length !== 1 || correct === -1) correct = Math.max(0, opts.findIndex((o) => o.toString().trim().toUpperCase() === a));
          parsed.push({
            ...blankQuestion(0),
            id: `temp-excel-${Date.now()}-${i}`,
            isManualNew: undefined,
            text,
            options: opts.map(String),
            correct_option_index: correct,
          });
        }
        if (parsed.length) {
          addParsed(parsed);
          notify(`${parsed.length} ta savol o‘qildi. Ko‘rib chiqing va saqlang.`);
        } else {
          notify('Faylda savol topilmadi.', 'warning');
        }
      } catch (err) {
        console.error(err);
        notify('Excel faylini o‘qib bo‘lmadi.', 'error');
      } finally {
        setUploading(false);
        setUploadStatus('');
        if (excelInputRef.current) excelInputRef.current.value = '';
      }
    };
    reader.readAsBinaryString(file);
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
      const path = `test-pdfs/${test.id}-${Math.random()}.${file.name.split('.').pop()}`;
      const { error: upErr } = await supabase.storage.from('question-images').upload(path, file);
      if (upErr) throw upErr;
      const { data } = supabase.storage.from('question-images').getPublicUrl(path);
      const { error: updErr } = await supabase.from('mock_tests').update({ pdf_url: data.publicUrl }).eq('id', test.id);
      if (updErr) throw updErr;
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
    if (!fresh.length) return;
    setSaving(true);
    const inserts = fresh.map((q) => ({
      test_id: test.id,
      order_num: q.order_num,
      text: q.text,
      options: q.options,
      correct_option_index: q.correct_option_index,
      explanation_uz: q.explanation_uz,
      explanation_ru: q.explanation_ru,
      points: 1,
      status: q.status || 'pending_review',
      question_type: q.question_type || 'mcq',
      image_url: q.image_url || null,
      correct_answer_text: q.correct_answer_text || null,
      answer_tolerance: q.question_type === 'numeric' && q.answer_tolerance !== '' && q.answer_tolerance != null ? Number(q.answer_tolerance) : null,
      topic: q.topic || null,
      difficulty: q.difficulty || null,
    }));
    const { error } = await supabase.from('questions').insert(inserts);
    setSaving(false);
    if (error) {
      notify('Saqlab bo‘lmadi: ' + error.message, 'error');
      return;
    }
    notify(`${fresh.length} ta savol saqlandi.`);
    fetchQuestions();
  };

  const deleteQuestion = async (q) => {
    if (q.isNew) {
      setQuestions((prev) => prev.filter((x) => x.id !== q.id));
      setSelectedIds((prev) => { const n = new Set(prev); n.delete(q.id); return n; });
      return;
    }
    const ok = await confirm(`Savol ${q.order_num} butunlay o‘chiriladi.`, { title: 'Savolni o‘chirish', confirmLabel: 'O‘chirish', danger: true });
    if (!ok) return;
    const { error } = await supabase.from('questions').delete().eq('id', q.id);
    if (error) { notify('O‘chirib bo‘lmadi: ' + error.message, 'error'); return; }
    notify('Savol o‘chirildi.');
    fetchQuestions();
  };

  const updateStatus = async (q, status) => {
    if (q.isNew) {
      setQuestions((prev) => prev.map((x) => (x.id === q.id ? { ...x, status } : x)));
      return;
    }
    const { error } = await supabase.from('questions').update({ status }).eq('id', q.id);
    if (error) { notify('Holatni o‘zgartirib bo‘lmadi: ' + error.message, 'error'); return; }
    fetchQuestions();
  };

  const handleBulkUpdate = async () => {
    if (!selectedIds.size) return;
    setIsBulkUpdating(true);
    const realIds = [...selectedIds].filter((id) => !isTemp(id));
    if (realIds.length) {
      const { error } = await supabase.from('questions').update({ topic: bulkTopic, difficulty: bulkDifficulty }).in('id', realIds);
      if (error) {
        setIsBulkUpdating(false);
        notify('Yangilab bo‘lmadi: ' + error.message, 'error');
        return;
      }
    }
    setQuestions((prev) => prev.map((q) => (selectedIds.has(q.id) ? { ...q, topic: bulkTopic, difficulty: bulkDifficulty } : q)));
    notify(`${selectedIds.size} ta savol yangilandi.`);
    setSelectedIds(new Set());
    setBulkTopic('');
    setIsBulkUpdating(false);
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setUploadingImage(true);
    try {
      const name = `${Math.random()}.${file.name.split('.').pop()}`;
      const { error } = await supabase.storage.from('question-images').upload(name, file);
      if (error) throw error;
      const { data } = supabase.storage.from('question-images').getPublicUrl(name);
      setEditingQuestion((prev) => ({ ...prev, image_url: data.publicUrl }));
    } catch (err) {
      notify('Rasmni yuklab bo‘lmadi: ' + err.message, 'error');
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    const keyError = questionKeyError(editingQuestion);
    if (keyError) { notify(keyError, 'error'); return; }
    const q = editingQuestion.question_type === 'numeric'
      ? { ...editingQuestion, answer_tolerance: editingQuestion.answer_tolerance === '' || editingQuestion.answer_tolerance == null ? null : Number(editingQuestion.answer_tolerance) }
      : editingQuestion;
    if (q.isManualNew) {
      const { isManualNew: _omit, ...rest } = q;
      setQuestions((prev) => [...prev, rest]);
      setActiveTab('pending_review');
      setEditingQuestion(null);
      return;
    }
    if (q.isNew) {
      setQuestions((prev) => prev.map((x) => (x.id === q.id ? q : x)));
      setEditingQuestion(null);
      return;
    }
    const { id, isNew: _n, created_at: _c, isManualNew: _m, ...updateData } = q;
    const { error } = await supabase.from('questions').update(updateData).eq('id', id);
    if (error) { notify('Saqlab bo‘lmadi: ' + error.message, 'error'); return; }
    setEditingQuestion(null);
    notify('Savol yangilandi.');
    fetchQuestions();
  };

  const edit = (patch) => setEditingQuestion((prev) => ({ ...prev, ...patch }));

  const changeType = (type) => {
    setEditingQuestion((prev) => {
      let options = [...(prev.options || [])];
      let correct = prev.correct_option_index;
      if (type === 'matching') while (options.length < 6) options.push('');
      if (type === 'mcq') {
        while (options.length < 4) options.push('');
        options = options.slice(0, 4);
        if (correct >= 4) correct = 0;
      }
      if (type === 'true_false') {
        options = ['To‘g‘ri', 'Noto‘g‘ri'];
        if (correct !== 0 && correct !== 1) correct = 0;
      }
      let key = prev.correct_answer_text;
      if (type === 'multi_select') {
        while (options.length < 4) options.push('');
        key = JSON.stringify(multiKey(prev.correct_answer_text).filter((i) => i < options.length));
        correct = null;
      } else if (type === 'numeric') {
        key = /^[-+]?[\d.,]+$/.test(String(prev.correct_answer_text || '')) ? prev.correct_answer_text : '';
      } else if (prev.question_type === 'multi_select' || prev.question_type === 'numeric') {
        key = '';
      }
      if (['mcq', 'matching', 'true_false'].includes(type) && !Number.isInteger(correct)) correct = 0;
      return { ...prev, question_type: type, options, correct_option_index: correct, correct_answer_text: key };
    });
  };

  const toggleSelect = (id) => setSelectedIds((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const counts = {
    all: questions.length,
    pending_review: questions.filter((q) => q.status === 'pending_review').length,
    published: questions.filter((q) => q.status === 'published').length,
  };
  const visible = activeTab === 'all' ? questions : questions.filter((q) => q.status === activeTab);
  const unsaved = questions.filter((q) => q.isNew).length;
  const eq = editingQuestion;
  const eqType = eq?.question_type || 'mcq';
  const multipart = eq && eqType === 'multipart_ab' ? parseMultipart(eq.correct_answer_text) : null;

  return (
    <div className="page fade-in">
      <div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" /> Testlarga qaytish
        </button>
      </div>
      <PageHead
        title={test.title}
        lead={`Savollarni boshqarish: ${questions.length} ta savol${unsaved ? `, ${unsaved} tasi hali saqlanmagan` : ''}.`}
        actions={unsaved > 0 && (
          <button type="button" className="btn btn--primary" onClick={saveAllToDB} disabled={saving}>
            <Save size={16} aria-hidden="true" /> {saving ? 'Saqlanmoqda…' : `Yangi savollarni saqlash (${unsaved})`}
          </button>
        )}
      />
      {feedbackUi}

      <section className="panel stack-sm" aria-label="Savol qo‘shish">
        <div className="admin-actions">
          <button type="button" className="btn" onClick={() => setEditingQuestion(blankQuestion(questions.length + 1))}>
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
          </div>
        )}
        <p className="help">Import qilingan savollar avval “Kutilmoqda” holatida qo‘shiladi. Saqlamaguningizcha ular faqat shu oynada turadi.</p>
      </section>

      <div className="cluster cluster-between">
        <div className="groove" role="tablist" aria-label="Savol holati">
          {[['all', 'Barchasi'], ['pending_review', 'Kutilmoqda'], ['published', 'Nashr qilingan']].map(([key, label]) => (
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
          <input id="bulk-topic" className="input" type="text" placeholder="Mavzu" value={bulkTopic} onChange={(e) => setBulkTopic(e.target.value)} style={{ maxWidth: '16rem' }} />
          <label className="visually-hidden" htmlFor="bulk-diff">Qiyinlik</label>
          <select id="bulk-diff" className="select" value={bulkDifficulty} onChange={(e) => setBulkDifficulty(e.target.value)} style={{ maxWidth: '12rem' }}>
            {Object.entries(DIFFICULTY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button type="button" className="btn btn--primary btn--sm" onClick={handleBulkUpdate} disabled={isBulkUpdating}>Qo‘llash</button>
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
                    <span className="t-strong">Savol {q.order_num}</span>
                  </label>
                  {q.isNew && <span className="tag tag--ink">Saqlanmagan</span>}
                  <span className={`tag ${STATUS_TONE[q.status || 'published'] || ''}`}>{STATUS_LABEL[q.status || 'published'] || q.status}</span>
                  {q.question_type && q.question_type !== 'mcq' && <span className="tag">{TYPE_LABEL[q.question_type] || q.question_type}</span>}
                  {q.topic && <span className="tag">{q.topic}</span>}
                  {q.difficulty && <span className="tag">{DIFFICULTY_LABEL[q.difficulty] || q.difficulty}</span>}
                </div>
                <div className="admin-actions">
                  {q.status === 'pending_review' && (
                    <>
                      <button type="button" className="btn btn--sm" onClick={() => updateStatus(q, 'published')}><Check size={14} aria-hidden="true" /> Tasdiqlash</button>
                      <button type="button" className="btn btn--sm" onClick={() => updateStatus(q, 'draft')}><X size={14} aria-hidden="true" /> Qaytarish</button>
                    </>
                  )}
                  <button type="button" className="btn btn--ghost btn--icon btn--sm" title="Tahrirlash" aria-label={`Savol ${q.order_num}: tahrirlash`} onClick={() => setEditingQuestion(q)}><Pencil size={16} /></button>
                  <button type="button" className="btn btn--ghost btn--icon btn--sm btn--danger" title="O‘chirish" aria-label={`Savol ${q.order_num}: o‘chirish`} onClick={() => deleteQuestion(q)}><Trash2 size={16} /></button>
                </div>
              </div>
              {q.image_url && <img src={q.image_url} alt={`Savol ${q.order_num} rasmi`} className="admin-q__img" />}
              <div><MathText>{q.text}</MathText></div>
              <Answer q={q} />
            </li>
          ))}
        </ol>
      )}

      <Modal
        open={!!eq}
        onClose={() => setEditingQuestion(null)}
        title={eq?.isManualNew ? 'Yangi savol' : 'Savolni tahrirlash'}
        width="44rem"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setEditingQuestion(null)}>Bekor qilish</button>
            <button type="submit" form="question-form" className="btn btn--primary">Saqlash</button>
          </>
        }
      >
        {eq && (
          <form id="question-form" className="stack" onSubmit={handleSaveEdit}>
            <p className="notice notice--warning t-small">Platforma ikki tilda ishlaydi. Alohida maydon bo‘lmasa, matnni “O‘zbekcha matn / Русский текст” ko‘rinishida kiriting.</p>

            <div className="field">
              <label className="label" htmlFor="q-text">Savol matni</label>
              <textarea id="q-text" className="textarea" required rows={4} value={eq.text} onChange={(e) => edit({ text: e.target.value })} />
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
                  <input id="q-numeric" className="input fig" type="text" inputMode="decimal" required value={eq.correct_answer_text || ''} onChange={(e) => edit({ correct_answer_text: e.target.value })} />
                  <p className="help">Vergul yoki nuqta: 2,5 = 2.5</p>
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
              </fieldset>
            )}

            {eqType === 'essay' && (
              <p className="notice t-small">O‘quvchiga esse yozish maydoni ochiladi. “Savol matni”ga esse mavzusini yozing. AI bahosi taxminiy va umumiy ballga qo‘shilmaydi.</p>
            )}

            {eqType === 'written' && (
              <div className="field">
                <label className="label" htmlFor="q-written">To‘g‘ri javob</label>
                <input id="q-written" className="input" type="text" required value={eq.correct_answer_text || ''} onChange={(e) => edit({ correct_answer_text: e.target.value })} />
                <p className="help">Bir nechta qabul qilinadigan javobni vergul bilan ajrating: qirq besh, 45</p>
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
                      value={multipart[part] || ''}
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
