import React, { useState, useEffect } from 'react';
import { Plus, Pencil, Trash2, ListChecks, Eye, EyeOff, BarChart3 } from 'lucide-react';
import Modal from '../../../components/ui/Modal';
import { PageHead, LoadingState, ErrorState, EmptyState } from '../../../components/ui/States';
import { formatDayTime } from '../../../lib/format';
import { useAdminFeedback } from '../useAdminFeedback';
import { toLocalInput, fromLocalInput, normalizeScoringConfigInput } from '../validate';
import { supabase } from '../../../lib/supabase';
import AdminQuestionsManager from './AdminQuestionsManager';
import AdminTestResults from './AdminTestResults';

const MILLIY_SERTIFIKAT_SUBJECTS = [
  "Matematika",
  "Fizika",
  "Ona tili va adabiyot",
  "Kimyo",
  "Biologiya",
  "Tarix",
  "Ingliz tili"
];

const EMPTY_FORM = { title: '', subject: '', dtm_main1: '', dtm_main2: '', duration_minutes: 180, question_count: 90, is_premium: false, available_from: '', available_until: '', exam_system: 'dtm', paper_number: '', variant_name: '', sc_multi: 'partial', sc_negative: '' };

const SYSTEMS = [
  ['dtm', 'DTM'], ['milliy_sertifikat', 'Milliy sertifikat'], ['alevel', 'Cambridge A-Level'],
  ['sat', 'SAT'], ['ielts', 'IELTS'], ['ap', 'Advanced Placement'],
];
const SYSTEM_LABEL = Object.fromEntries(SYSTEMS);

