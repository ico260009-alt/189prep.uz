// The one suggested next action (nextAction of GET /summary) as a line and a button, for the end
// of a practice set.
import { useNavigate } from 'react-router-dom';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { nextStep } from '../goals/nextStep';
import StartProblem from '../StartProblem';
import { estimateMinutes } from './text';

// The daily set has its own card on the dashboard, so nextStep() leaves it out.
function describe(action, options) {
  const ru = options.lang === 'ru';
  if (action.kind === 'daily') return { title: ru ? 'Решите десятку дня' : 'Bugungi 10 ni ishlang', body: ru ? `Примерно ${estimateMinutes(action.total || 10)} мин.` : `Taxminan ${estimateMinutes(action.total || 10)} daqiqa.`, cta: ru ? 'Начать' : 'Boshlash', run: { type: 'start', kind: 'daily' } };
  if (action.kind === 'continue_daily') return { title: ru ? 'Закончите десятку дня' : 'Bugungi 10 ni tugating', body: ru ? `Решено ${action.answered} из ${action.total}.` : `${action.total} tadan ${action.answered} tasi yechildi.`, cta: ru ? 'Продолжить' : 'Davom ettirish', run: { type: 'open', to: `/practice/session/${action.sessionId}` } };
  const step = nextStep(action, options);
  // Exams start from their own page, which has the rules and the start button.
  return step.run?.type === 'exam' ? { ...step, cta: ru ? 'К пробным тестам' : 'Mock testlarga o‘tish', run: { type: 'open', to: '/mocks' } } : step;
}

export default function NextStep({ lang }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  const { data, error } = useLearningData(() => learningApi.summary());
  const { start, busy, problem } = useStartSet();
  if (error) return null; // advice only: the result above is complete without it
  if (!data) return <div className="skeleton next-step__wait" aria-hidden="true" />;
  const step = describe(data.nextAction, { lang, premium: data.premium, examSystem: data.scope.examSystem });
  return (
    <section className="panel next-step" aria-labelledby="next-step-title">
      <div className="stack stack-sm">
        <h2 id="next-step-title" className="t-small t-muted">{ru ? 'Что дальше' : 'Keyingi qadam'}</h2>
        <p className="t-title t-strong">{step.title}</p>
        {step.body && <p className="t-small t-muted">{step.body}</p>}
      </div>
      {step.run && <button type="button" className="btn btn--primary" disabled={!!busy} onClick={() => (step.run.type === 'open' ? navigate(step.run.to) : start(step.run.kind, step.run.body))}>{step.cta}</button>}
      <StartProblem problem={problem} lang={lang} />
    </section>
  );
}
