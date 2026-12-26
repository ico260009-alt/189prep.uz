// Choosing a topic practice: exam, subject, topic, difficulty, number of questions. Every choice
// that is offered has questions in the bank. preset: { examSystem, subject, topic } from the
// screen that sent the student here.
import { useId, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useStartSet } from '../../../lib/useLearning';
import { PRACTICE_COUNTS, PREMIUM_PRACTICE_COUNTS, examSystemLabel, subjectLabel, topicLabel } from '../../../../shared/learning.js';
import StartProblem, { resetText } from '../StartProblem';
import { initialChoice, practiceBody, questionsText } from './text';

const LEVELS = [['easy', 'Oson', 'Лёгкие'], ['medium', 'O‘rtacha', 'Средние'], ['hard', 'Qiyin', 'Сложные']];

function Chips({ label, options, isOn, onPick, help }) {
  const id = useId();
  return (
    <div className="field">
      <span className="label" id={id}>{label}</span>
      <div className="chips" role="group" aria-labelledby={id}>
        {options.map((o) => (
          <button key={o.value} type="button" className="chip" aria-pressed={isOn(o.value)} onClick={() => onPick(o.value)}>
            {o.label}{o.count !== undefined && <span className="fig t-xs">{o.count}</span>}
          </button>
        ))}
      </div>
      {help && <p className="help">{help}</p>}
    </div>
  );
}

