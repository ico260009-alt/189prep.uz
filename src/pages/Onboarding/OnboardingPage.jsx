// The study goal: exam and subjects, target and date, time. A new student answers it in three
// short steps, each saved on "next"; ?edit=1 (or a goal that was already set up or skipped) shows
// the same questions on one page. Nothing here is required to use the platform.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import Wordmark from '../../components/ui/Wordmark';
import LangSwitch from '../../components/ui/LangSwitch';
import { EmptyState, ErrorState } from '../../components/ui/States';
import StartProblem, { learningErrorText } from '../../components/learning/StartProblem';
import { ExamFields, TargetFields, TimeFields } from '../../components/learning/goals/GoalFields';
import { STEP_FIELDS, changedFields, checkForm, examChoices, goalToForm, resumeStep, stepPayload } from '../../components/learning/goals/goalForm';
import { learningApi } from '../../lib/learningApi';
import { useLearningData, useStartSet } from '../../lib/useLearning';
import { safeInternalPath } from '../../../shared/authValidation.js';
import './Onboarding.css';

const STEPS = [
  { uz: ['Qaysi imtihonga tayyorlanyapsiz?', 'Savollar va maslahatlar shu imtihonga moslanadi.'], ru: ['К какому экзамену вы готовитесь?', 'Под него подберём вопросы и советы.'] },
  { uz: ['Maqsad va imtihon sanasi', 'Qancha yo‘l qolganini ko‘rsatib turamiz.'], ru: ['Цель и дата экзамена', 'Покажем, сколько осталось пройти.'] },
  { uz: ['Tayyorgarlikka qancha vaqt bor?', 'Ozroq, lekin muntazam shug‘ullanish yaxshiroq.'], ru: ['Сколько времени есть на подготовку?', 'Лучше понемногу, зато регулярно.'] },
];
const FIELDS = [ExamFields, TargetFields, TimeFields];

