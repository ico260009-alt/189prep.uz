import React, { useState } from 'react';
import { Play } from 'lucide-react';
import { supabase } from '../../../lib/supabase';

const UZBEK = "O'zbek tili";

export default function CustomTestSetupView({ lang, onStartCustomTest }) {
  const [subject, setSubject] = useState(UZBEK);
  const [difficulty, setDifficulty] = useState([]);
  const [count, setCount] = useState(30);
  const [duration, setDuration] = useState(60);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const ru = lang === 'ru';

  const toggleDifficulty = (level) => {
    setDifficulty(prev =>
      prev.includes(level) ? prev.filter(d => d !== level) : [...prev, level]
    );
  };

  const handleStart = async () => {
    setError(null);
    setBusy(true);
    try {
      // 1. Get tests matching the subject
      let queryTests = supabase.from('mock_tests').select('id');
      queryTests = subject === UZBEK
        // Admins file these tests under "Ona tili va adabiyot"; "_" matches any apostrophe.
        ? queryTests.or('subject.ilike."%O_zbek tili%",subject.ilike."%Ona tili%"')
        : queryTests.ilike('subject', `%${subject}%`);
      const { data: testData, error: testError } = await queryTests;
      if (testError) throw testError;
      if (!testData || testData.length === 0) {
        setError(ru ? "По этому предмету тестов нет." : "Tanlangan fan bo‘yicha test topilmadi.");
        return;
      }

      const testIds = testData.map(t => t.id);

      // 2. Call RPC to get question metadata for those tests
      const { data: questionsData, error: rpcError } = await supabase.rpc('get_question_metadata', { p_test_ids: testIds });
      if (rpcError) throw rpcError;
      if (!questionsData || questionsData.length === 0) {
        setError(ru ? "Нет вопросов с такими настройками." : "Bu sozlamalarga mos savol topilmadi.");
        return;
      }

      // 3. Filter by difficulty
      let filteredQuestions = questionsData;
      if (difficulty.length > 0) {
        filteredQuestions = filteredQuestions.filter(q => difficulty.includes(q.difficulty));
      }

      if (filteredQuestions.length === 0) {
        setError(ru ? "Нет вопросов такой сложности. Уберите фильтр сложности." : "Bu qiyinlikdagi savol topilmadi. Qiyinlik filtrini olib tashlang.");
        return;
      }

      // 4. Shuffle and limit
      const shuffled = [...filteredQuestions].sort(() => 0.5 - Math.random());
      const selectedIds = shuffled.slice(0, count).map(q => q.id);

      onStartCustomTest({
        subject: subject,
        duration_minutes: duration,
        questionIds: selectedIds,
        requestedCount: count
      });
    } catch (err) {
      console.error("Error generating custom exam:", err);
      setError(ru ? "Не удалось собрать тест. Попробуйте ещё раз." : "Testni tuzib bo‘lmadi. Qayta urinib ko‘ring.");
    } finally {
      setBusy(false);
    }
  };

  const levels = [['easy', ru ? 'Лёгкие' : 'Oson'], ['medium', ru ? 'Средние' : 'O‘rtacha'], ['hard', ru ? 'Сложные' : 'Qiyin']];
  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Свой тест' : 'O‘z testingiz'}</h1>
          <p>{ru ? 'Выберите предмет, сложность, число вопросов и время. Вопросы берутся из банка случайно.' : 'Fan, qiyinlik, savollar soni va vaqtni tanlang. Savollar bazadan tasodifiy olinadi.'}</p>
        </div>
      </header>

      <form className="panel stack stack-lg custom-form" onSubmit={(e) => { e.preventDefault(); handleStart(); }}>
        <div className="field">
          <label className="label" htmlFor="ct-subject">{ru ? 'Предмет' : 'Fan'}</label>
          <select id="ct-subject" className="select" value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value={UZBEK}>{ru ? 'Узбекский язык' : 'O‘zbek tili'}</option>
            <option value="Matematika">{ru ? 'Математика' : 'Matematika'}</option>
            <option value="Ingliz tili">{ru ? 'Английский язык' : 'Ingliz tili'}</option>
          </select>
        </div>
        <div className="field">
          <span className="label" id="ct-level">{ru ? 'Сложность' : 'Qiyinlik'}</span>
          <div className="groove" role="group" aria-labelledby="ct-level">
            {levels.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={difficulty.includes(id)} onClick={() => toggleDifficulty(id)}>{label}</button>
            ))}
          </div>
          <p className="help">{ru ? 'Ничего не выбрано: все уровни вперемешку.' : 'Hech biri tanlanmasa, barcha darajalar aralash.'}</p>
        </div>
        <div className="grid-2">
          <div className="field">
            <label className="label" htmlFor="ct-count">{ru ? 'Вопросов' : 'Savollar soni'}: <span className="fig">{count}</span></label>
            <input id="ct-count" className="range" type="range" min="5" max="100" step="5" value={count} onChange={(e) => setCount(parseInt(e.target.value))} />
          </div>
          <div className="field">
            <label className="label" htmlFor="ct-time">{ru ? 'Время' : 'Vaqt'}: <span className="fig">{duration}</span> {ru ? 'мин' : 'daqiqa'}</label>
            <input id="ct-time" className="range" type="range" min="10" max="180" step="10" value={duration} onChange={(e) => setDuration(parseInt(e.target.value))} />
          </div>
        </div>
        {error && <div className="notice notice--error" role="alert"><p>{error}</p></div>}
        <div className="cluster" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn--primary btn--lg" disabled={busy}>
            <Play size={16} aria-hidden="true" /> {ru ? 'Начать тест' : 'Testni boshlash'}
          </button>
        </div>
      </form>
    </div>
  );
}
