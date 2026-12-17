import React, { useState, useEffect } from 'react';
import { RefreshCcw } from 'lucide-react';
import { LoadingState, EmptyState, ErrorState } from '../../../components/ui/States';
import { supabase } from '../../../lib/supabase';

export default function MistakesView({ lang, onStartMistakeRetry }) {
  const [mistakes, setMistakes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    async function loadMistakes() {
      // Find all questions the user got wrong
      try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // We want to fetch all attempts where is_correct = false, but if there's a subsequent attempt where is_correct = true, it shouldn't be here.
      // Doing this purely in RPC is best, but we can do it in two queries or one big query.
      // For simplicity in JS:
      const { data: allAttempts, error } = await supabase
        .from('attempts')
        .select('question_id, is_correct, created_at, questions(text, topic, mock_tests(title))')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;

      if (allAttempts) {
        const statusMap = new Map();
        for (const att of allAttempts) {
          if (!statusMap.has(att.question_id)) {
            // First time seeing this question_id (since we ordered by descending, this is the LATEST attempt)
            statusMap.set(att.question_id, att);
          }
        }
        
        const currentMistakes = [];
        statusMap.forEach((att, qid) => {
          if (!att.is_correct) {
            currentMistakes.push({
              question_id: qid,
              text: att.questions?.text,
              topic: att.questions?.topic,
              mock_title: att.questions?.mock_tests?.title
            });
          }
        });
        setMistakes(currentMistakes);
      }
      } catch (err) {
        console.error('Error loading mistakes:', err);
        setFailed(true);
      } finally {
        setLoading(false);
      }
    }
    loadMistakes();
  }, []);

  const ru = lang === 'ru';
  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Работа над ошибками' : 'Xatolar ustida ishlash'}</h1>
          <p>{ru ? 'Вопросы, на которые в последний раз вы ответили неверно. Верный ответ убирает вопрос из списка.' : 'Oxirgi marta noto‘g‘ri javob bergan savollaringiz. To‘g‘ri javob bersangiz, savol ro‘yxatdan chiqadi.'}</p>
        </div>
        {mistakes.length > 0 && (
          <button type="button" className="btn btn--primary" onClick={() => onStartMistakeRetry(mistakes.map(m => m.question_id))}>
            <RefreshCcw size={16} aria-hidden="true" /> {ru ? `Повторить все (${mistakes.length})` : `Hammasini qayta ishlash (${mistakes.length})`}
          </button>
        )}
      </header>

      {loading ? <LoadingState label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} />
        : failed ? <ErrorState title={ru ? 'Не удалось загрузить ошибки' : 'Xatolarni yuklab bo‘lmadi'} body={ru ? 'Проверьте соединение и обновите страницу.' : 'Internetni tekshirib, sahifani yangilang.'} />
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
                  <span className="t-xs t-muted">{m.mock_title || m.topic || (ru ? 'Общее' : 'Umumiy')}</span>
                  <p className="clamp-2">{m.text}</p>
                </div>
                <button type="button" className="btn btn--sm" onClick={() => onStartMistakeRetry([m.question_id])}>{ru ? 'Повторить' : 'Qayta ishlash'}</button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