export default function OnboardingPage({ user, lang, setLang, onProfileUpdated }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { data, error, loading, reload } = useLearningData(async () => {
    const [options, goal] = await Promise.all([learningApi.options(), learningApi.goals()]);
    return { exams: examChoices(options, goal), goal };
  }, [user?.id]);
  // Decided once, when the page opens: finishing the steps does not turn them into the edit page.
  const [mode, setMode] = useState(null);
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(false);
  const [saved, setSaved] = useState(null); // the goal as the server has it now
  const body = useRef(null);
  const heading = useRef(null);
  const { start, busy, problem } = useStartSet();
  const ru = lang === 'ru'; const say = (uz, r) => (ru ? r : uz);

  useEffect(() => {
    if (!data || mode) return;
    const edit = params.get('edit') === '1' || data.goal.status !== 'pending';
    setSaved(data.goal);
    setForm(goalToForm(data.goal, { exams: data.exams, edit }));
    setMode(edit ? 'edit' : 'steps');
    // The step is in the address, so the phone's back button goes one step back.
    if (!edit) navigate(`/onboarding?step=${resumeStep(data.goal) + 1}`, { replace: true, state: location.state });
  }, [data, mode, params, navigate, location.state]);

  // The later steps depend on the exam: without one only the first is open.
  const step = saved?.examSystem ? Math.min(Math.max((Number(params.get('step')) || 1) - 1, 0), STEPS.length - 1) : 0;
  useEffect(() => {
    setErrors({}); setFailure(null);
    if (mode === 'steps') { window.scrollTo(0, 0); heading.current?.focus({ preventScroll: true }); }
  }, [step, mode, done]);

  const showErrors = useCallback((found, order) => {
    setErrors(found);
    const field = order.find((f) => found[f]);
    // After the messages are drawn.
    requestAnimationFrame(() => {
      const box = body.current?.querySelector(`[data-field="${field}"]`);
      (box?.querySelector('[data-focus]') || box?.querySelector('input, select'))?.focus();
    });
  }, []);

  async function save(payload, order) {
    const found = checkForm(payload, form);
    if (Object.keys(found).length) { showErrors(found, order); return false; }
    setErrors({}); setFailure(null); setSaving(true);
    try {
      const goal = await learningApi.saveGoals(payload);
      setSaved(goal);
      onProfileUpdated?.({ target_score: goal.targetScore === null ? null : String(goal.targetScore), exam_date: goal.examDate });
      return true;
    } catch (err) {
      if (err.code === 'invalid_goal' && err.data?.fields) showErrors(err.data.fields, order); else setFailure(err);
      return false;
    } finally { setSaving(false); }
  }
  async function next(e) {
    e.preventDefault();
    const last = step === STEPS.length - 1;
    const payload = { ...stepPayload(step, form, saved), ...(last ? { status: 'completed' } : {}) };
    // The last step also completes the goal, which needs the exam of the first.
    if (!await save(last ? { ...stepPayload(0, form, saved), ...payload } : payload, STEP_FIELDS[step])) return;
    if (last) setDone(true); else navigate(`/onboarding?step=${step + 2}`, { state: location.state });
  }
  const back = safeInternalPath(location.state?.from?.pathname || location.state?.from, '/dashboard');
  async function saveAll(e) {
    e.preventDefault();
    const payload = { ...stepPayload(0, form, saved), ...stepPayload(1, form), ...stepPayload(2, form), status: 'completed' };
    if (await save(payload, STEP_FIELDS.flat())) navigate(back, { replace: true });
  }
  async function skip() {
    setSaving(true);
    // Skipping works offline too: the dashboard remembers that the set-up was shown.
    try { await learningApi.saveGoals({ status: 'skipped' }); } catch (err) { console.error('Goal set-up could not be marked as skipped:', err); }
    navigate('/dashboard', { replace: true });
  }

  const shell = (content, aside = null) => (
    <div className="onb">
      <header className="onb__top">
        <Wordmark onClick={() => navigate('/dashboard')} />
        <LangSwitch lang={lang} setLang={setLang} />
      </header>
      <main className="onb__main">{content}</main>
      {aside}
    </div>
  );
  // Changing an answer takes its message away.
  const change = useCallback((update) => {
    const after = update(form);
    setForm(after);
    setErrors((found) => Object.fromEntries(Object.entries(found).filter(([field]) => !changedFields(form, after).includes(field))));
  }, [form]);
  const fields = useMemo(() => ({ form, setForm: change, errors, exams: data?.exams || [], goal: saved, lang }), [form, change, errors, data, saved, lang]);

  if (error && !data) return shell(
    <ErrorState title={say('Sahifa ochilmadi', 'Страница не открылась')} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={say('Qayta urinish', 'Повторить')} />);
  if (loading && !data) return shell(<Skeleton label={say('Yuklanmoqda…', 'Загрузка…')} />);
  if (!form || !mode) return shell(<Skeleton label={say('Yuklanmoqda…', 'Загрузка…')} />);
  if (data.exams.length === 0) return shell(
    <EmptyState title={say('Hozircha tanlash uchun imtihon yo‘q', 'Пока нет экзаменов для выбора')} body={say('Savollar qo‘shilgach, maqsadni profilda belgilashingiz mumkin.', 'Когда появятся вопросы, цель можно будет указать в профиле.')}
      action={<button type="button" className="btn btn--primary" onClick={() => navigate('/dashboard')}>{say('Bosh sahifa', 'На главную')}</button>} />);

  if (done) return shell(
    <div className="stack stack-lg">
      <div>
        <h1 className="t-page" ref={heading} tabIndex={-1}>{say('Tayyor. Birinchi 10 savolni yechamizmi?', 'Готово. Решим первые 10 вопросов?')}</h1>
        <p className="t-muted onb__lead">{say('Taxminan 12 daqiqa. Javoblaringizga qarab zaif mavzularni topa boshlaymiz.', 'Примерно 12 минут. По вашим ответам начнём находить слабые темы.')}</p>
      </div>
      <StartProblem problem={problem} lang={lang} />
      <div className="onb__actions">
        <button type="button" className="btn btn--primary btn--lg" disabled={!!busy} onClick={() => start('daily')}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}{say('Boshlash', 'Начать')}
        </button>
        <button type="button" className="btn btn--ghost btn--lg" onClick={() => navigate('/dashboard', { replace: true })}>{say('Bosh sahifaga', 'На главную')}</button>
      </div>
    </div>);

  const problemNote = failure && <div className="notice notice--error" role="alert"><p>{say('Saqlanmadi. ', 'Не сохранилось. ')}{learningErrorText(failure, lang)}</p></div>;
  const spinner = saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />;

  if (mode === 'edit') return shell(
    <form ref={body} className="stack stack-xl" noValidate onSubmit={saveAll}>
      <h1 className="t-page">{say('Mening maqsadim', 'Моя цель')}</h1>
      {STEPS.map((s, i) => {
        const Fields = FIELDS[i];
        return <section key={s.uz[0]} aria-label={s[ru ? 'ru' : 'uz'][0]} className={i ? 'onb__part' : undefined}><Fields {...fields} /></section>;
      })}
      {problemNote}
      <div className="onb__actions">
        <button type="submit" className="btn btn--primary btn--lg" disabled={saving}>{spinner}{say('Saqlash', 'Сохранить')}</button>
        <button type="button" className="btn btn--ghost btn--lg" onClick={() => navigate(back, { replace: true })}>{say('Bekor qilish', 'Отмена')}</button>
      </div>
    </form>);

  const Fields = FIELDS[step];
  const [title, lead] = STEPS[step][ru ? 'ru' : 'uz'];
  return shell(
    <form ref={body} className="stack stack-lg" noValidate onSubmit={next}>
      <div className="onb__progress">
        <p className="t-small t-muted">{say(`${step + 1}-qadam, jami 3 ta`, `Шаг ${step + 1} из 3`)}</p>
        <div className="meter" aria-hidden="true"><span style={{ '--v': (step + 1) / STEPS.length }} /></div>
      </div>
      <div>
        <h1 className="t-page" ref={heading} tabIndex={-1}>{title}</h1>
        <p className="t-muted onb__lead">{lead}</p>
      </div>
      <Fields {...fields} />
      {problemNote}
      <div className="onb__actions">
        <button type="submit" className="btn btn--primary btn--lg" disabled={saving}>{spinner}{step === STEPS.length - 1 ? say('Tayyor', 'Готово') : say('Keyingisi', 'Далее')}</button>
        {step > 0 && <button type="button" className="btn btn--lg" disabled={saving} onClick={() => navigate(`/onboarding?step=${step}`, { state: location.state })}>{say('Orqaga', 'Назад')}</button>}
        <button type="button" className="btn btn--ghost btn--lg onb__skip" disabled={saving} onClick={skip}>{say('Keyinroq', 'Позже')}</button>
      </div>
    </form>);
}

function Skeleton({ label }) {
  return (
    <div className="stack stack-lg" role="status" aria-label={label}>
      <div className="skeleton onb__sk-title" />
      <div className="picks"><div className="skeleton onb__sk-pick" /><div className="skeleton onb__sk-pick" /><div className="skeleton onb__sk-pick" /></div>
      <div className="skeleton onb__sk-title" />
    </div>
  );
}
