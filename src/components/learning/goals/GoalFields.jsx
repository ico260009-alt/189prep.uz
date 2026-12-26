// The questions of the study goal in three groups. The first set-up shows them as three steps,
// an edit shows them on one page (pages/Onboarding/OnboardingPage.jsx).
import { EXAM_SYSTEMS, MINUTE_CHOICES, examSystemLabel, subjectLabel, tashkentDay } from '../../../../shared/learning.js';
import { WEEKDAYS, chooseExam, chooseFirst, firstMains, goalErrorText, lastDate, monthChoices, monthText, scoreText, secondMains, weekdayName } from './goalForm.js';
import { plural } from '../practice/text.js';
import './goals.css';

// A native radio or checkbox drawn as a card, so the keyboard and screen readers work as usual.
function Pick({ type = 'radio', name, checked, onChange, title, note, label }) {
  return (
    <label className="pick">
      <input type={type} name={name} checked={checked} onChange={onChange} aria-label={label} />
      <span className="pick__title">{title}</span>
      {note && <span className="pick__note">{note}</span>}
    </label>
  );
}
function Group({ field, legend, help, error, children, className = 'picks' }) {
  return (
    <fieldset className="goal-group" data-field={field} aria-describedby={error ? `${field}-error` : undefined}>
      <legend className="label">{legend}</legend>
      {help && <p className="help goal-group__help">{help}</p>}
      <div className={className}>{children}</div>
      <FieldError field={field} error={error} />
    </fieldset>
  );
}
const FieldError = ({ field, error }) => (error ? <p id={`${field}-error`} className="help help--error" role="alert">{error}</p> : null);

export function ExamFields({ form, setForm, errors, exams, goal, lang }) {
  const ru = lang === 'ru';
  const exam = exams.find((e) => e.system === form.examSystem);
  const message = (f) => errors[f] && goalErrorText(f, errors[f], form.examSystem, lang);
  const [first = '', second = ''] = form.subjects;
  const subject = (s) => subjectLabel(s, lang);
  const compulsory = (EXAM_SYSTEMS[form.examSystem]?.compulsory || []).map(subject).join(', ');
  return (
    <div className="stack stack-lg">
      <Group field="examSystem" legend={ru ? 'Экзамен' : 'Imtihon'} error={message('examSystem')}>
        {exams.map((e) => (
          <Pick key={e.system} name="examSystem" checked={form.examSystem === e.system} title={examSystemLabel(e.system, lang)}
            note={e.mocks ? (ru ? `${e.mocks} ${plural(e.mocks, 'пробный тест', 'пробных теста', 'пробных тестов')}` : `${e.mocks} ta mock test`) : (ru ? 'вопросы для практики' : 'mashq savollari')}
            onChange={() => setForm((f) => chooseExam(f, e, goal))} />
        ))}
      </Group>
      {exam && EXAM_SYSTEMS[exam.system].pair && (
        <div data-field="subjects" className="stack stack-lg">
          <p className="t-small t-muted goal-explain">{ru
            ? `Обязательные предметы (${compulsory}) сдают все, их выбирать не нужно. Выберите два профильных предмета вашего направления.`
            : `Majburiy fanlarni (${compulsory}) hamma topshiradi, ularni tanlash shart emas. Yo‘nalishingizdagi ikkita asosiy fanni tanlang.`}</p>
          <Group field="first" legend={ru ? 'Первый профильный предмет: 3,1 балла за вопрос' : '1-asosiy fan: har bir savol 3,1 ball'}>
            {firstMains(exam).map((s) => <Pick key={s} name="first" checked={first === s} title={subject(s)} onChange={() => setForm((f) => ({ ...f, subjects: chooseFirst(exam, s, second) }))} />)}
          </Group>
          {first && (
            <Group field="second" legend={ru ? 'Второй профильный предмет: 2,1 балла за вопрос' : '2-asosiy fan: har bir savol 2,1 ball'}>
              {secondMains(exam, first).map((s) => <Pick key={s} name="second" checked={second === s} title={subject(s)} onChange={() => setForm((f) => ({ ...f, subjects: [first, s] }))} />)}
            </Group>
          )}
          <FieldError field="subjects" error={message('subjects')} />
        </div>
      )}
      {exam && !EXAM_SYSTEMS[exam.system].pair && (
        <Group field="subjects" legend={ru ? 'Предметы, к которым вы готовитесь' : 'Tayyorlanayotgan fanlaringiz'} error={message('subjects')}>
          {exam.subjects.map((s) => (
            <Pick key={s} type="checkbox" name="subjects" checked={form.subjects.includes(s)} title={subject(s)}
              onChange={() => setForm((f) => ({ ...f, subjects: f.subjects.includes(s) ? f.subjects.filter((x) => x !== s) : [...f.subjects, s] }))} />
          ))}
        </Group>
      )}
    </div>
  );
}

