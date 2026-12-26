// "Shaxsiy reja": today's tasks, the week, what changed and why, and what the student can adjust.
// Data: GET /api/learning/plan. With Pro it is the whole plan; a free account gets today's one
// task and nothing else of a plan, so nothing here is hidden by the browser alone.
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { EmptyState, ErrorState, PageHead } from '../../../components/ui/States';
import StartProblem, { learningErrorText } from '../../../components/learning/StartProblem';
import TaskRow from '../../../components/learning/plan/TaskRow';
import WeekStrip from '../../../components/learning/plan/WeekStrip';
import { dateText, dayName, daysText, examText, minutesText, reasonText, taskSize, taskStart, taskTitle, weekdayShort } from '../../../components/learning/plan/planText';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { subjectLabel, topicLabel } from '../../../../shared/learning.js';
import '../../../components/learning/plan/plan.css';

const EDIT_GOAL = '/onboarding?edit=1';
const SHOWN_DONE = 4;

export default function PlanView({ lang, user, onStartExam }) {
  const ru = lang === 'ru'; const t = (uz, r) => (ru ? r : uz);
  const { data, error, loading, reload, setData } = useLearningData(() => learningApi.plan(), [user?.id]);
  const props = { lang, t, onStartExam };
  const title = t('Shaxsiy reja', 'Личный план');
  if (!data) {
    return (
      <div className="page fade-in plan-page">
        <PageHead title={title} />
        {error && !loading
          ? <ErrorState title={t('Reja yuklanmadi', 'Не удалось загрузить план')} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={t('Qayta urinish', 'Повторить')} />
          : (
            <div className="plan-layout" role="status">
              <span className="visually-hidden">{t('Yuklanmoqda…', 'Загрузка…')}</span>
              <div className="skeleton plan-sk" /><div className="skeleton plan-sk plan-sk--side" />
            </div>
          )}
      </div>
    );
  }
  if (data.status === 'locked') return <Preview {...props} title={title} data={data} />;
  if (data.status === 'none') {
    return (
      <div className="page fade-in plan-page">
        <PageHead title={title} />
        <EmptyState title={t('Reja uchun maqsad kerak', 'Для плана нужна цель')}
          body={t('Imtihon, fanlar va haftalik vaqtingizni belgilang. Reja shu zahoti tuziladi.', 'Укажите экзамен, предметы и время на неделю. План составится сразу.')}
          action={<Link className="btn btn--primary" to={EDIT_GOAL}>{t('Maqsadni belgilash', 'Указать цель')}</Link>} />
      </div>
    );
  }
  return <Plan {...props} title={title} data={data} setData={setData} />;
}

