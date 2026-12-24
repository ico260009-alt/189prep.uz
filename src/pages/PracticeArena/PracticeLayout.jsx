import React, { useState, useEffect } from 'react';
import { Bookmark, LogOut, ChevronLeft, ChevronRight, CheckCircle, XCircle, Grid3x3, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { examPost } from '../../lib/examApiClient';
import { examErrorText } from '../../lib/examErrors';
import { saveBookmark } from '../../lib/studentQuestions';
import { translator } from '../../lib/i18n';
import MathText from '../../components/MathText';
import QuestionInput from '../../components/exam/questionTypes/QuestionInput';
import Modal from '../../components/ui/Modal';
import { LoadingState, ErrorState } from '../../components/ui/States';
import '../ExamArena/Exam.css';

// The right answer of a numeric or multiple-choice question, once the server revealed it.
function correctText(q) {
  const key = String(q.correct_answer_text ?? '');
  if (q.question_type !== 'multi_select') return key;
  return (key.match(/\d+/g) || []).map((i) => String.fromCharCode(65 + Number(i))).join(', ');
}

const DIFFICULTY = { easy: ['oson', 'лёгкий'], medium: ['o‘rtacha', 'средний'], hard: ['qiyin', 'сложный'] };

export default function PracticeLayout({ user, lang = 'uz', config, retryIds, onExit }) {
  const tx = translator(lang);
  const [questions, setQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sessionId, setSessionId] = useState(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({}); // { questionId: selectedOptionIndex }
  const [checkedAnswers, setCheckedAnswers] = useState({}); // { questionId: boolean }
  const [bookmarks, setBookmarks] = useState(new Set()); // Set of questionIds

  const [showBookmarks, setShowBookmarks] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [checkError, setCheckError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    async function loadData() {
      try {
        setLoading(true);
        let qData = [];
        let payload = null;

        if (retryIds && retryIds.length > 0) {
          payload = { questionIds: retryIds };
        } else if (config && config.questionIds) {
          payload = { questionIds: config.questionIds };
        } else if (config && config.subject) {
          payload = { 
            subject: config.subject, 
            difficulty: config.difficulty, 
            count: config.count 
          };
        }

        if (payload) {
          const { sessionId: newSessionId } = await examPost('/api/start-practice', payload);
          setSessionId(newSessionId);

          // Fetch questions securely via RPC
          const { data: qsData, error: qsError } = await supabase.rpc('get_practice_questions', {
            p_session_id: newSessionId
          });
            
          if (qsError) throw qsError;
          
          // Map q_id to id if backend was updated to avoid ambiguity
          const mappedData = (qsData || []).map(q => ({
            ...q,
            id: q.q_id || q.id
          }));
          
          // Shuffle them randomly since DB might return them in ID order
          // An essay cannot be checked at once; it is written and graded in an exam.
          qData = mappedData.filter((q) => q.question_type !== 'essay').sort(() => Math.random() - 0.5);
        }

        if (user && qData.length > 0) {
          // Fetch user's bookmarks
          const { data: bData } = await supabase
            .from('bookmarks')
            .select('question_id')
            .eq('user_id', user.id);
          if (bData) {
            setBookmarks(new Set(bData.map(b => b.question_id)));
          }

          // Each practice run starts unanswered. (An earlier read of past attempts used
          // columns the attempts table does not have and never returned rows; restoring
          // them would also mark a retried mistake as already answered.)
        }

        setQuestions(qData);
      } catch (error) {
        console.error("Error loading questions", error);
        setLoadError(error);
      } finally {
        setLoading(false);
      }
    }

    loadData();
  }, [config, retryIds, user?.id]);

  const handleSelectOption = (questionId, optionIndex) => {
    // Don't allow changing answer if already checked
    if (checkedAnswers[questionId] !== undefined) return;

    setAnswers(prev => ({
      ...prev,
      [questionId]: optionIndex
    }));
  };

  const toggleBookmark = async (questionId) => {
    const isBookmarked = bookmarks.has(questionId);

    // Optimistic UI update
    setBookmarks(prev => {
      const newSet = new Set(prev);
      if (isBookmarked) newSet.delete(questionId);
      else newSet.add(questionId);
      return newSet;
    });

    try {
      await saveBookmark(supabase, user.id, questionId, !isBookmarked);
    } catch (err) {
      console.error("Failed to toggle bookmark", err);
      // Revert on error
      setBookmarks(prev => {
        const newSet = new Set(prev);
        if (isBookmarked) newSet.add(questionId);
        else newSet.delete(questionId);
        return newSet;
      });
      setCheckError(tx("Savolni saqlab bo'lmadi. Qayta urinib ko'ring.", 'Не удалось изменить закладку. Попробуйте ещё раз.'));
    }
  };

  const checkAnswer = async () => {
    const currentQ = questions[currentIndex];
    const selectedOpt = answers[currentQ.id];

    if (selectedOpt === undefined || selectedOpt === null || checkedAnswers[currentQ.id] !== undefined || !sessionId || checking) return;

    setChecking(true);
    setCheckError('');
    try {
      const data = await examPost('/api/check-answer', {
        sessionId,
        questionId: currentQ.id,
        userAnswer: Array.isArray(selectedOpt) ? JSON.stringify(selectedOpt) : selectedOpt
      });

      setCheckedAnswers(prev => ({
        ...prev,
        [currentQ.id]: data.isCorrect
      }));

      // Update the question object directly with the correct answer fetched from the server
      setQuestions(prevQs => prevQs.map(q => {
        if (q.id === currentQ.id) {
          // We inject the revealed correct answer to display it
          const correctIdx = data.correctOptionIndex !== undefined && data.correctOptionIndex !== null 
            ? data.correctOptionIndex 
            : (q.options ? q.options.findIndex(opt => String(opt).trim() === String(data.correctAnswer).trim()) : -1);
            
          return { ...q, correct_option_index: correctIdx, correct_answer_text: data.correctAnswer, explanation_uz: data.explanation_uz, explanation_ru: data.explanation_ru };
        }
        return q;
      }));

    } catch (err) {
      console.error("Error checking answer", err);
      setCheckError(examErrorText(err, lang));
    } finally {
      setChecking(false);
    }
  };

  const jumpToQuestion = (index) => {
    setCurrentIndex(index);
    setShowBookmarks(false);
    setShowGrid(false);
    setCheckError('');
  };

  if (loading) {
    return <div className="exam-state"><LoadingState label={tx('Savollar yuklanmoqda…', 'Загружаем вопросы…')} /></div>;
  }

  const currentQ = questions[currentIndex];
  if (!currentQ) {
    return (
      <div className="exam-state">
        {loadError
          ? <ErrorState title={tx('Amaliyotni boshlab bo\'lmadi', 'Не удалось начать практику')} body={examErrorText(loadError, lang)} onRetry={onExit} retryLabel={tx('Ortga qaytish', 'Назад')} center />
          : (
            <div className="state state--center">
              <p className="state__title">{tx('Savollar topilmadi', 'Вопросов нет')}</p>
              <p className="state__body">{tx('Tanlangan shartlarga mos savol yo\'q. Boshqa fan yoki qiyinlikni tanlab ko\'ring.', 'Подходящих вопросов нет. Выберите другой предмет или сложность.')}</p>
              <button type="button" className="btn btn--primary" onClick={onExit}>{tx('Ortga qaytish', 'Назад')}</button>
            </div>
          )}
      </div>
    );
  }

  const isCurrentChecked = checkedAnswers[currentQ.id] !== undefined;
  const isCurrentCorrect = checkedAnswers[currentQ.id];
  const selectedCurrentOpt = answers[currentQ.id];
  const currentAnswer = answers[currentQ.id];
  const canCheck = !(currentAnswer === undefined || currentAnswer === null || String(currentAnswer).trim() === '' || currentAnswer === '{}');
  const checkedCount = Object.keys(checkedAnswers).length;
  const correctCount = Object.values(checkedAnswers).filter(Boolean).length;
  const markedCount = questions.filter((q) => bookmarks.has(q.id)).length;
  const progress = questions.length ? checkedCount / questions.length : 0;
  const labels = ['A', 'B', 'C', 'D', 'E', 'F'];
  const explanation = (lang === 'ru' && currentQ.explanation_ru) || currentQ.explanation_uz || currentQ.explanation_ru || currentQ.explanation;

  const go = (i) => { setCurrentIndex(i); setCheckError(''); };

  const answerGrid = (
    <>
      <div className="exam__side-head">
        <h2 className="t-small t-strong">{tx('Savollar', 'Вопросы')}</h2>
        <span className="t-xs t-muted fig">{correctCount}/{checkedCount} {tx('to\'g\'ri', 'верно')}</span>
        <button type="button" className="btn btn--ghost btn--icon btn--sm exam__side-close" onClick={() => setShowGrid(false)} aria-label={tx('Yopish', 'Закрыть')}><X size={16} /></button>
      </div>
      <div className="qgrid" role="list">
        {questions.map((q, i) => {
          const checked = checkedAnswers[q.id];
          return (
            <button
              key={q.id}
              type="button"
              role="listitem"
              className="qgrid__cell fig"
              data-result={checked === undefined ? undefined : checked ? 'correct' : 'wrong'}
              data-flag={bookmarks.has(q.id) || undefined}
              aria-current={i === currentIndex ? 'step' : undefined}
              aria-label={`${tx('Savol', 'Вопрос')} ${i + 1}${checked === undefined ? '' : checked ? tx(", to'g'ri", ', верно') : tx(", noto'g'ri", ', неверно')}${bookmarks.has(q.id) ? tx(', belgilangan', ', в закладках') : ''}`}
              onClick={() => jumpToQuestion(i)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <ul className="qlegend list-plain t-xs t-muted">
        <li><span className="qlegend__key" data-result="correct" /> {tx('To\'g\'ri', 'Верно')}</li>
        <li><span className="qlegend__key" data-result="wrong" /> {tx('Noto\'g\'ri', 'Неверно')}</li>
        <li><span className="qlegend__key" data-flag /> {tx('Belgilangan', 'В закладках')}</li>
      </ul>
    </>
  );

  return (
    <div className="exam practice">
      <header className="exam__bar">
        <div className="exam__id">
          <img className="wordmark__mark" src="/logo-189-ink.png" alt="" width="213" height="120" />
          <div className="exam__title">
            <span className="t-strong truncate">{config?.subject || tx('Amaliyot', 'Практика')}</span>
            <span className="t-xs t-muted">{tx('Amaliyot: javob darhol tekshiriladi', 'Практика: ответ проверяется сразу')}</span>
          </div>
        </div>
        <div className="exam__timer practice__count" aria-label={tx(`${checkedCount} ta savol tekshirildi, jami ${questions.length}`, `Проверено вопросов: ${checkedCount} из ${questions.length}`)}>
          <span className="fig t-strong">{checkedCount}/{questions.length}</span>
          <span className="meter exam__meter" aria-hidden="true"><span style={{ '--v': progress }} /></span>
        </div>
        <div className="exam__tools">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowBookmarks(true)}>
            <Bookmark size={16} aria-hidden="true" /> <span className="exam__tool-label">{tx('Belgilanganlar', 'Закладки')}</span>{markedCount > 0 && <span className="fig"> {markedCount}</span>}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onExit}>
            <LogOut size={16} aria-hidden="true" /> <span className="exam__tool-label">{tx('Chiqish', 'Выйти')}</span>
          </button>
        </div>
      </header>

      <div className="exam__body">
        <main className="exam__main">
          <article className="exam__q" aria-labelledby="practice-q-title">
            <div className="exam__q-head">
              <h1 id="practice-q-title" className="t-muted">
                {tx('Savol', 'Вопрос')} <span className="fig">{currentIndex + 1}</span> / <span className="fig">{questions.length}</span>
                {currentQ.question_type === 'written' ? tx(' (yozma javob)', ' (письменный ответ)') : DIFFICULTY[currentQ.difficulty] ? ` (${tx(...DIFFICULTY[currentQ.difficulty])})` : ''}
              </h1>
              <button type="button" className="btn btn--ghost btn--sm" aria-pressed={bookmarks.has(currentQ.id)} onClick={() => toggleBookmark(currentQ.id)}>
                <Bookmark size={16} aria-hidden="true" fill={bookmarks.has(currentQ.id) ? 'currentColor' : 'none'} />
                {bookmarks.has(currentQ.id) ? tx('Belgilangan', 'В закладках') : tx('Belgilash', 'В закладки')}
              </button>
            </div>

            <div className="exam__q-text t-strong"><MathText>{currentQ.text}</MathText></div>
            {currentQ.image_url && <img src={currentQ.image_url} alt={tx('Savol rasmi', 'Рисунок к вопросу')} className="exam__q-img" />}

            {currentQ.question_type === 'multipart_ab' ? (
              <div className="stack stack-sm exam-written-answer">
                {['a', 'b'].map(part => {
                  let cVal = { a: '', b: '' };
                  try { if (currentAnswer) cVal = JSON.parse(currentAnswer); } catch { /* keep blank */ }
                  let correctObj = { a: '', b: '' };
                  try { if (currentQ.correct_answer_text) correctObj = JSON.parse(currentQ.correct_answer_text); } catch { /* keep blank */ }
                  return (
                    <div key={part} className="stack stack-sm">
                      <label className="exam__ab">
                        <span className="t-strong">{part})</span>
                        <input
                          type="text"
                          className="input"
                          placeholder={tx(`${part.toUpperCase()} qism javobi`, `Ответ на часть ${part.toUpperCase()}`)}
                          value={cVal[part] ?? ''}
                          disabled={isCurrentChecked}
                          aria-invalid={isCurrentChecked && !isCurrentCorrect ? true : undefined}
                          onChange={e => {
                            const nVal = { ...cVal, [part]: e.target.value };
                            setAnswers(prev => ({ ...prev, [currentQ.id]: JSON.stringify(nVal) }));
                          }}
                        />
                      </label>
                      {isCurrentChecked && !isCurrentCorrect && (
                        <p className="help practice__answer">{tx('To\'g\'ri javob:', 'Верный ответ:')} {correctObj[part]}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : currentQ.question_type === 'numeric' || currentQ.question_type === 'multi_select' ? (
              <div className="stack stack-sm">
                <fieldset disabled={isCurrentChecked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                  <QuestionInput
                    key={currentQ.id}
                    question={currentQ}
                    number={currentIndex + 1}
                    value={currentAnswer ?? null}
                    labelledBy="practice-q-title"
                    lang={lang}
                    onChange={(v) => handleSelectOption(currentQ.id, v)}
                  />
                </fieldset>
                {isCurrentChecked && !isCurrentCorrect && <p className="help practice__answer">{tx('To\'g\'ri javob:', 'Верный ответ:')} {correctText(currentQ)}</p>}
              </div>
            ) : currentQ.question_type === 'written' ? (
              <div className="stack stack-sm exam-written-answer">
                <label className="visually-hidden" htmlFor="practice-written">{tx('Javobingiz', 'Ваш ответ')}</label>
                <textarea
                  id="practice-written"
                  className="textarea"
                  placeholder={tx('Javobingizni shu yerga kiriting…', 'Введите ответ здесь…')}
                  value={currentAnswer ?? ''}
                  onChange={(e) => setAnswers(prev => ({ ...prev, [currentQ.id]: e.target.value }))}
                  disabled={isCurrentChecked}
                  aria-invalid={isCurrentChecked && !isCurrentCorrect ? true : undefined}
                />
                {isCurrentChecked && !isCurrentCorrect && (
                  <p className="help practice__answer">{tx('To\'g\'ri javob:', 'Верный ответ:')} {currentQ.correct_answer_text}</p>
                )}
              </div>
            ) : (
              <div className="exam__options" role="radiogroup" aria-labelledby="practice-q-title">
                {Array.isArray(currentQ.options) && currentQ.options.map((opt, idx) => {
                  const isSelected = selectedCurrentOpt === idx;
                  const isCorrectOption = idx === currentQ.correct_option_index;
                  let cls = 'option exam-option';
                  if (isCurrentChecked && isCorrectOption) cls += ' option--correct';
                  else if (isCurrentChecked && isSelected) cls += ' option--wrong';
                  return (
                    <button
                      key={idx}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      aria-disabled={isCurrentChecked || undefined}
                      className={cls}
                      onClick={() => handleSelectOption(currentQ.id, idx)}
                    >
                      <span className="option__key">{labels[idx]}</span>
                      <span className="option__text"><MathText>{opt}</MathText></span>
                      {isCurrentChecked && isCorrectOption && <CheckCircle size={18} className="practice__mark" aria-label={tx('To\'g\'ri javob', 'Верный ответ')} />}
                      {isCurrentChecked && isSelected && !isCorrectOption && <XCircle size={18} className="practice__mark" aria-label={tx('Sizning javobingiz', 'Ваш ответ')} />}
                    </button>
                  );
                })}
              </div>
            )}

            {checkError && <p className="notice notice--error" role="alert">{checkError}</p>}

            {!isCurrentChecked && (
              <div className="cluster" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn--primary" onClick={checkAnswer} disabled={!canCheck || checking}>
                  {checking ? tx('Tekshirilmoqda…', 'Проверяем…') : tx('Javobni tekshirish', 'Проверить ответ')}
                </button>
              </div>
            )}

            {isCurrentChecked && (
              <div className={`notice ${isCurrentCorrect ? 'notice--success' : 'notice--error'} practice__result`} role="status">
                {isCurrentCorrect ? <CheckCircle size={18} aria-hidden="true" /> : <XCircle size={18} aria-hidden="true" />}
                <div className="stack stack-sm">
                  <p className="t-strong">{isCurrentCorrect ? tx('To\'g\'ri javob', 'Верный ответ') : tx('Noto\'g\'ri javob', 'Неверный ответ')}</p>
                  <div className="practice__explain">
                    <span className="t-strong">{tx('Tushuntirish:', 'Объяснение:')} </span>
                    {explanation ? <MathText>{explanation}</MathText> : tx('Bu savol uchun tushuntirish kiritilmagan.', 'Для этого вопроса объяснения нет.')}
                  </div>
                </div>
              </div>
            )}
          </article>

          <div className="exam__controls">
            <button type="button" className="btn" disabled={currentIndex === 0} onClick={() => go(currentIndex - 1)}>
              <ChevronLeft size={16} aria-hidden="true" /> {tx('Oldingi', 'Назад')}
            </button>
            <button type="button" className="btn exam__grid-toggle" onClick={() => setShowGrid(true)} aria-expanded={showGrid}>
              <Grid3x3 size={16} aria-hidden="true" /> {tx('Savollar', 'Вопросы')}
            </button>
            <button type="button" className="btn btn--primary" disabled={currentIndex === questions.length - 1} onClick={() => go(currentIndex + 1)}>
              {tx('Keyingi', 'Далее')} <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        </main>

        {showGrid && <div className="exam__scrim" onClick={() => setShowGrid(false)} aria-hidden="true" />}
        <aside className="exam__side" data-open={showGrid || undefined} aria-label={tx('Savollar ro\'yxati', 'Список вопросов')}>
          {answerGrid}
        </aside>
      </div>

      <Modal open={showBookmarks} onClose={() => setShowBookmarks(false)} title={`${tx('Belgilanganlar', 'Закладки')} (${markedCount})`} labelClose={tx('Yopish', 'Закрыть')}>
        {questions.some(q => bookmarks.has(q.id)) ? (
          <ul className="list-plain stack stack-sm">
            {questions.map((q, idx) => bookmarks.has(q.id) && (
              <li key={q.id}>
                <button type="button" className="menu__item" onClick={() => jumpToQuestion(idx)}>
                  <span className="fig t-strong">{idx + 1}</span>
                  <div className="clamp-2"><MathText>{q.text}</MathText></div>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-muted">{tx('Bu amaliyotda hali belgilangan savol yo\'q.', 'В этой практике пока нет закладок.')}</p>
        )}
      </Modal>
    </div>
  );
}