export function TargetFields({ form, setForm, errors, goal, lang }) {
  const ru = lang === 'ru'; const today = tashkentDay();
  const s = EXAM_SYSTEMS[form.examSystem];
  const message = (f) => errors[f] && goalErrorText(f, errors[f], form.examSystem, lang);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const kind = (value, title) => <Pick name="examDateKind" checked={form.examDateKind === value} title={title} onChange={() => setForm((f) => ({ ...f, examDateKind: value }))} />;
  if (!s) return null;
  const range = `${s.min}–${s.max}${s.unit || ''}`;
  return (
    <div className="stack stack-lg">
      <div className="field" data-field="targetScore">
        <label className="label" htmlFor="goal-target">{ru ? `Целевой балл (${examSystemLabel(form.examSystem, lang)}, ${range})` : `Maqsad ball (${examSystemLabel(form.examSystem, lang)}, ${range})`}</label>
        <div className="stack stack-sm">
          <input id="goal-target" className="input goal-score" inputMode="decimal" autoComplete="off" maxLength={7} value={form.targetScore} onChange={set('targetScore')}
            aria-invalid={!!errors.targetScore} aria-describedby={`goal-target-help${errors.targetScore ? ' targetScore-error' : ''}`} />
          <div className="cluster goal-quicks">
            {s.suggestions.map((n) => (
              <button key={n} type="button" className="goal-quick" aria-pressed={form.targetScore === scoreText(n)} onClick={() => setForm((f) => ({ ...f, targetScore: scoreText(n) }))}>{scoreText(n)}{s.unit || ''}</button>
            ))}
          </div>
        </div>
        <FieldError field="targetScore" error={message('targetScore')} />
        <p id="goal-target-help" className="help">{ru ? 'Если пока не решили, оставьте пустым.' : 'Hali aniqlamagan bo‘lsangiz, bo‘sh qoldiring.'}</p>
      </div>
      <div className="field" data-field="currentLevel">
        <label className="label" htmlFor="goal-level">{ru ? 'Ваш балл сейчас (необязательно)' : 'Hozirgi ballingiz (ixtiyoriy)'}</label>
        <input id="goal-level" className="input goal-score" inputMode="decimal" autoComplete="off" maxLength={7} value={form.currentLevel} onChange={set('currentLevel')}
          aria-invalid={!!errors.currentLevel} aria-describedby={`goal-level-help${errors.currentLevel ? ' currentLevel-error' : ''}`} />
        <FieldError field="currentLevel" error={message('currentLevel')} />
        <p id="goal-level-help" className="help">{ru ? 'Например, балл последнего пробного теста.' : 'Masalan, oxirgi sinov testida olgan ballingiz.'}</p>
      </div>
      <Group field="examDate" legend={ru ? 'Когда экзамен?' : 'Imtihon qachon?'} error={message('examDate')} className="stack stack-sm"
        help={form.passedDate ? (ru ? 'Прежняя дата уже прошла. Укажите новую, если знаете.' : 'Oldingi sana o‘tib ketgan. Bilsangiz, yangisini kiriting.') : null}>
        <div className="picks picks--three">
          {kind('exact', ru ? 'Знаю дату' : 'Sanani bilaman')}
          {kind('approximate', ru ? 'Знаю месяц' : 'Oyini bilaman')}
          {kind('unknown', ru ? 'Пока не знаю' : 'Hali bilmayman')}
        </div>
        {form.examDateKind === 'exact' && (
          <input type="date" className="input goal-date" data-focus aria-label={ru ? 'Дата экзамена' : 'Imtihon sanasi'} min={today} max={lastDate(today)} value={form.examDate} onChange={set('examDate')} aria-invalid={!!errors.examDate} />
        )}
        {form.examDateKind === 'approximate' && (
          <select className="select goal-date" data-focus aria-label={ru ? 'Месяц экзамена' : 'Imtihon oyi'} value={form.examPeriod} onChange={set('examPeriod')} aria-invalid={!!errors.examDate}>
            <option value="">{ru ? 'Выберите месяц' : 'Oyni tanlang'}</option>
            {monthChoices(today, goal?.examPeriod).map((m) => <option key={m} value={m}>{monthText(m, lang)}</option>)}
          </select>
        )}
        {form.examDateKind === 'unknown' && <p className="help">{ru ? 'Ничего страшного: дату можно указать позже.' : 'Hechqisi yo‘q: sanani keyin kiritsangiz ham bo‘ladi.'}</p>}
      </Group>
    </div>
  );
}

export function TimeFields({ form, setForm, errors, lang }) {
  const ru = lang === 'ru';
  const message = (f) => errors[f] && goalErrorText(f, errors[f], form.examSystem, lang);
  const last = MINUTE_CHOICES[MINUTE_CHOICES.length - 1];
  const chosen = (n) => (n === last ? form.minutesPerDay >= n : form.minutesPerDay === n);
  const count = form.studyDays.length;
  return (
    <div className="stack stack-lg">
      <Group field="minutesPerDay" legend={ru ? 'Сколько минут в день вы готовы заниматься?' : 'Kuniga necha daqiqa tayyorlana olasiz?'} error={message('minutesPerDay')} className="picks picks--short">
        {MINUTE_CHOICES.map((n) => <Pick key={n} name="minutes" checked={chosen(n)} title={n === last ? `${n}+` : String(n)} label={ru ? `${n} минут${n === last ? ' и больше' : ''}` : `${n} daqiqa${n === last ? ' va undan ko‘p' : ''}`} onChange={() => setForm((f) => ({ ...f, minutesPerDay: n }))} />)}
      </Group>
      <Group field="studyDays" legend={ru ? 'В какие дни?' : 'Qaysi kunlari?'} error={message('studyDays')} className="picks picks--days">
        {WEEKDAYS[ru ? 'ru' : 'uz'].map((name, i) => (
          <Pick key={name} type="checkbox" name="days" checked={form.studyDays.includes(i + 1)} title={name} label={weekdayName(i + 1, lang)}
            onChange={() => setForm((f) => ({ ...f, studyDays: f.studyDays.includes(i + 1) ? f.studyDays.filter((d) => d !== i + 1) : [...f.studyDays, i + 1].sort() }))} />
        ))}
      </Group>
      {count > 0 && <p className="t-small t-muted" aria-live="polite">{ru ? `${count} ${plural(count, 'день', 'дня', 'дней')} в неделю` : `Haftasiga ${count} kun`}</p>}
    </div>
  );
}
