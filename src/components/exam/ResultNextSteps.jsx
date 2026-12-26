// What to do after an exam: work on its mistakes, practise the weakest topic, see where points
// can be gained, and today's set. Shown between the score and the review of the questions.
import { useNavigate } from 'react-router-dom';
import { CalendarDays, RotateCcw, Target } from 'lucide-react';
import { learningApi } from '../../lib/learningApi';
import { useLearningData, useStartSet } from '../../lib/useLearning';
import { MAX_PRACTICE_COUNT, subjectLabel, topicLabel } from '../../../shared/learning.js';
import StartProblem from '../learning/StartProblem';
import DailyCard from '../learning/practice/DailyCard';

export default function ResultNextSteps({ sessionId, mistakes, lang }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  const { data } = useLearningData(learningApi.summary, [sessionId]);
  const { start, busy, problem } = useStartSet();
  const topic = data?.weak.status === 'ready' ? data.weak.topics.find((t) => t.available > 0) : null;
  const Primary = mistakes > 0 ? 'btn' : 'btn btn--primary';

  return (
    <>
    <section className="panel stack" aria-labelledby="next-title">
      <div>
        <h2 id="next-title" className="t-section">{ru ? 'Что делать дальше' : 'Endi nima qilamiz?'}</h2>
        <p className="t-small t-muted">
          {mistakes > 0
            ? (ru ? 'Ошибки этого экзамена уже добавлены в план повторения.' : 'Bu imtihondagi xatolar takrorlash rejasiga qo‘shildi.')
            : (ru ? 'Ошибок нет. Потренируйтесь на новых вопросах.' : 'Xato yo‘q. Yangi savollar bilan mashq qiling.')}
        </p>
      </div>
      <div className="cluster results__actions">
        {mistakes > 0 && (
          <button type="button" className="btn btn--primary" disabled={!!busy} onClick={() => start('retry', { sessionId })}>
            <RotateCcw size={16} aria-hidden="true" /> {ru ? `Разобрать ошибки (${Math.min(mistakes, MAX_PRACTICE_COUNT)})` : `Xatolarni ishlash (${Math.min(mistakes, MAX_PRACTICE_COUNT)})`}
          </button>
        )}
        {topic ? (
          <button type="button" className={Primary} disabled={!!busy}
            onClick={() => start('practice', { examSystem: topic.examSystem, subject: topic.subject, topics: [topic.topic], count: 10, source: 'results' })}>
            {ru ? `Самая слабая тема: ${topicLabel(topic.topic, topic.label, lang)}` : `Eng zaif mavzu: ${topicLabel(topic.topic, topic.label, lang)}`}
            <span className="visually-hidden"> ({subjectLabel(topic.subject, lang)})</span>
          </button>
        ) : null}
        <button type="button" className="btn btn--ghost" onClick={() => navigate('/points')}>
          <Target size={16} aria-hidden="true" /> {ru ? 'Где добрать баллы' : 'Qayerda ball qo‘shish mumkin'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => navigate('/plan')}>
          <CalendarDays size={16} aria-hidden="true" /> {ru ? 'Личный план' : 'Shaxsiy reja'}
        </button>
      </div>
      <StartProblem problem={problem} lang={lang} />
    </section>
    {data && <DailyCard daily={data.daily} lang={lang} quiet={mistakes > 0 || !!topic} busy={busy === 'daily'} onStart={() => start('daily')} />}
    </>
  );
}
