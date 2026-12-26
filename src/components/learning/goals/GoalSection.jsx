// The study goal on the profile page: what is set, and the way to change it.
import { Link } from 'react-router-dom';
import { EXAM_SYSTEMS, examSystemLabel, goalSubjects, subjectLabel } from '../../../../shared/learning.js';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData } from '../../../lib/useLearning';
import { ErrorState } from '../../ui/States';
import { learningErrorText } from '../StartProblem';
import { WEEKDAYS, goalDateText, scoreText, timeLeftText } from './goalForm.js';
import './goals.css';

export default function GoalSection({ lang }) {
  const { data: goal, error, loading, reload } = useLearningData(() => learningApi.goals());
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  const none = <span className="t-muted">{t('Belgilanmagan', 'Не указано')}</span>;
  const link = (label) => <Link className="btn" to="/onboarding?edit=1" state={{ from: '/profile' }}>{label}</Link>;
  let content;
  if (goal?.examSystem) {
    const main = goal.subjects; const always = goalSubjects(goal).filter((s) => !main.includes(s));
    const names = (list) => list.map((s) => subjectLabel(s, lang)).join(', ');
    const date = goalDateText(goal, lang); const left = timeLeftText(goal, lang);
    content = (
      <dl className="kv goal-kv">
        <dt>{t('Imtihon', 'Экзамен')}</dt><dd>{examSystemLabel(goal.examSystem, lang)}</dd>
        <dt>{EXAM_SYSTEMS[goal.examSystem]?.pair ? t('Asosiy fanlar', 'Профильные предметы') : t('Fanlar', 'Предметы')}</dt><dd>{names(main) || none}</dd>
        {always.length > 0 && <><dt>{t('Majburiy fanlar', 'Обязательные предметы')}</dt><dd>{names(always)}</dd></>}
        <dt>{t('Maqsad ball', 'Целевой балл')}</dt><dd>{goal.targetScore ? `${scoreText(goal.targetScore)}${EXAM_SYSTEMS[goal.examSystem]?.unit || ''}` : none}</dd>
        <dt>{t('Imtihon sanasi', 'Дата экзамена')}</dt><dd>{date ? <>{date}<span className="t-muted"> ({left.toLowerCase()})</span></> : none}</dd>
        <dt>{t('Kuniga', 'В день')}</dt><dd>{goal.minutesPerDay ? t(`${goal.minutesPerDay} daqiqa`, `${goal.minutesPerDay} мин.`) : none}</dd>
        <dt>{t('Kunlar', 'Дни')}</dt><dd>{goal.studyDays.length ? goal.studyDays.map((d) => WEEKDAYS[ru ? 'ru' : 'uz'][d - 1]).join(', ') : none}</dd>
      </dl>
    );
  } else if (goal) content = <p className="t-small t-muted">{t('Imtihon va fanlarni belgilasangiz, kunlik savollar va maslahatlar shunga moslanadi.', 'Укажите экзамен и предметы, и ежедневные вопросы и советы подстроятся под них.')}</p>;
  return (
    <section className="panel stack" aria-labelledby="profile-goal">
      <div className="cluster-between">
        <h2 id="profile-goal" className="t-title t-strong">{t('Mening maqsadim', 'Моя цель')}</h2>
        {goal && link(goal.examSystem ? t('O‘zgartirish', 'Изменить') : t('Belgilash', 'Указать'))}
      </div>
      {content || (error && !loading
        ? <ErrorState title={t('Maqsad yuklanmadi', 'Не удалось загрузить цель')} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={t('Qayta urinish', 'Повторить')} />
        : <div className="skeleton goal-sk" role="status" aria-label={t('Yuklanmoqda…', 'Загрузка…')} />)}
    </section>
  );
}
