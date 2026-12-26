// /bookmarks: saved questions with the student's notes. The questions come from the learning API
// (browsers cannot read the question bank); notes and removal are written directly, as the
// student's own rows.
import { useState } from 'react';
import { Play, Edit3, Save, Trash2 } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import StartProblem, { learningErrorText } from '../../../components/learning/StartProblem';
import { QuestionBody } from '../../../components/learning/practice/AnswerReview';
import { supabase } from '../../../lib/supabase';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { MAX_PRACTICE_COUNT, subjectLabel, topicLabel } from '../../../../shared/learning.js';
import '../../../components/learning/practice/practice.css';


export default function BookmarksView({ lang, onNavigate }) {
  const ru = lang === 'ru';
  const { data, error, reload, setData } = useLearningData(() => learningApi.bookmarks());
  const { start, busy, problem } = useStartSet();
  const [editingNote, setEditingNote] = useState(null);
  const [noteValue, setNoteValue] = useState('');
  const [rowError, setRowError] = useState(null);
  const bookmarks = data?.items || [];
  const setBookmarks = (change) => setData((d) => ({ ...d, items: change(d.items) }));
  const available = bookmarks.filter((b) => b.available).map((b) => b.questionId).slice(0, MAX_PRACTICE_COUNT);
  const practise = (ids, key) => start('retry', { questionIds: ids }, key);

  const removeBookmark = async (questionId) => {
    setRowError(null);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase.from('bookmarks').delete().match({ user_id: user.id, question_id: questionId });
    if (error) {
      setRowError({ id: questionId, text: ru ? 'Не удалось удалить. Попробуйте ещё раз.' : 'O‘chirib bo‘lmadi. Qayta urinib ko‘ring.' });
      return;
    }
    setBookmarks(prev => prev.filter(b => b.questionId !== questionId));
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
      setBookmarks(prev => prev.map(b => (b.questionId === questionId ? { ...b, note: noteValue } : b)));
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
        {available.length > 0 && (
          <button type="button" className="btn btn--primary" disabled={!!busy} onClick={() => practise(available, 'all')}>
            <Play size={16} aria-hidden="true" /> {available.length === MAX_PRACTICE_COUNT ? (ru ? `Решить ${MAX_PRACTICE_COUNT} последних` : `Oxirgi ${MAX_PRACTICE_COUNT} tasini ishlash`) : ru ? `Решить все (${available.length})` : `Hammasini ishlash (${available.length})`}
          </button>
        )}
      </header>

      <StartProblem problem={problem} lang={lang} />
      {error && !data ? <ErrorState title={ru ? 'Не удалось загрузить закладки' : 'Saqlanganlarni yuklab bo‘lmadi'} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
        : !data ? <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} />
        : bookmarks.length === 0 ? (
          <EmptyState
            title={ru ? 'Закладок пока нет' : 'Hali saqlangan savol yo‘q'}
            body={ru ? 'Во время теста нажмите на закладку у вопроса, и он появится здесь.' : 'Test paytida savol yonidagi belgini bosing, savol shu yerda chiqadi.'}
            action={<button type="button" className="btn" onClick={() => onNavigate('practice')}>{ru ? 'К практике' : 'Mashqqa o‘tish'}</button>}
          />
        ) : (
          <ul className="list-plain stack stack-lg">
            {bookmarks.map(b => (
              <li key={b.questionId} className="panel stack bookmark">
                <div className="cluster cluster-between">
                  <span className="t-xs t-muted">{[subjectLabel(b.subject, lang), b.topic && topicLabel(b.topic, b.topicLabel, lang), b.testTitle].filter(Boolean).join(', ')}</span>
                  <div className="cluster">
                    <button type="button" className="btn btn--ghost btn--sm btn--danger" onClick={() => removeBookmark(b.questionId)}>
                      <Trash2 size={14} aria-hidden="true" /> {ru ? 'Удалить' : 'O‘chirish'}
                    </button>
                    {b.available && (
                      <button type="button" className="btn btn--sm" disabled={!!busy} onClick={() => practise([b.questionId], b.questionId)}>
                        <Play size={14} aria-hidden="true" /> {ru ? 'Решить' : 'Ishlash'}
                      </button>
                    )}
                  </div>
                </div>
                {b.text && <QuestionBody question={b} lang={lang} className="bookmark__q" />}
                {!b.available && (
                  <p className="notice">{b.locked
                    ? (ru ? 'Этот вопрос входит в экзамен, который ещё не закончился. Он откроется после его окончания.' : 'Bu savol hali tugamagan imtihonda bor. Imtihon tugagach ochiladi.')
                    : (ru ? 'Вопрос сейчас исправляют или он убран из базы, решить его нельзя.' : 'Bu savol hozir tahrirda yoki bazadan olingan, uni ishlab bo‘lmaydi.')}</p>
                )}

                {editingNote === b.questionId ? (
                  <div className="stack stack-sm">
                    <label className="label" htmlFor={`note-${b.questionId}`}>{ru ? 'Заметка' : 'Eslatma'}</label>
                    <textarea id={`note-${b.questionId}`} className="textarea" autoFocus value={noteValue} onChange={(e) => setNoteValue(e.target.value)} />
                    <div className="cluster">
                      <button type="button" className="btn btn--primary btn--sm" onClick={() => saveNote(b.questionId)}><Save size={14} aria-hidden="true" /> {ru ? 'Сохранить' : 'Saqlash'}</button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditingNote(null)}>{ru ? 'Отмена' : 'Bekor qilish'}</button>
                    </div>
                  </div>
                ) : b.note ? (
                  <div className="well bookmark__note">
                    <p>{b.note}</p>
                    <button type="button" className="btn btn--icon btn--ghost btn--sm" aria-label={ru ? 'Изменить заметку' : 'Eslatmani tahrirlash'} onClick={() => { setEditingNote(b.questionId); setNoteValue(b.note); }}>
                      <Edit3 size={16} />
                    </button>
                  </div>
                ) : (
                  <button type="button" className="link t-small" style={{ alignSelf: 'flex-start' }} onClick={() => { setEditingNote(b.questionId); setNoteValue(''); }}>
                    {ru ? 'Добавить заметку' : 'Eslatma qo‘shish'}
                  </button>
                )}
                {rowError?.id === b.questionId && <p className="help help--error" role="alert">{rowError.text}</p>}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
