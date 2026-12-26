// The top of the student's home page: the greeting on the dark board, with today's main action and
// the score scale laid on it as paper cards (the same board and cards as the sign-in showcase).
// Every figure here comes from GET /api/learning/summary and the completed exams.
import { useEffect, useState } from 'react';
import Odometer from '../../../components/ui/Odometer';
import { daysLeft, goalProgress, scoreText } from '../../../components/learning/goals/goalForm';
import { examSystemLabel } from '../../../../shared/learning.js';

// The big outline numeral behind the cards: days to a fixed exam date, else the DTM maximum.
function numeralFor(goal) {
  const days = daysLeft(goal);
  return days !== null && days > 0 && days < 1000 ? String(days) : '189';
}

export default function DashboardBoard({ title, lead, bell, goal, main, side }) {
  return (
    <section className="dash-board" aria-labelledby="dash-greeting">
      <span className="dash-board__numeral" aria-hidden="true">{numeralFor(goal)}</span>
      <header className="dash-board__head">
        <div className="dash-board__title">
          <h1 id="dash-greeting" className="t-page">{title}</h1>
          {lead && <p className="dash-board__lead">{lead}</p>}
        </div>
        {bell}
      </header>
      {main && (
        <div className={`dash-board__stage${side ? '' : ' dash-board__stage--single'}`}>
          <div className="dash-deal dash-deal--main">{main}</div>
          {side && <div className="dash-deal dash-deal--side">{side}</div>}
        </div>
      )}
    </section>
  );
}

// "0,0" with the shape of the real value, so the digits roll up from zero once on arrival.
const zeroed = (text) => text.replace(/\d/g, '0');
// A label near an end of the ruler is pinned to that end instead of spilling over it.
const edge = (v) => (v < 0.2 ? 'start' : v > 0.8 ? 'end' : 'mid');

export function ScoreScale({ goal, lastExam, exams, lang }) {
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  const { max, unit, last, best, gapText, about } = goalProgress(goal, lastExam, exams, lang);
  const value = last ? scoreText(last.score) : '';
  const [shown, setShown] = useState(() => zeroed(value));
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(id);
  }, [value]);
  if (!last || !max) return null;

  const at = (n) => Math.min(Math.max(n / max, 0), 1);
  const target = goal.targetScore || null;
  const bestAbove = best && best.score > last.score;
  const described = [
    t(`Oxirgi natija ${about(last)}${value}${unit}, ${max} dan`, `Последний результат ${about(last)}${value}${unit} из ${max}`),
    bestAbove && t(`eng yaxshi natija ${scoreText(best.score)}${unit}`, `лучший результат ${scoreText(best.score)}${unit}`),
    target && t(`maqsad ${scoreText(target)}${unit}`, `цель ${scoreText(target)}${unit}`),
  ].filter(Boolean).join(', ');
  const mark = (kind, score, text) => (
    <span className={`dash-scale__mark dash-scale__mark--${kind}`} data-edge={edge(at(score))} style={{ '--at': at(score) }}>
      <span className="dash-scale__tag fig">{text}</span>
    </span>
  );

  return (
    <section className="panel dash-scale" aria-labelledby="dash-scale-title">
      <div className="dash-scale__head">
        <h2 id="dash-scale-title" className="t-title">{t('Oxirgi natija', 'Последний результат')}</h2>
        <span className="t-small t-muted">{examSystemLabel(goal.examSystem, lang)}</span>
      </div>
      <p className="dash-scale__score fig">
        {last.estimate && <span className="dash-scale__about">{t('taxminan', 'примерно')} </span>}
        <Odometer value={shown} />{unit}<span className="dash-scale__of"> / {max}</span>
      </p>
      <div className="dash-scale__row">
        <span className="dash-scale__end fig" aria-hidden="true">0</span>
        <div className="dash-scale__ruler" role="img" aria-label={described}>
          <span className="dash-scale__fill" style={{ '--v': at(last.score) }} />
          {target && mark('target', target, `${t('Maqsad', 'Цель')} ${scoreText(target)}${unit}`)}
          {bestAbove && mark('best', best.score, `${t('Eng yaxshi natija', 'Лучший результат')} ${scoreText(best.score)}${unit}`)}
        </div>
        <span className="dash-scale__end fig" aria-hidden="true">{max}</span>
      </div>
      {best && !bestAbove && <p className="t-small t-strong">{t('Bu eng yaxshi natijangiz.', 'Это ваш лучший результат.')}</p>}
      {gapText && <p className="t-small">{gapText}</p>}
    </section>
  );
}