function Plan({ data, setData, title, lang, t, onStartExam }) {
  const navigate = useNavigate();
  const { start, busy: starting, problem, clearProblem } = useStartSet();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(null);
  const [picked, setPicked] = useState(null);
  const [allDone, setAllDone] = useState(false);
  const todayTitle = useRef(null);
  const { day: today, exam, goal, days, week } = data;
  const busy = saving || !!starting;

  const act = async (action, body) => {
    setSaving(true); setFailed(null); clearProblem();
    try { setData(await learningApi.planAction(action, body)); return true; } catch (err) { setFailed(err); return false; } finally { setSaving(false); }
  };
  const onStatus = async (task, status) => {
    // The button that was pressed is gone afterwards: the list's title takes the focus.
    if (await act('task', { taskId: task.id, status })) todayTitle.current?.focus();
  };
  const onStart = (task) => {
    setFailed(null);
    if (task.open) navigate(`/practice/session/${task.open.id}`);
    else if (task.kind === 'mock') onStartExam(task.payload.testId);
    else if (task.kind === 'analysis') navigate(task.payload.sessionId ? `/results/${task.payload.sessionId}` : '/results');
    else start(...taskStart(task, goal.examSystem), task.id);
  };

  const next = days.find((d) => d.day > today && d.tasks.some((x) => x.status === 'pending'));
  const selected = days.find((d) => d.day === picked) || next || days.find((d) => d.day === today);
  const counted = data.today.filter((x) => x.status !== 'skipped');
  const done = counted.filter((x) => x.status === 'completed').length;
  const left = counted.filter((x) => x.status === 'pending').reduce((n, x) => n + x.minutes, 0);
  const first = data.today.find((x) => x.status === 'pending');
  const finished = days.flatMap((d) => d.tasks).filter((x) => x.status === 'completed' && x.day < today).reverse();
  const why = exam.state === 'today' ? '' : reasonText(data.reason, today, lang);
  const invite = { unknown: t('Imtihon sanasini kiritsangiz, reja oxirgi haftalarni takrorlash va mock testga ajratadi.', 'Укажите дату экзамена, и план оставит последние недели на повторение и пробный тест.'),
    passed: t('Imtihon qanday o‘tdi? Yana topshirmoqchi bo‘lsangiz, yangi sanani kiriting: reja qaytadan tuziladi.', 'Как прошёл экзамен? Если будете сдавать ещё раз, укажите новую дату: план составится заново.'),
    month: t('Aniq sanani kiritsangiz, oxirgi kunlar yengilroq rejalanadi.', 'Укажите точную дату, и последние дни перед экзаменом станут легче.') }[exam.state];

  return (
    <div className="page fade-in plan-page">
      <PageHead title={title} lead={examText(data, lang)} />
      {why && <p className="notice" role="status">{why}</p>}
      {invite && (
        <div className="notice plan-note"><p>{invite}</p><Link className="btn" to={EDIT_GOAL}>{t('Sanani kiritish', 'Указать дату')}</Link></div>
      )}

      <div className="plan-layout">
        <div className="stack stack-lg">
          <section className="panel stack" aria-labelledby="plan-today">
            <div className="stack stack-sm">
              <div className="cluster-between">
                <h2 id="plan-today" ref={todayTitle} tabIndex={-1} className="t-title">{t('Bugun', 'Сегодня')}, {dateText(today, lang)}</h2>
                {counted.length > 0 && <span className="t-small"><span className="fig t-strong">{done}/{counted.length}</span> {t('bajarildi', 'сделано')}{left > 0 && <span className="t-muted">, {t(`${minutesText(left, lang)} qoldi`, `осталось ${minutesText(left, lang)}`)}</span>}</span>}
              </div>
              {counted.length > 0 && <span className="meter" aria-hidden="true"><span style={{ '--v': done / counted.length }} /></span>}
            </div>
            {data.today.length > 0 && (
              <ul className="list-plain divided">
                {data.today.map((x) => <TaskRow key={x.id} task={x} lang={lang} primary={x === first} busy={busy} starting={starting === x.id} onStart={onStart} onStatus={onStatus} />)}
              </ul>
            )}
            {!first && <TodayNote {...{ data, next, today, lang, t, done }} />}
            <StartProblem problem={problem || failed} lang={lang} />
          </section>

          <section className="panel stack" aria-labelledby="plan-week">
            <h2 id="plan-week" className="t-title">{t('Kunlar bo‘yicha', 'По дням')}</h2>
            <WeekStrip days={days} today={today} selected={selected.day} onSelect={setPicked} lang={lang} titleId="plan-week" />
            <div className="stack stack-sm">
              <h3 className="t-small t-strong">{dayName(selected.day, today, lang)}, {dateText(selected.day, lang)}{selected.minutes > 0 && <span className="t-muted">, {minutesText(selected.minutes, lang)}</span>}</h3>
              {selected.day === today && selected.tasks.length > 0
                ? <p className="t-small t-muted">{t('Bugungi vazifalar yuqorida.', 'Задания на сегодня выше.')}</p>
                : selected.tasks.length > 0 ? <ul className="list-plain divided">{selected.tasks.map((x) => <TaskRow key={x.id} task={x} lang={lang} compact busy={busy} onStatus={x.day > today && x.kind === 'mock' ? onStatus : undefined} />)}</ul>
                : <p className="t-small t-muted">{selected.kind === 'exam' ? t('Imtihon kuni. Rejada boshqa ish yo‘q.', 'День экзамена. Других дел в плане нет.')
                  : selected.kind === 'rest' ? t('Dam olish kuni.', 'День отдыха.') : t('Bu kunga vazifa yo‘q.', 'На этот день заданий нет.')}</p>}
            </div>
          </section>

          {finished.length > 0 && (
            <section className="panel stack" aria-labelledby="plan-done">
              <h2 id="plan-done" className="t-title">{t('Bajarilgan ishlar', 'Сделано')}</h2>
              <ul className="list-plain divided">
                {(allDone ? finished : finished.slice(0, SHOWN_DONE)).map((x) => (
                  <li key={x.id} className="plan-focus">
                    <div><p className="t-small t-strong">{taskTitle(x, lang)}</p><p className="t-small t-muted">{dayName(x.day, today, lang)}, {dateText(x.day, lang)}, {taskSize(x, lang)}</p></div>
                  </li>
                ))}
              </ul>
              {finished.length > SHOWN_DONE && !allDone && <button type="button" className="btn btn--ghost btn--self" onClick={() => setAllDone(true)}>{t(`Hammasini ko‘rsatish (${finished.length})`, `Показать все (${finished.length})`)}</button>}
            </section>
          )}
        </div>

        <aside className="stack stack-lg">
          <section className="panel stack" aria-labelledby="plan-pace">
            <h2 id="plan-pace" className="t-title">{t('Bu hafta', 'Эта неделя')}</h2>
            <div className="stack stack-sm">
              <p className="t-small">{week.total > 0
                ? <><span className="fig t-strong">{Math.round((week.done / week.total) * 100)}%</span> {t(`bajarildi, ${week.total} tadan ${week.done} ta vazifa`, `сделано, ${week.done} из ${week.total} заданий`)}</>
                : t('Bu haftaga vazifa qolmagan.', 'На этой неделе заданий нет.')}</p>
              {week.total > 0 && <span className="meter" aria-hidden="true"><span style={{ '--v': week.done / week.total }} /></span>}
            </div>
            <dl className="plan-facts divided">
              {exam.daysLeft > 0 && <div><dt>{t('Imtihongacha', 'До экзамена')}</dt><dd>{exam.exact ? '' : t('kamida ', 'не меньше ')}{daysText(exam.daysLeft, lang)}</dd></div>}
              <div><dt>{t('Kuniga', 'В день')}</dt><dd>{minutesText(data.minutes, lang)}</dd></div>
              <div><dt>{t('O‘quv kunlari', 'Дни занятий')}</dt><dd>{data.studyDays.map((n) => weekdayShort(`2024-01-0${n}`, lang)).join(', ')}</dd></div>
            </dl>
            {(data.assumed.minutes || data.assumed.days) && <p className="t-small t-muted">{t('Vaqtingizni ko‘rsatmagansiz, reja shu taxmin bilan tuzildi.', 'Вы не указали время, план составлен с таким предположением.')}</p>}
            <Link className="btn btn--self" to={EDIT_GOAL}>{t('Vaqt, kunlar yoki sanani o‘zgartirish', 'Изменить время, дни или дату')}</Link>
          </section>

          <section className="panel stack" aria-labelledby="plan-focus">
            <div className="stack stack-sm">
              <h2 id="plan-focus" className="t-title">{t('Siz qo‘shgan mavzular', 'Темы, которые вы добавили')}</h2>
              <p className="t-small t-muted">{data.focus.length
                ? t('Bu mavzular rejada ko‘proq uchraydi.', 'Эти темы встречаются в плане чаще.')
                : t('Muhim deb bilgan mavzuni ball xaritasidan qo‘shing: u rejada ko‘proq uchraydi.', 'Добавьте важную для вас тему из карты баллов, и она будет встречаться в плане чаще.')}</p>
            </div>
            {data.focus.length > 0 && (
              <ul className="list-plain divided">
                {data.focus.map((f) => {
                  const name = topicLabel(f.topic, f.label, lang);
                  return (
                    <li key={`${f.subject}|${f.topic}`} className="plan-focus">
                      <div><p className="t-strong">{name}</p><p className="t-small t-muted">{subjectLabel(f.subject, lang)}{f.category === 'strong' && t(', endi kuchli mavzu', ', теперь сильная тема')}</p></div>
                      <button type="button" className="btn btn--icon btn--ghost" disabled={busy} onClick={() => act('focus', { subject: f.subject, topic: f.topic, remove: true })} aria-label={t(`Rejadan olib tashlash: ${name}`, `Убрать из плана: ${name}`)}><X size={16} aria-hidden="true" /></button>
                    </li>
                  );
                })}
              </ul>
            )}
            <Link className="btn btn--self" to="/points">{t('Ball xaritasi', 'Карта баллов')}</Link>
          </section>

          {exam.state !== 'passed' && exam.state !== 'today' && (
            <div className="stack stack-sm">
              <button type="button" className="btn btn--self" disabled={busy} onClick={() => act('rebuild')}>{t('Rejani qayta tuzish', 'Составить план заново')}</button>
              <p className="t-small t-muted">{t('Reja o‘zi moslashib boradi. Bu tugma bajarilmagan vazifalarni bugundan qayta taqsimlaydi.', 'План подстраивается сам. Эта кнопка заново распределит несделанные задания с сегодняшнего дня.')}</p>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

// Why there is nothing (more) to start today, and when it goes on.
function TodayNote({ data, next, today, lang, t, done }) {
  const { state } = data.exam;
  const head = state === 'today' ? t('Bugun mashq yo‘q. Shoshilmang, savollarni diqqat bilan o‘qing.', 'Сегодня без заданий. Не торопитесь и внимательно читайте вопросы.')
    : state === 'passed' ? t('Yangi sana kiritilgach, vazifalar shu yerda chiqadi.', 'Когда вы укажете новую дату, задания появятся здесь.')
      : data.today.length ? (done > 0 ? t('Bugungi reja bajarildi. Yaxshi ish!', 'План на сегодня выполнен. Отличная работа!') : t('Bugungi vazifalar o‘tkazib yuborildi.', 'Задания на сегодня пропущены.'))
        : data.noQuestions ? t('Tanlagan fanlaringiz bo‘yicha hozircha savol yo‘q. Savollar qo‘shilganda reja o‘zi to‘ldiriladi.', 'По выбранным предметам пока нет вопросов. Когда они появятся, план заполнится сам.')
          : data.days.find((d) => d.day === today)?.kind === 'rest' ? t('Bugun dam olish kuni.', 'Сегодня день отдыха.') : t('Bugunga vazifa yo‘q.', 'На сегодня заданий нет.');
  return (
    <div className="stack stack-sm">
      <p>{head}</p>
      {next && <p className="t-small t-muted">{t('Keyingi mashg‘ulot', 'Следующее занятие')}: {dayName(next.day, today, lang).toLowerCase()}, {dateText(next.day, lang)}, {minutesText(next.minutes, lang)}.</p>}
      {state === 'tomorrow' && data.today.length > 0 && <p className="t-small t-muted">{t('Hujjatlaringizni tayyorlab, erta yoting.', 'Подготовьте документы и лягте пораньше.')}</p>}
    </div>
  );
}

function Preview({ data, title, lang, t }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { start, busy, problem } = useStartSet();
  const [task] = data.today;
  const shown = useRef(null);
  useEffect(() => { if (problem) shown.current?.scrollIntoView({ block: 'nearest' }); }, [problem]);
  const gives = [
    t('Har kunga aniq vazifalar: qaysi mavzu, nechta savol, qancha vaqt', 'Задания на каждый день: какая тема, сколько вопросов и времени'),
    t('Kunlik vaqtingiz va dam olish kunlaringizga moslashadi', 'Подстраивается под ваше время и дни отдыха'),
    t('Zaif mavzular ko‘proq, xatolar esa o‘z vaqtida takrorlanadi', 'Слабые темы чаще, а ошибки повторяются вовремя'),
    t('Mock test kunlari va har testdan keyin tahlil', 'Дни пробных тестов и разбор после каждого'),
    t('Kun o‘tkazib yuborsangiz, ishlar yig‘ilib qolmaydi: reja qayta taqsimlanadi', 'Если пропустите день, дела не накопятся: план распределит их заново'),
  ];
  return (
    <div className="page fade-in plan-page">
      <PageHead title={title} lead={data.goalSet && data.exam.state !== 'unknown' ? examText({ exam: data.exam, goal: { examSystem: data.examSystem } }, lang) : t('Bugun bitta muhim ishdan boshlang.', 'Начните сегодня с одного важного дела.')} />
      <div className="plan-layout">
        <section className="panel stack" aria-labelledby="plan-today">
          <h2 id="plan-today" className="t-title">{t('Bugungi eng muhim ish', 'Самое важное на сегодня')}</h2>
          {task ? (
            <ul className="list-plain">
              <TaskRow task={task} lang={lang} primary busy={!!busy} starting={!!busy} onStart={() => start(...taskStart(task, data.goalSet ? data.examSystem : null))} />
            </ul>
          ) : (
            <p>{data.exam.state === 'today' ? t('Imtihon bugun. Omad!', 'Экзамен сегодня. Удачи!') : t('Bugungi ishlar bajarildi. Yangilari ertaga chiqadi.', 'На сегодня всё сделано. Новое появится завтра.')}</p>
          )}
          <div ref={shown} className="plan-problem"><StartProblem problem={problem} lang={lang} /></div>
          {!data.goalSet && (
            <div className="notice plan-note"><p>{t('Imtihon va fanlaringizni belgilasangiz, savollar aynan sizga mos tanlanadi.', 'Укажите экзамен и предметы, и вопросы будут подбираться под вас.')}</p><Link className="btn" to={EDIT_GOAL}>{t('Maqsadni belgilash', 'Указать цель')}</Link></div>
          )}
        </section>
        <section className="panel stack" aria-labelledby="plan-pro">
          <h2 id="plan-pro" className="t-title">{t('Pro bilan to‘liq reja', 'Полный план с Pro')}</h2>
          {data.kept && <p className="t-small">{t('Avvalgi rejangiz va tarixingiz saqlangan. Obunani yangilasangiz, reja bugungi kunga moslanib davom etadi.', 'Ваш прежний план и история сохранены. Продлите подписку, и план продолжится с сегодняшнего дня.')}</p>}
          <ul className="plan-gives">{gives.map((g) => <li key={g}><Check size={16} strokeWidth={2.5} aria-hidden="true" /><span className="t-small">{g}</span></li>)}</ul>
          <button type="button" className="btn btn--self" onClick={() => navigate('/pricing', { state: { from: pathname } })}>{data.kept ? t('Obunani yangilash', 'Продлить подписку') : t('Pro bilan tanishish', 'Посмотреть Pro')}</button>
        </section>
      </div>
    </div>
  );
}
