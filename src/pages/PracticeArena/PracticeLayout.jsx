// /practice/session/:sessionId: one practice set (daily, topic, review, retry), being solved or
// finished. The set lives on the server, so it opens where the student left it on any device.
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ErrorState, LoadingState } from '../../components/ui/States';
import { learningErrorText } from '../../components/learning/StartProblem';
import SessionPlayer from '../../components/learning/practice/SessionPlayer';
import SessionSummary from '../../components/learning/practice/SessionSummary';
import { dailyExpired } from '../../components/learning/practice/text';
import { learningApi } from '../../lib/learningApi';
import { useLearningData, useStartSet } from '../../lib/useLearning';
import '../ExamArena/Exam.css';
import '../../components/learning/practice/practice.css';

// Why the set is smaller than what was asked for.
function limitedNote(state, lang) {
  const { limitedBy, count, requested } = state || {};
  const ru = lang === 'ru';
  if (limitedBy === 'allowance') return ru ? `Вопросов в наборе: ${count} вместо ${requested}. Столько бесплатных осталось на сегодня.` : `Mashqda ${requested} ta o‘rniga ${count} ta savol: bugungi bepul savollardan shunchasi qolgan.`;
  if (limitedBy === 'bank') return ru ? `По этому выбору в базе пока ${count} вопр. вместо ${requested}.` : `Bu tanlov bo‘yicha bazada hozircha ${requested} ta emas, ${count} ta savol bor.`;
  return '';
}

// A daily set that was not finished by the end of the next day.
function ExpiredDaily({ session, lang, onFinish }) {
  const ru = lang === 'ru';
  const { start, busy } = useStartSet();
  const [failed, setFailed] = useState(null);
  const answered = session.questions.filter((q) => q.answered).length;
  return (
    <div className="state state--center">
      <h1 className="state__title">{ru ? 'Эта десятка дня уже закрыта' : 'Bu kunlik to‘plam yopilgan'}</h1>
      <p className="state__body">{ru ? `Её можно было решить до конца следующего дня. Ответов: ${answered}, они сохранены.` : `Uni keyingi kun oxirigacha ishlash mumkin edi. ${answered} ta javobingiz saqlangan.`}</p>
      {failed && <p className="notice notice--error" role="alert">{learningErrorText(failed, lang)}</p>}
      <div className="cluster">
        <button type="button" className="btn btn--primary" disabled={!!busy} onClick={() => start('daily')}>{ru ? 'Начать сегодняшнюю' : 'Bugungisini boshlash'}</button>
        {answered > 0 && <button type="button" className="btn" onClick={() => onFinish().catch(setFailed)}>{ru ? 'Посмотреть результат' : 'Natijani ko‘rish'}</button>}
      </div>
    </div>
  );
}

function PracticeSession({ sessionId, user, lang }) {
  const ru = lang === 'ru';
  const { state } = useLocation();
  // null until the first load; then 'play', or 'result' for a set that is over.
  const [mode, setMode] = useState(null);
  const [closed, setClosed] = useState(false); // it ended somewhere else while it was open here
  const { data: session, error, loading, reload, setData } = useLearningData(async () => {
    const s = await learningApi.session(sessionId);
    setMode((m) => (m === 'play' && s.status === 'in_progress' ? m : s.status === 'in_progress' ? 'play' : 'result'));
    return s;
  });
  const showResult = () => { setMode('result'); return reload(); };
  const finish = async () => { await learningApi.finish(sessionId); await showResult(); };

  if (error) {
    const gone = error.code === 'not_found' || error.status === 400;
    return (
      <main className="exam-state">
        <ErrorState center title={gone ? (ru ? 'Практика не найдена' : 'Mashq topilmadi') : (ru ? 'Не удалось открыть практику' : 'Mashqni ochib bo‘lmadi')}
          body={gone ? (ru ? 'Возможно, ссылка устарела. Выберите новую практику.' : 'Havola eskirgan bo‘lishi mumkin. Yangi mashq tanlang.') : learningErrorText(error, lang)}
          onRetry={gone ? undefined : reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />
        <Link className="btn btn--ghost" to="/practice">{ru ? 'К практике' : 'Mashqlarga qaytish'}</Link>
      </main>
    );
  }
  if (!session || !mode || (mode === 'result' && loading)) return <main className="exam-state"><LoadingState center label={ru ? 'Загрузка…' : 'Yuklanmoqda…'} /></main>;
  if (mode === 'result') {
    return <SessionSummary session={session} lang={lang} note={closed ? (ru ? 'Эта практика была завершена в другом окне или на другом устройстве.' : 'Bu mashq boshqa oynada yoki qurilmada yakunlangan.') : ''} />;
  }
  if (dailyExpired(session)) return <main className="exam-state"><ExpiredDaily session={session} lang={lang} onFinish={finish} /></main>;
  return (
    <SessionPlayer session={session} setSession={setData} user={user} lang={lang} note={limitedNote(state, lang)}
      onResult={showResult} onFinish={finish} onClosed={() => { setClosed(true); reload(); }} />
  );
}

export default function PracticeLayout({ user, lang }) {
  const { sessionId } = useParams();
  return <PracticeSession key={sessionId} sessionId={sessionId} user={user} lang={lang} />;
}
