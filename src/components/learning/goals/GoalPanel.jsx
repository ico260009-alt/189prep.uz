// The goal on the dashboard: exam, target, time left and how far the last result is from the
// target. Without a goal: a quiet invitation that can be put off for good.
// exams: completed exams, newest first (null while loading); lastExam: from GET /summary.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EXAM_SYSTEMS, examSystemLabel, subjectLabel } from '../../../../shared/learning.js';
import { learningApi } from '../../../lib/learningApi';
import { goalDateText, resultOnGoalScale, scoreText, timeLeftText } from './goalForm.js';
import { plural } from '../practice/text.js';
import './goals.css';

const FROM = { from: '/dashboard' };

export default function GoalPanel({ goal, lastExam, exams, lang, onSkipped }) {
  const [saving, setSaving] = useState(false);
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  if (!goal) return null;

  if (!goal.examSystem) {
    if (goal.status === 'skipped') return <p className="t-small"><Link className="link" to="/onboarding?edit=1" state={FROM}>{t('Imtihon va maqsadni belgilash', 'Указать экзамен и цель')}</Link></p>;
    const later = async () => {
      setSaving(true);
      try { onSkipped?.(await learningApi.saveGoals({ status: 'skipped' })); } catch (err) { console.error('Goal invitation could not be put off:', err); setSaving(false); }
    };
    return (
      <section className="panel stack stack-sm" aria-labelledby="goal-title">
        <h2 id="goal-title" className="t-title">{t('Maqsadingiz bormi?', 'Есть цель?')}</h2>
        <p className="t-small t-muted">{t('Imtihon, fanlar va ballni belgilasangiz, savollar shunga moslanadi. Bir daqiqa yetadi.', 'Укажите экзамен, предметы и балл, и вопросы подстроятся под них. Займёт минуту.')}</p>
        <div className="cluster">
          <Link className="btn" to="/onboarding" state={FROM}>{t('Belgilash', 'Указать')}</Link>
          <button type="button" className="btn btn--ghost" disabled={saving} onClick={later}>{t('Keyinroq', 'Позже')}</button>
        </div>
      </section>
    );
  }

  const max = EXAM_SYSTEMS[goal.examSystem]?.max; const unit = EXAM_SYSTEMS[goal.examSystem]?.unit || '';
  const last = resultOnGoalScale(lastExam, goal);
  const all = (exams || []).map((e) => resultOnGoalScale(e, goal)).filter(Boolean);
  const best = all.length > 1 ? all.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  const gap = last && goal.targetScore ? Math.round((goal.targetScore - last.score) * 10) / 10 : null;
  const left = timeLeftText(goal, lang); const about = (r) => (r.estimate ? t('taxminan ', 'примерно ') : '');
  const edit = (label) => <Link className="link" to="/onboarding?edit=1" state={FROM}>{label}</Link>;
  return (
    <section className="panel stack stack-sm" aria-labelledby="goal-title">
      <div className="cluster-between">
        <h2 id="goal-title" className="t-title">{t('Maqsad', 'Цель')}: {examSystemLabel(goal.examSystem, lang)}</h2>
        <span className="t-small">{edit(t('O‘zgartirish', 'Изменить'))}</span>
      </div>
      <p className="t-small t-muted">{goal.subjects.map((s) => subjectLabel(s, lang)).join(', ')}</p>
      <dl className="goal-facts">
        <div><dt>{t('Imtihongacha', 'До экзамена')}</dt><dd title={goalDateText(goal, lang) || undefined}>{left || edit(t('Sanani kiritish', 'Указать дату'))}</dd></div>
        <div><dt>{t('Maqsad ball', 'Целевой балл')}</dt><dd>{goal.targetScore ? `${scoreText(goal.targetScore)}${unit}` : edit(t('Belgilash', 'Указать'))}</dd></div>
        {last && <div><dt>{t('Oxirgi natija', 'Последний результат')}</dt><dd>{about(last)}{scoreText(last.score)}{unit}<span className="t-muted"> / {max}</span></dd></div>}
        {best && <div><dt>{t('Eng yaxshi natija', 'Лучший результат')}</dt><dd>{about(best)}{scoreText(best.score)}{unit}</dd></div>}
      </dl>
      {gap !== null && (
        <>
          <div className="meter" aria-hidden="true"><span style={{ '--v': Math.min(Math.max(last.score / goal.targetScore, 0), 1) }} /></div>
          <p className="t-small">{gap > 0
            ? t(`Oxirgi natijadan maqsadgacha ${about(last)}${scoreText(gap)}${unit || ' ball'}.`, `От последнего результата до цели ${about(last)}${scoreText(gap)}${unit || ` ${Number.isInteger(gap) ? plural(gap, 'балл', 'балла', 'баллов') : 'балла'}`}.`)
            : t('Oxirgi natijangiz maqsadga yetdi.', 'Последний результат достиг цели.')}</p>
        </>
      )}
    </section>
  );
}