export default function AdminTests() {
  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [managingTest, setManagingTest] = useState(null);
  const [resultsTest, setResultsTest] = useState(null);
  const [editingTestId, setEditingTestId] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const { confirm, notify, feedbackUi } = useAdminFeedback();

  const [formData, setFormData] = useState({
    title: '',
    subject: '',
    dtm_main1: '',
    dtm_main2: '',
    duration_minutes: 180,
    question_count: 90,
    is_premium: false,
    available_from: '',
    available_until: '',
    exam_system: 'dtm',
    paper_number: '',
    variant_name: '',
    sc_multi: 'partial',
    sc_negative: '',
  });

  const fetchTests = async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase.from('mock_tests').select('*').order('created_at', { ascending: false });
      if (error) throw error;
      setTests(data || []);
      setLoadError('');
    } catch (err) {
      console.error('Error fetching tests', err);
      setLoadError(err?.message || "Testlarni yuklab bo'lmadi");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTests();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const insertData = { ...formData };
      insertData.available_from = fromLocalInput(insertData.available_from);
      insertData.available_until = fromLocalInput(insertData.available_until);
      if (insertData.available_from && insertData.available_until && insertData.available_until <= insertData.available_from) {
        throw new Error("Tugash vaqti boshlanishdan keyin bo'lishi kerak");
      }
      if (insertData.paper_number === '') {
        insertData.paper_number = null;
      } else if (insertData.paper_number !== null) {
        insertData.paper_number = parseInt(insertData.paper_number, 10);
      }
      
      if (insertData.exam_system === 'alevel') {
        insertData.title = `${insertData.variant_name} - Paper ${insertData.paper_number}`;
      } else if (insertData.exam_system === 'dtm') {
        insertData.subject = `${formData.dtm_main1}|${formData.dtm_main2}`;
      }
      delete insertData.variant_name;
      delete insertData.dtm_main1;
      delete insertData.dtm_main2;
      delete insertData.sc_multi;
      delete insertData.sc_negative;
      // scoring_config exists from migration 009 on; leave it out against an older schema.
      if (tests.length === 0 || 'scoring_config' in tests[0]) {
        insertData.scoring_config = normalizeScoringConfigInput({ multiSelect: formData.sc_multi, negativeMarking: formData.sc_negative });
      }

      if (editingTestId) {
        const { error } = await supabase.from('mock_tests').update(insertData).eq('id', editingTestId);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('mock_tests').insert([insertData]);
        if (error) throw error;
      }

      notify(editingTestId ? 'Test saqlandi' : "Test qo'shildi");
      setIsModalOpen(false);
      setEditingTestId(null);
      fetchTests();
      setFormData(EMPTY_FORM);
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Students' results are history: a test that has any is hidden, never deleted.
  const handleDelete = async (t) => {
    try {
      const { count, error: cErr } = await supabase.from('test_sessions').select('*', { count: 'exact', head: true }).eq('test_id', t.id);
      if (cErr) throw cErr;
      if (count > 0) {
        const hide = await confirm(
          `Bu testda ${count} ta o'quvchi natijasi bor. Natijalar saqlanishi uchun test o'chirilmaydi. Uning o'rniga o'quvchilardan yashirilsinmi?`,
          { title: "O'chirib bo'lmaydi", confirmLabel: t.is_hidden ? 'Yopish' : 'Yashirish' },
        );
        if (hide && !t.is_hidden) await toggleVisibility(t);
        return;
      }
      const ok = await confirm(`"${t.title}" va uning savollari o'chiriladi. Bu amalni qaytarib bo'lmaydi.`, { title: "Testni o'chirish", confirmLabel: "O'chirish", danger: true });
      if (!ok) return;
      const { data: qs } = await supabase.from('questions').select('id').eq('test_id', t.id);
      if (qs && qs.length > 0) {
        await supabase.from('bookmarks').delete().in('question_id', qs.map((q) => q.id));
        await supabase.from('questions').delete().eq('test_id', t.id);
      }
      await supabase.from('exam_integrity_events').delete().eq('test_id', t.id);
      const { error } = await supabase.from('mock_tests').delete().eq('id', t.id);
      if (error) throw error;
      notify("Test o'chirildi");
      fetchTests();
    } catch (err) {
      notify("O'chirib bo'lmadi: " + (err.message || 'xato'), 'error');
    }
  };

  const toggleVisibility = async (t) => {
    try {
      const { error } = await supabase.from('mock_tests').update({ is_hidden: !t.is_hidden }).eq('id', t.id);
      if (error) throw error;
      notify(t.is_hidden ? "Test o'quvchilarga ko'rinadi" : 'Test yashirildi');
      fetchTests();
    } catch (err) {
      notify('Xatolik: ' + err.message, 'error');
    }
  };

  if (managingTest) {
    return <AdminQuestionsManager test={managingTest} onBack={() => setManagingTest(null)} />;
  }

  const totalPages = Math.ceil(tests.length / itemsPerPage);
  const paginatedTests = tests.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  const set = (patch) => setFormData((f) => ({ ...f, ...patch }));

  const openEdit = (t) => {
    setEditingTestId(t.id);
    setFormData({
      title: t.title,
      subject: t.subject,
      dtm_main1: t.exam_system === 'dtm' ? (t.subject || '').split('|')[0] || '' : '',
      dtm_main2: t.exam_system === 'dtm' ? (t.subject || '').split('|')[1] || '' : '',
      duration_minutes: t.duration_minutes,
      question_count: t.question_count,
      is_premium: t.is_premium || false,
      available_from: toLocalInput(t.available_from),
      available_until: toLocalInput(t.available_until),
      exam_system: t.exam_system || 'dtm',
      paper_number: t.paper_number || '',
      variant_name: t.exam_system === 'alevel' ? t.title.split(' - Paper')[0] : '',
      sc_multi: t.scoring_config?.multiSelect === 'strict' ? 'strict' : 'partial',
      sc_negative: t.scoring_config?.negativeMarking ? String(t.scoring_config.negativeMarking) : '',
    });
    setIsModalOpen(true);
  };

  const changeSystem = (system) => {
    if (system === 'milliy_sertifikat') set({ exam_system: system, duration_minutes: 150, question_count: 45, subject: MILLIY_SERTIFIKAT_SUBJECTS[0] });
    else if (system === 'dtm') set({ exam_system: system, duration_minutes: 180, question_count: 90, subject: '' });
    else set({ exam_system: system, subject: '' });
  };

  const closeModal = () => { setIsModalOpen(false); setEditingTestId(null); };

  return (
    <div className="page fade-in">
      <PageHead
        title="Testlar"
        lead="Mock testlarni qo‘shish, tahrirlash, yashirish va savollarini boshqarish."
        actions={
          <button type="button" className="btn btn--primary" onClick={() => { setEditingTestId(null); setFormData(EMPTY_FORM); setIsModalOpen(true); }}>
            <Plus size={16} aria-hidden="true" /> Yangi test
          </button>
        }
      />
      {feedbackUi}

      {loading && <LoadingState />}
      {!loading && loadError && <ErrorState title="Yuklab bo'lmadi" body={loadError} onRetry={fetchTests} />}
      {!loading && !loadError && tests.length === 0 && (
        <EmptyState title="Hali test yo‘q" body="Birinchi mock testni qo‘shing, keyin unga savollar kiriting." />
      )}

      {!loading && !loadError && tests.length > 0 && (
        <section className="panel panel--flush">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Test</th>
                  <th scope="col">Fan</th>
                  <th scope="col" className="num">Vaqt</th>
                  <th scope="col" className="num">Savollar</th>
                  <th scope="col">Ochiq</th>
                  <th scope="col">Kirish</th>
                  <th scope="col"><span className="visually-hidden">Amallar</span></th>
                </tr>
              </thead>
              <tbody>
                {paginatedTests.map((t) => (
                  <tr key={t.id} data-hidden={t.is_hidden || undefined}>
                    <td>
                      <div className="t-strong">{t.title}</div>
                      <div className="cluster" style={{ gap: 'var(--space-2xs)', marginTop: 'var(--space-2xs)' }}>
                        <span className="tag">{SYSTEM_LABEL[t.exam_system] || t.exam_system}{t.exam_system === 'alevel' && t.paper_number ? `, paper ${t.paper_number}` : ''}</span>
                        {t.is_hidden && <span className="tag tag--warning">Yashirin</span>}
                      </div>
                    </td>
                    <td className="t-small">{(t.subject || '').split('|').join(', ')}</td>
                    <td className="num fig">{t.duration_minutes} min</td>
                    <td className="num fig">{t.question_count}</td>
                    <td className="t-small" style={{ whiteSpace: 'nowrap' }}>
                      {t.available_from || t.available_until ? (
                        <>
                          <div>{t.available_from ? formatDayTime(t.available_from, 'uz') : 'boshidan'}</div>
                          <div className="t-muted">{t.available_until ? `${formatDayTime(t.available_until, 'uz')} gacha` : 'muddatsiz'}</div>
                        </>
                      ) : <span className="t-muted">Doim</span>}
                    </td>
                    <td>{t.is_premium ? <span className="tag tag--ink">Pro</span> : <span className="tag">Bepul</span>}</td>
                    <td>
                      <div className="admin-actions" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <button type="button" className="btn btn--ghost btn--icon btn--sm" title="Savollar" aria-label={`${t.title}: savollar`} onClick={() => setManagingTest(t)}><ListChecks size={16} /></button>
                        <button type="button" className="btn btn--ghost btn--icon btn--sm" title="Natijalar" aria-label={`${t.title}: natijalar`} onClick={() => setResultsTest(t)}><BarChart3 size={16} /></button>
                        <button type="button" className="btn btn--ghost btn--icon btn--sm" title={t.is_hidden ? 'Ko‘rsatish' : 'Yashirish'} aria-label={`${t.title}: ${t.is_hidden ? 'ko‘rsatish' : 'yashirish'}`} onClick={() => toggleVisibility(t)}>{t.is_hidden ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                        <button type="button" className="btn btn--ghost btn--icon btn--sm" title="Tahrirlash" aria-label={`${t.title}: tahrirlash`} onClick={() => openEdit(t)}><Pencil size={16} /></button>
                        <button type="button" className="btn btn--ghost btn--icon btn--sm" title="O‘chirish" aria-label={`${t.title}: o‘chirish`} onClick={() => handleDelete(t)}><Trash2 size={16} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="cluster admin-pager">
              <button type="button" className="btn btn--sm" disabled={currentPage === 1} onClick={() => setCurrentPage((p) => p - 1)}>Oldingi</button>
              <span className="t-small t-muted fig">{currentPage} / {totalPages}</span>
              <button type="button" className="btn btn--sm" disabled={currentPage === totalPages} onClick={() => setCurrentPage((p) => p + 1)}>Keyingi</button>
            </div>
          )}
        </section>
      )}

      <AdminTestResults test={resultsTest} onClose={() => setResultsTest(null)} />

      <Modal
        open={isModalOpen}
        onClose={closeModal}
        title={editingTestId ? 'Testni tahrirlash' : 'Yangi mock test'}
        width="560px"
        dismissible={!saving}
      >
        <form onSubmit={handleSubmit} className="stack">
          <label className="field">
            <span className="label">Imtihon tizimi</span>
            <select className="select" value={formData.exam_system} onChange={(e) => changeSystem(e.target.value)}>
              {SYSTEMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>

          {formData.exam_system === 'alevel' ? (
            <div className="grid-2" style={{ gap: 'var(--space-md)' }}>
              <label className="field">
                <span className="label">Variant</span>
                <input required type="text" className="input" value={formData.variant_name} onChange={(e) => set({ variant_name: e.target.value })} placeholder="Mock 1, 2024" />
              </label>
              <label className="field">
                <span className="label">Paper raqami</span>
                <input required type="number" min="1" className="input" value={formData.paper_number} onChange={(e) => set({ paper_number: e.target.value })} placeholder="1" />
              </label>
            </div>
          ) : (
            <label className="field">
              <span className="label">Test nomi</span>
              <input required type="text" className="input" value={formData.title} onChange={(e) => set({ title: e.target.value })} />
            </label>
          )}

          {formData.exam_system === 'milliy_sertifikat' && (
            <label className="field">
              <span className="label">Fan</span>
              <select required className="select" value={formData.subject} onChange={(e) => set({ subject: e.target.value })}>
                <option value="">Fanni tanlang</option>
                {MILLIY_SERTIFIKAT_SUBJECTS.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
              </select>
            </label>
          )}
          {formData.exam_system === 'dtm' && (
            <div className="grid-2" style={{ gap: 'var(--space-md)' }}>
              <label className="field">
                <span className="label">1-asosiy fan</span>
                <select required className="select" value={formData.dtm_main1} onChange={(e) => set({ dtm_main1: e.target.value })}>
                  <option value="">Tanlang</option>
                  {MILLIY_SERTIFIKAT_SUBJECTS.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="label">2-asosiy fan</span>
                <select required className="select" value={formData.dtm_main2} onChange={(e) => set({ dtm_main2: e.target.value })}>
                  <option value="">Tanlang</option>
                  {MILLIY_SERTIFIKAT_SUBJECTS.map((sub) => <option key={sub} value={sub}>{sub}</option>)}
                </select>
              </label>
            </div>
          )}
          {!['milliy_sertifikat', 'dtm'].includes(formData.exam_system) && (
            <label className="field">
              <span className="label">Fan</span>
              <input required type="text" className="input" value={formData.subject} onChange={(e) => set({ subject: e.target.value })} placeholder="Mathematics" />
            </label>
          )}

          <div className="grid-2" style={{ gap: 'var(--space-md)' }}>
            <label className="field">
              <span className="label">Vaqt, daqiqa</span>
              <input required type="number" min="1" className="input" value={formData.duration_minutes} onChange={(e) => set({ duration_minutes: parseInt(e.target.value, 10) || '' })} />
            </label>
            <label className="field">
              <span className="label">Savollar soni</span>
              <input required type="number" min="1" className="input" value={formData.question_count} onChange={(e) => set({ question_count: parseInt(e.target.value, 10) || '' })} />
            </label>
            <label className="field">
              <span className="label">Ochiladi (ixtiyoriy)</span>
              <input type="datetime-local" className="input" value={formData.available_from} onChange={(e) => set({ available_from: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">Yopiladi (ixtiyoriy)</span>
              <input type="datetime-local" className="input" value={formData.available_until} onChange={(e) => set({ available_until: e.target.value })} />
            </label>
          </div>

          <label className="check">
            <input type="checkbox" checked={formData.is_premium} onChange={(e) => set({ is_premium: e.target.checked })} />
            <span>Faqat Pro obunachilar uchun</span>
          </label>

          <fieldset className="stack stack-sm" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label">Baholash sozlamalari</legend>
            <div className="grid-2" style={{ gap: 'var(--space-md)' }}>
              <label className="field">
                <span className="label">Bir nechta javobli savollar</span>
                <select className="select" value={formData.sc_multi} onChange={(e) => set({ sc_multi: e.target.value })}>
                  <option value="partial">Qisman ball (to‘g‘ri belgilar − noto‘g‘ri belgilar)</option>
                  <option value="strict">Faqat to‘liq to‘g‘ri javobga ball</option>
                </select>
              </label>
              <label className="field">
                <span className="label">Noto‘g‘ri javob uchun jarima (0–1)</span>
                <input type="number" min="0" max="1" step="0.05" className="input" value={formData.sc_negative} placeholder="0" onChange={(e) => set({ sc_negative: e.target.value })} />
              </label>
            </div>
            <p className="help">Jarima faqat variantli va to‘g‘ri/noto‘g‘ri savollarga qo‘llanadi; javobsiz savolga jarima yo‘q, umumiy ball 0 dan pastga tushmaydi. DTM va Milliy sertifikat uchun 0 qoldiring.</p>
          </fieldset>

          <div className="modal__foot">
            <button type="button" className="btn" onClick={closeModal} disabled={saving}>Bekor qilish</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Saqlanmoqda…' : 'Saqlash'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
