import React, { useState, useEffect } from 'react';
import { Play, Edit3, Save, Trash2 } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';
import { questionTexts, MAX_PRACTICE } from '../../../lib/studentQuestions';
import MathText from '../../../components/MathText';

export default function BookmarksView({ lang, onStartMistakeRetry }) {
  const [bookmarks, setBookmarks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingNote, setEditingNote] = useState(null);
  const [noteValue, setNoteValue] = useState('');

  useEffect(() => {
    loadBookmarks();
  }, []);

  const ru = lang === 'ru';
  const all = bookmarks.slice(0, MAX_PRACTICE).map((b) => b.question_id);
  const [failed, setFailed] = useState(false);
  const [rowError, setRowError] = useState(null);

  async function loadBookmarks() {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error } = await supabase
        .from('bookmarks')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      const texts = await questionTexts(supabase, (data || []).map((b) => b.question_id));
      setBookmarks((data || []).map((b) => ({ ...b, question: texts.get(b.question_id) })));
      setFailed(false);
    } catch (err) {
      console.error('Error loading bookmarks:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  const removeBookmark = async (questionId) => {
    setRowError(null);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.from('bookmarks').delete().match({ user_id: user.id, question_id: questionId });
    if (error) {
      setRowError({ id: questionId, text: ru ? 'Не удалось удалить. Попробуйте ещё раз.' : 'O‘chirib bo‘lmadi. Qayta urinib ko‘ring.' });
      return;
    }
    setBookmarks(prev => prev.filter(b => b.question_id !== questionId));
  };

  const saveNote = async (questionId) => {
    setRowError(null);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase
      .from('bookmarks')
      .update({ note_text: noteValue })
      .match({ user_id: user.id, question_id: questionId });
    if (!error) {
      setBookmarks(prev => prev.map(b => (b.question_id === questionId ? { ...b, note_text: noteValue } : b)));
      setEditingNote(null);
    } else {
      setRowError({ id: questionId, text: ru ? 'Ошибка при сохранении заметки.' : 'Eslatmani saqlab bo‘lmadi.' });
    }
  };

  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Закладки' : 'Saqlangan savollar'}</h1>
          <p>{ru ? 'Вопросы, отмеченные в тесте или практике, с вашими заметками.' : 'Test yoki mashqda belgilagan savollaringiz va eslatmalaringiz.'}</p>
        </div>
        {bookmarks.length > 0 && (
          <button type="button" className="btn btn--primary" onClick={() => onStartMistakeRetry(all)}>
            <Play size={16} aria-hidden="true" /> {ru ? `Решить все (${all.length})` : `Hammasini ishlash (${all.length})`}
          </button>
        )}
      </header>

      {loading ? <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} />
        : failed ? <ErrorState title={ru ? 'Не удалось загрузить закладки' : 'Saqlanganlarni yuklab bo‘lmadi'} body={ru ? 'Проверьте интернет и попробуйте ещё раз.' : 'Internetni tekshirib, qayta urinib ko‘ring.'} onRetry={() => { setLoading(true); loadBookmarks(); }} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
        : bookmarks.length === 0 ? (
          <EmptyState
            title={ru ? 'Закладок пока нет' : 'Hali saqlangan savol yo‘q'}
            body={ru ? 'Во время теста нажмите на закладку у вопроса, и он появится здесь.' : 'Test paytida savol yonidagi belgini bosing, savol shu yerda chiqadi.'}
          />
        ) : (
          <ul className="list-plain stack stack-lg">
            {bookmarks.map(b => (
              <li key={b.question_id} className="panel stack bookmark">
                <div className="cluster cluster-between">
                  <span className="tag">{b.question?.test_title || b.question?.topic || (ru ? 'Общее' : 'Umumiy')}</span>
                  <div className="cluster">
                    <button type="button" className="btn btn--ghost btn--sm btn--danger" onClick={() => removeBookmark(b.question_id)}>
                      <Trash2 size={14} aria-hidden="true" /> {ru ? 'Удалить' : 'O‘chirish'}
                    </button>
                    <button type="button" className="btn btn--sm" onClick={() => onStartMistakeRetry([b.question_id])}>
                      <Play size={14} aria-hidden="true" /> {ru ? 'Решить' : 'Ishlash'}
                    </button>
                  </div>
                </div>
                <div className="bookmark__q">{b.question?.text ? <MathText>{b.question.text}</MathText> : (ru ? 'Текст вопроса недоступен' : 'Savol matni mavjud emas')}</div>

                {editingNote === b.question_id ? (
                  <div className="stack stack-sm">
                    <label className="label" htmlFor={`note-${b.question_id}`}>{ru ? 'Заметка' : 'Eslatma'}</label>
                    <textarea id={`note-${b.question_id}`} className="textarea" autoFocus value={noteValue} onChange={(e) => setNoteValue(e.target.value)} />
                    <div className="cluster">
                      <button type="button" className="btn btn--primary btn--sm" onClick={() => saveNote(b.question_id)}><Save size={14} aria-hidden="true" /> {ru ? 'Сохранить' : 'Saqlash'}</button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditingNote(null)}>{ru ? 'Отмена' : 'Bekor qilish'}</button>
                    </div>
                  </div>
                ) : b.note_text ? (
                  <div className="well bookmark__note">
                    <p>{b.note_text}</p>
                    <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={ru ? 'Изменить заметку' : 'Eslatmani tahrirlash'} onClick={() => { setEditingNote(b.question_id); setNoteValue(b.note_text); }}>
                      <Edit3 size={16} />
                    </button>
                  </div>
                ) : (
                  <button type="button" className="link t-small" style={{ alignSelf: 'flex-start' }} onClick={() => { setEditingNote(b.question_id); setNoteValue(''); }}>
                    {ru ? 'Добавить заметку' : 'Eslatma qo‘shish'}
                  </button>
                )}
                {rowError?.id === b.question_id && <p className="help help--error" role="alert">{rowError.text}</p>}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
