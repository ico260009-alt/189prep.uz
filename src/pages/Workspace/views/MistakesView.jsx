import React, { useState, useEffect } from 'react';
import { RefreshCcw } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';
import { currentMistakes, questionTexts, MAX_PRACTICE } from '../../../lib/studentQuestions';
import MathText from '../../../components/MathText';

export default function MistakesView({ lang, onStartMistakeRetry }) {
  const [mistakes, setMistakes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    async function loadMistakes() {
      // Find all questions the user got wrong
      try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const ids = await currentMistakes(supabase, user.id);
      const texts = await questionTexts(supabase, ids);
      setMistakes(ids.map((id) => ({ question_id: id, ...texts.get(id) })));
      setFailed(false);
      } catch (err) {
        console.error('Error loading mistakes:', err);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    }
    loadMistakes();
  }, [attempt]);

  const ru = lang === 'ru';
  // The newest mistakes first; one practice holds at most MAX_PRACTICE questions.
  const all = mistakes.slice(0, MAX_PRACTICE).map((m) => m.question_id);
  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Работа над ошибками' : 'Xatolar ustida ishlash'}</h1>
          <p>{ru ? 'Вопросы, на которые в последний раз вы ответили неверно. Верный ответ убирает вопрос из списка.' : 'Oxirgi marta noto‘g‘ri javob bergan savollaringiz. To‘g‘ri javob bersangiz, savol ro‘yxatdan chiqadi.'}</p>
        </div>
        {mistakes.length > 0 && (
          <button type="button" className="btn btn--primary" onClick={() => onStartMistakeRetry(all)}>
            <RefreshCcw size={16} aria-hidden="true" /> {ru ? `Повторить все (${all.length})` : `Hammasini qayta ishlash (${all.length})`}
          </button>
        )}
      </header>

      {loading ? <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} />
        : failed ? <ErrorState title={ru ? 'Не удалось загрузить ошибки' : 'Xatolarni yuklab bo‘lmadi'} body={ru ? 'Проверьте интернет и попробуйте ещё раз.' : 'Internetni tekshirib, qayta urinib ko‘ring.'} onRetry={() => { setLoading(true); setAttempt((n) => n + 1); }} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
        : mistakes.length === 0 ? (
          <EmptyState
            title={ru ? 'Ошибок пока нет' : 'Hozircha xato yo‘q'}
            body={ru ? 'Вопросы, где вы ошибётесь в тесте или практике, появятся здесь.' : 'Test yoki mashqda xato qilgan savollaringiz shu yerda chiqadi.'}
          />
        ) : (
          <ul className="list-plain divided">
            {mistakes.map(m => (
              <li key={m.question_id} className="mistake-row">
                <div className="stack stack-sm" style={{ minWidth: 0 }}>
                  <span className="t-xs t-muted">{m.test_title || m.topic || (ru ? 'Общее' : 'Umumiy')}</span>
                  <div className="clamp-2">{m.text ? <MathText>{m.text}</MathText> : (ru ? 'Текст вопроса недоступен' : 'Savol matni mavjud emas')}</div>
                </div>
                <button type="button" className="btn btn--sm" onClick={() => onStartMistakeRetry([m.question_id])}>{ru ? 'Повторить' : 'Qayta ishlash'}</button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