export default function TopicPracticeForm({ options, summary, preset, lang }) {
  const ru = lang === 'ru';
  const { premium, usage, topics: bank } = options;
  const { scope, weak } = summary;
  const { pathname } = useLocation();
  const { start, busy, problem, clearProblem } = useStartSet();
  const [choice, setChoice] = useState(() => initialChoice({ bank, scope, preset }));
  const { examSystem, subject, topics, difficulties, count } = choice;
  const set = (patch) => { clearProblem(); setChoice((c) => ({ ...c, ...patch })); };

  const exams = useMemo(() => [...new Set(bank.map((t) => t.examSystem))].filter((x) => x), [bank]);
  const ofExam = bank.filter((t) => t.examSystem === examSystem);
  const subjects = [...new Set(ofExam.map((t) => t.subject))].sort((a, b) => subjectLabel(a, lang).localeCompare(subjectLabel(b, lang)));
  // "All subjects" of the goal's own exam means the subjects of the goal.
  const goalOnly = examSystem === scope.examSystem && scope.subjects.length > 0;
  const inSubject = ofExam.filter((t) => (subject ? t.subject === subject : !goalOnly || scope.subjects.includes(t.subject)));
  const named = inSubject.filter((t) => t.topic);
  const chosen = topics.length && !topics.includes('weak') ? inSubject.filter((t) => topics.includes(t.topic)) : inSubject;
  const levels = LEVELS.map(([value, uz, r]) => ({ value, label: ru ? r : uz, count: chosen.reduce((n, t) => n + t[value], 0) })).filter((l) => l.count > 0);
  const active = difficulties.filter((d) => levels.some((l) => l.value === d));
  const available = chosen.reduce((n, t) => n + (active.length ? active.reduce((m, d) => m + t[d], 0) : t.count), 0);
  const weakReady = premium && !subject && examSystem === scope.examSystem && weak.status === 'ready';

  function pickTopic(value) {
    if (value === '' || value === 'weak') return set({ topics: value ? ['weak'] : [], difficulties: [] });
    if (!premium) return set({ topics: topics.includes(value) ? [] : [value] });
    const rest = topics.filter((t) => t !== 'weak');
    return set({ topics: rest.includes(value) ? rest.filter((t) => t !== value) : [...rest, value] });
  }
  const topicOptions = [
    { value: '', label: ru ? 'Все темы вперемешку' : 'Barcha mavzular aralash' },
    ...(weakReady ? [{ value: 'weak', label: ru ? 'Мои слабые темы' : 'Zaif mavzularim' }] : []),
    ...(subject ? named.map((t) => ({ value: t.topic, label: topicLabel(t.topic, t.label, lang), count: t.count })) : []),
  ];
  const left = usage.practice.remaining;
  const out = !premium && left === 0;

  return (
    <form className="panel stack stack-lg practice-form" onSubmit={(e) => { e.preventDefault(); start('practice', practiceBody({ ...choice, difficulties: active })); }}>
      {exams.length > 1 && (
        <Chips label={ru ? 'Экзамен' : 'Imtihon'} isOn={(v) => v === examSystem} onPick={(v) => set({ examSystem: v, subject: initialChoice({ bank, scope, preset: { examSystem: v } }).subject, topics: [], difficulties: [] })}
          options={exams.map((value) => ({ value, label: examSystemLabel(value, lang) }))} />
      )}
      {subjects.length > 1 && (
        <Chips label={ru ? 'Предмет' : 'Fan'} isOn={(v) => v === subject} onPick={(v) => set({ subject: v, topics: [], difficulties: [] })}
          options={[{ value: '', label: goalOnly ? (ru ? 'Предметы моей цели' : 'Maqsadimdagi fanlar') : (ru ? 'Все предметы' : 'Barcha fanlar') }, ...subjects.map((value) => ({ value, label: subjectLabel(value, lang) }))]} />
      )}
      {topicOptions.length > 1 && (
        <Chips label={ru ? 'Тема' : 'Mavzu'} isOn={(v) => (v === '' ? topics.length === 0 : topics.includes(v))} onPick={pickTopic} options={topicOptions}
          help={topics.includes('weak') ? weak.topics.map((t) => topicLabel(t.topic, t.label, lang)).join(', ') : premium && subject && named.length > 1 ? (ru ? 'Можно выбрать несколько тем.' : 'Bir nechta mavzuni tanlash mumkin.') : undefined} />
      )}
      {levels.length > 1 && !topics.includes('weak') && (
        <Chips label={ru ? 'Сложность' : 'Qiyinlik'} options={levels} isOn={(v) => active.includes(v)}
          onPick={(v) => set({ difficulties: active.includes(v) ? active.filter((d) => d !== v) : [...active, v] })}
          help={ru ? 'Если ничего не выбрать, будут все уровни.' : 'Hech biri tanlanmasa, barcha darajalar aralash bo‘ladi.'} />
      )}
      <Chips label={ru ? 'Сколько вопросов' : 'Savollar soni'} isOn={(v) => v === count} onPick={(v) => set({ count: v })}
        options={(premium ? PREMIUM_PRACTICE_COUNTS : PRACTICE_COUNTS).map((value) => ({ value, label: String(value) }))}
        help={!topics.includes('weak') && available < count ? (ru ? `По этому выбору в базе ${questionsText(available, lang)}.` : `Bu tanlov bo‘yicha bazada ${questionsText(available, lang)} bor.`) : undefined} />

      <div className="stack stack-sm">
        <StartProblem problem={problem} lang={lang} />
        {out && !problem && (
          <p className="notice notice--warning">{ru ? 'Бесплатные вопросы на сегодня закончились.' : 'Bugungi bepul savollar tugadi.'} {resetText(lang)}</p>
        )}
        <div className="cluster cluster-between">
          {!premium && !out && <p className="t-small t-muted">{ru ? `Сегодня осталось бесплатно: ${left} из ${usage.practice.limit}. Обновится в 00:00 по Ташкенту.` : `Bugun ${usage.practice.limit} tadan ${left} ta bepul savol qoldi. Toshkent vaqti bilan 00:00 da yangilanadi.`}</p>}
          {!out && <button type="submit" className="btn btn--primary btn--lg practice-form__go" disabled={!!busy || available === 0}>{busy ? (ru ? 'Собираем…' : 'Tuzilmoqda…') : (ru ? 'Начать практику' : 'Mashqni boshlash')}</button>}
        </div>
        {!premium && (
          <p className="t-small t-muted">
            {ru ? 'С Pro: без дневного лимита, до 50 вопросов сразу, несколько тем вместе и набор из ваших слабых тем. ' : 'Pro bilan: kunlik limitsiz, bir martada 50 tagacha savol, bir nechta mavzu birga va zaif mavzularingizdan to‘plam. '}
            <Link className="link" to="/pricing" state={{ from: pathname }}>{ru ? 'Подробнее' : 'Batafsil'}</Link>
          </p>
        )}
      </div>
    </form>
  );
}
