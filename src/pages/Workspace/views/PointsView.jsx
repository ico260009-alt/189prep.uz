// "Ball xaritasi" (/points): where the student can gain most points in the exam of the goal. All
// figures are estimates and say what they rest on (lib/learning/points.js). A free account gets
// the one best step.
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Loader2 } from 'lucide-react';
import { learningApi } from '../../../lib/learningApi';
import { useLearningData, useStartSet } from '../../../lib/useLearning';
import { EmptyState, ErrorState } from '../../../components/ui/States';
import StartProblem, { learningErrorText } from '../../../components/learning/StartProblem';
import AnalyticsTabs from '../../../components/learning/analytics/AnalyticsTabs';
import { CATEGORY, answersText, daysText, mocksText, nameOf, num, onScaleText, outOf, pct, rightOf } from '../../../components/learning/analytics/format';
import { plural, questionsText } from '../../../components/learning/practice/text';
import { examSystemLabel, subjectLabel } from '../../../../shared/learning.js';

const EFFORT = {
  quick: ['Tezroq natija', 'Быстрый результат'], greater: ['Ko‘proq mehnat', 'Нужно больше работы'], keep: ['Mustahkamlash', 'Закрепление'],
};
const EFFORT_SHORT = { quick: ['Tezroq', 'Быстрее'], greater: ['Ko‘proq mehnat', 'Больше работы'] };
const EFFORT_WHY = {
  quick: ['Asoslarini bilasiz, kamchiliklarni yopish qoldi.', 'Основу вы знаете, осталось закрыть пробелы.'], greater: ['Mavzuni boshidan o‘rganish kerak bo‘lishi mumkin.', 'Возможно, тему придётся разобрать с начала.'],
  keep: ['Yaxshi bilasiz, shuning uchun qo‘shimcha imkoniyat kam.', 'Вы знаете её хорошо, поэтому прибавить можно немного.'],
};
const SHOWN = 8;
const keyOf = (t) => `${t.subject}|${t.topic || ''}`;
const practice = (t) => ({ examSystem: t.examSystem, subject: t.subject, ...(t.topic ? { topics: [t.topic] } : {}), count: 10, source: 'points' });
const gainText = (gain, scale, lang) => `+${onScaleText(gain, scale, lang)}`;

export default function PointsView({ lang }) {
  const ru = lang === 'ru';
  const navigate = useNavigate(); const { pathname } = useLocation();
  const { data, error, loading, reload } = useLearningData(() => learningApi.points());
  const set = useStartSet();
  const page = (children) => (
    <div className="page fade-in an-page">
      <AnalyticsTabs active="points" lang={lang} />
      <header className="page-head">
        <div>
          <h1 className="t-page">{ru ? 'Карта баллов' : 'Ball xaritasi'}</h1>
          <p>{ru ? 'Какие темы могут прибавить больше всего баллов. Все цифры примерные.' : 'Qaysi mavzular eng ko‘p ball qo‘shishi mumkin. Barcha raqamlar taxminiy.'}{data?.examSystem ? ` ${ru ? 'Экзамен' : 'Imtihon'}: ${examSystemLabel(data.examSystem, lang)}.` : ''}</p>
        </div>
      </header>
      {children}
    </div>
  );
  if (!data && loading) return page(<div className="stack stack-lg" role="status" aria-label={ru ? 'Загрузка' : 'Yuklanmoqda'}><div className="skeleton" style={{ height: 160 }} /><div className="skeleton" style={{ height: 360 }} /></div>);
  if (!data) return page(<ErrorState title={ru ? 'Не удалось загрузить карту баллов' : 'Ball xaritasini yuklab bo‘lmadi'} body={learningErrorText(error, lang)} onRetry={reload} retryLabel={ru ? 'Повторить' : 'Qayta urinish'} />);

  const goalInvite = !data.scope.fromGoal && (
    <p className="notice"><span>{ru ? 'Цель не задана, поэтому карта построена по вашим последним ответам. ' : 'Maqsad qo‘yilmagan, shuning uchun xarita oxirgi javoblaringizga qarab tuzildi. '}<Link className="link" to="/onboarding">{ru ? 'Укажите экзамен, предметы и дату' : 'Imtihon, fanlar va sanani kiriting'}</Link></span></p>
  );

  if (data.status === 'no_papers') {
    return page(<>{goalInvite}<EmptyState title={ru ? 'Для этого экзамена карты пока нет' : 'Bu imtihon uchun xarita hozircha yo‘q'} body={ru ? 'У нас нет опубликованных вариантов по вашим предметам, а без них нельзя узнать, как часто встречается тема.' : 'Fanlaringiz bo‘yicha e’lon qilingan variant yo‘q. Ularsiz mavzu qanchalik ko‘p uchrashini bilib bo‘lmaydi.'} action={<button type="button" className="btn" onClick={() => navigate('/onboarding')}>{ru ? 'Изменить цель' : 'Maqsadni o‘zgartirish'}</button>} /></>);
  }
  if (!data.premium) return page(<div className="stack stack-lg">{goalInvite}<TopStep data={data} lang={lang} set={set} />
    <section className="stack stack-sm locked" aria-labelledby="pt-pro">
      <h2 id="pt-pro" className="t-title t-strong">{ru ? 'Что показывает полная карта' : 'To‘liq xarita nimani ko‘rsatadi'}</h2>
      <p className="t-muted">{ru ? 'Все темы по порядку, сколько каждая может дать, быстрые шаги и темы, где нужно больше работы, разницу с целью. Входит в Pro.' : 'Barcha mavzular tartib bilan, har biri qancha ball berishi mumkinligi, tez natija beradigan va ko‘proq mehnat talab qiladigan mavzular, maqsadgacha farq. Pro obunaga kiradi.'}</p>
      <p><button type="button" className="link" onClick={() => navigate('/pricing', { state: { from: pathname } })}>{ru ? 'Посмотреть Pro' : 'Pro bilan tanishish'}</button></p>
    </section></div>);
  return page(<FullMap data={data} lang={lang} set={set} goalInvite={goalInvite} />);
}

function NotYet({ lang, set, minSample, status }) {
  const ru = lang === 'ru';
  if (status === 'exam_day') {
    return (
      <section className="panel stack stack-sm" aria-labelledby="pt-none">
        <h2 id="pt-none" className="t-title t-strong">{ru ? 'Экзамен уже сегодня' : 'Imtihon bugun'}</h2>
        <p className="t-muted">{ru ? 'Новых баллов за один день уже не набрать, поэтому карта сегодня пуста. Удачи!' : 'Bir kunda yangi ball qo‘shib bo‘lmaydi, shuning uchun bugun xarita bo‘sh. Omad!'}</p>
        <div className="cluster"><Link className="btn" to="/onboarding?edit=1">{ru ? 'Изменить дату экзамена' : 'Imtihon sanasini o‘zgartirish'}</Link></div>
      </section>
    );
  }
  return (
    <section className="panel stack stack-sm" aria-labelledby="pt-none">
      <h2 id="pt-none" className="t-title t-strong">{ru ? 'Пока мало ответов' : 'Hali javoblar yetarli emas'}</h2>
      <p className="t-muted">{ru ? `Чтобы оценить тему, нужно не меньше ${minSample} ответов по ней. Начните с короткой проверки или пробного теста.` : `Mavzuni baholash uchun undan kamida ${minSample} ta javob kerak. Qisqa sinovdan yoki mock testdan boshlang.`}</p>
      <StartProblem problem={set.problem} lang={lang} />
      <div className="cluster">
        <button type="button" className="btn btn--primary" disabled={set.busy !== null} onClick={() => set.start('practice', { count: 10, source: 'diagnostic' }, 'diagnostic')}>{set.busy === 'diagnostic' && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? 'Короткая проверка: 10 вопросов' : 'Qisqa sinov: 10 ta savol'}</button>
        <Link className="btn btn--ghost" to="/mocks">{ru ? 'Пробные тесты' : 'Mock testlar'}</Link>
      </div>
    </section>
  );
}

// Free: the best step and nothing else.
function TopStep({ data, lang, set }) {
  const ru = lang === 'ru'; const t = data.top;
  if (!t) return <NotYet lang={lang} set={set} minSample={data.minSample} status={data.status} />;
  return (
    <section className="panel stack" aria-labelledby="pt-top">
      <h2 id="pt-top" className="t-title t-strong">{ru ? 'С чего начать' : 'Nimadan boshlash kerak'}</h2>
      <div className="stack stack-sm">
        <p className="t-title">{nameOf(t, lang)}{t.topic && <span className="t-small t-muted"> {subjectLabel(t.subject, lang)}</span>}</p>
        <p><span className="pt-top__gain">{gainText(t.gain, data.scale, lang)}</span> <span className="t-small t-muted">{ru ? 'примерно' : 'taxminan'}</span></p>
        <p className="t-small t-muted">{ru ? `Верно ${t.correct} из ${t.total}` : rightOf(t, lang)}. {ru ? 'Оценка учитывает, как часто тема встречается, сколько стоит вопрос и сколько вы ещё можете прибавить. Это не обещание.' : 'Taxmin mavzu qanchalik ko‘p uchrashi, savol balli va yana qancha o‘sish mumkinligini hisobga oladi. Bu va’da emas.'}</p>
      </div>
      <StartProblem problem={set.problem} lang={lang} />
      <div className="cluster"><button type="button" className="btn btn--primary" disabled={set.busy !== null || t.available === 0} onClick={() => set.start('practice', practice(t), 'top')}>{set.busy === 'top' && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? 'Решить 10 вопросов' : '10 ta savol yechish'}</button></div>
      {t.available === 0 && <p className="t-small t-muted">{ru ? 'Вопросов для практики по этой теме пока нет.' : 'Bu mavzu bo‘yicha mashq savollari hozircha yo‘q.'}</p>}
    </section>
  );
}

function FullMap({ data, lang, set, goalInvite }) {
  const ru = lang === 'ru';
  const [subject, setSubject] = useState('all'); const [effort, setEffort] = useState('all'); const [open, setOpen] = useState(false);
  const { scale, opportunities: all, bySubject } = data;
  const list = all.filter((o) => (subject === 'all' || o.subject === subject) && (effort === 'all' || o.effort === effort));
  const pick = (set2, value) => { set2(value); setOpen(false); };
  const top = all.length ? Math.max(...all.map((o) => o.gain)) : 0;
  const first = data.order.map((k) => all.find((o) => keyOf(o) === keyOf(k)));
  // Certificates of several subjects are separate exams: their points are not added up.
  const together = data.examSystem === 'dtm' || bySubject.length === 1;
  const sum = first.reduce((n, o) => n + o.gain, 0);
  return (
    <div className="stack stack-lg">
      {goalInvite}
      <Standing data={data} lang={lang} sum={together && first.length > 1 ? sum : null} count={first.length} />
      <StartProblem problem={set.problem} lang={lang} />
      {all.length === 0 ? <NotYet lang={lang} set={set} minSample={data.minSample} status={data.status} /> : (
        <>
          {/* Otherwise the order is the ranking below. */}
          {data.soon && first.length > 1 && (
            <section className="panel stack" aria-labelledby="pt-order">
              <h2 id="pt-order" className="t-title t-strong">{ru ? 'С чего начать' : 'Nimadan boshlash kerak'}</h2>
              <p className="t-small t-muted">{ru ? 'До экзамена мало времени, поэтому сначала то, что вы уже почти знаете.' : 'Imtihonga oz qoldi, shuning uchun avval deyarli bilgan mavzularingiz.'}</p>
              <ol className="list-plain divided">
                {first.map((o, i) => (
                  <li key={keyOf(o)} className="an-step an-step--short">
                    <div className="an-step__text"><p><span className="t-strong">{i + 1}. {nameOf(o, lang)}</span> <span className="t-small t-muted">{o.topic ? subjectLabel(o.subject, lang) : ''}</span></p><p className="t-small t-muted">{EFFORT[o.effort][ru ? 1 : 0]}, {ru ? 'примерно' : 'taxminan'} {gainText(o.gain, scale, lang)}</p></div>
                    <button type="button" className={`btn ${i === 0 ? 'btn--primary' : ''}`} disabled={set.busy !== null || o.available === 0} onClick={() => set.start('practice', practice(o), `first:${keyOf(o)}`)} aria-label={`${ru ? 'Тренировать' : 'Mashq qilish'}: ${nameOf(o, lang)}`}>{set.busy === `first:${keyOf(o)}` && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? 'Тренировать' : 'Mashq qilish'}</button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          <section className="panel stack" aria-labelledby="pt-all">
            <div className="panel__head an-head">
              <h2 id="pt-all" className="t-title t-strong">{ru ? 'Сколько может прибавить тема' : 'Mavzu qancha ball qo‘shishi mumkin'}</h2>
              {bySubject.length > 1 && (
                <div className="an-filter"><label className="visually-hidden" htmlFor="pt-subject">{ru ? 'Предмет' : 'Fan'}</label>
                  <select id="pt-subject" className="select" value={subject} onChange={(e) => pick(setSubject, e.target.value)}>
                    <option value="all">{ru ? 'Все предметы' : 'Barcha fanlar'}</option>
                    {bySubject.map((s) => <option key={s.subject} value={s.subject}>{subjectLabel(s.subject, lang)}</option>)}
                  </select></div>
              )}
            </div>
            {!data.soon && <p className="t-small t-muted">{ru ? 'Начните сверху: там темы, которые могут прибавить больше всего.' : 'Yuqoridan boshlang: u yerda eng ko‘p ball qo‘shishi mumkin bo‘lgan mavzular turadi.'}</p>}
            <div className="groove pt-effort" role="group" aria-label={ru ? 'Сколько нужно работы' : 'Qancha mehnat kerak'}>
              {['all', 'quick', 'greater'].map((k) => <button key={k} type="button" aria-pressed={effort === k} onClick={() => pick(setEffort, k)}>{k === 'all' ? (ru ? 'Все' : 'Barchasi') : EFFORT_SHORT[k][ru ? 1 : 0]}</button>)}
            </div>
            {list.length === 0 ? <p className="t-muted">{ru ? 'По этому выбору тем с оценкой нет.' : 'Bu tanlov bo‘yicha baholangan mavzu yo‘q.'}</p> : (
              <ol className="list-plain divided">{(open ? list : list.slice(0, SHOWN)).map((o) => <Opportunity key={keyOf(o)} o={o} rank={all.indexOf(o) + 1} lead={!data.soon && o === all[0]} max={top} data={data} lang={lang} set={set} />)}</ol>
            )}
            {list.length > SHOWN && <button type="button" className="btn btn--ghost an-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? (ru ? 'Свернуть' : 'Yig‘ish') : (ru ? `Показать все темы (${list.length})` : `Barcha mavzular (${list.length})`)}</button>}
          </section>
        </>
      )}
      <BySubject data={data} lang={lang} />
      {data.unknown.length > 0 && <Unknown data={data} lang={lang} set={set} />}
      <Assumptions data={data} lang={lang} />
    </div>
  );
}

const Max = ({ scale }) => (scale.unit === 'percent' ? '%' : <span className="t-small t-muted"> / {outOf(scale)}</span>);

function Standing({ data, lang, sum, count }) {
  const ru = lang === 'ru'; const { current, target, gap, scale } = data;
  const basis = current && {
    mocks: ru ? `среднее по последним вариантам, которые вы решали впервые (${current.count})` : `birinchi marta ishlagan oxirgi variantlaringiz o‘rtachasi (${current.count} ta)`,
    answers: ru ? `по вашим ответам (${current.count}), пробного теста по этим предметам пока нет` : `javoblaringiz asosida (${current.count} ta), bu fanlardan mock test hali yo‘q`,
    self: ru ? 'вы указали его сами, проверьте пробным тестом' : 'o‘zingiz kiritgansiz, mock testda tekshirib ko‘ring',
  }[current.basis];
  return (
    <section className="panel stack" aria-labelledby="pt-now">
      <h2 id="pt-now" className="t-title t-strong">{ru ? 'Где вы сейчас' : 'Hozir qayerdasiz'}</h2>
      <dl className="an-stats">
        <div><dt>{ru ? 'Примерный уровень' : 'Taxminiy daraja'}</dt><dd className="fig">{current ? <>{num(current.value)}<Max scale={scale} /></> : '—'}</dd></div>
        <div><dt>{ru ? 'Цель' : 'Maqsad'}</dt><dd className="fig">{num(target)}</dd></div>
        <div><dt>{ru ? 'Осталось' : 'Farq'}</dt><dd className="fig">{num(gap)}{gap !== null && scale.unit === 'percent' ? '%' : ''}</dd></div>
        {data.daysLeft !== null && data.daysLeft >= 0 && <div><dt>{ru ? 'До экзамена' : 'Imtihongacha'}</dt><dd className="fig">{daysText(data.daysLeft, lang)}</dd></div>}
      </dl>
      <p className="t-small t-muted">
        {current ? `${ru ? 'Уровень' : 'Daraja'}: ${basis}.` : (ru ? 'Уровень появится после пробного теста по предметам цели.' : 'Daraja maqsaddagi fanlardan mock test ishlangach chiqadi.')}
        {target !== null && !scale.target && (ru ? ' Баллы теста нельзя точно перевести в шкалу этого экзамена, поэтому разница с целью не считается.' : ' Test ballarini bu imtihon shkalasiga aniq o‘tkazib bo‘lmaydi, shuning uchun maqsadgacha farq hisoblanmaydi.')}
        {target === null && data.scope.fromGoal && <> <Link className="link" to="/onboarding">{ru ? 'Указать целевой балл' : 'Maqsad ballni kiritish'}</Link></>}
      </p>
      {sum !== null && <p>{ru ? `Первые ${count} ${plural(count, 'тема', 'темы', 'тем')} вместе могут прибавить примерно ${gainText(sum, scale, lang)}.` : `Birinchi ${count} ta mavzu birgalikda taxminan ${gainText(sum, scale, lang)} qo‘shishi mumkin.`}</p>}
    </section>
  );
}

// lead: the first step, open from the start.
function Opportunity({ o, rank, lead, max, data, lang, set }) {
  const ru = lang === 'ru'; const i = ru ? 1 : 0;
  const [plan, setPlan] = useState(null); // null | 'busy' | 'done' | an error text
  const name = nameOf(o, lang); const key = `row:${keyOf(o)}`; const wait = set.busy !== null;
  const { scale } = data;
  const addToPlan = async () => {
    setPlan('busy');
    try { await learningApi.planAction('focus', { subject: o.subject, topic: o.topic }); setPlan('done'); }
    catch (err) {
      setPlan({ goal_required: ru ? 'Сначала укажите цель: план строится по ней.' : 'Avval maqsadni kiriting: reja unga qarab tuziladi.', focus_limit: ru ? 'В плане уже максимум выбранных тем. Уберите одну из них на странице плана.' : 'Rejada tanlangan mavzular soni to‘lgan. Reja sahifasida bittasini olib tashlang.' }[err.code] || learningErrorText(err, lang));
    }
  };
  return (
    <li className="pt-row">
      <div className="pt-row__head">
        <span className="pt-row__rank fig">{rank}</span>
        <span className="t-strong">{name}{o.topic ? <span className="t-small t-muted"> {subjectLabel(o.subject, lang)}</span> : <span className="t-small t-muted"> {ru ? 'весь предмет' : 'butun fan'}</span>}</span>
        <span className="pt-row__gain">{gainText(o.gain, scale, lang)}</span>
        <div className="pt-row__body">
          <span className="an-bar" aria-hidden="true"><span style={{ width: `${(o.gain / max) * 100}%` }} /></span>
          <span className="t-small t-muted">{EFFORT[o.effort][i]}, {pct(o.correct / o.total)} {ru ? 'верно' : 'to‘g‘ri'}{o.provisional ? (ru ? ', мало ответов' : ', javoblar kam') : ''}</span>
          <details className="an-details" open={lead}>
            <summary>{ru ? 'Почему и что делать' : 'Nega va nima qilish kerak'}<ChevronDown size={16} aria-hidden="true" /></summary>
            <div className="stack stack-sm pt-row__detail">
              <dl className="kv">
                <dt>{ru ? 'Вопросов в экзамене' : 'Imtihondagi savollar'}</dt><dd>{ru ? `примерно ${num(o.questions)}, всего ${onScaleText(o.worth, scale, lang)}` : `taxminan ${num(o.questions)} ta, jami ${onScaleText(o.worth, scale, lang)}`}</dd>
                <dt>{ru ? 'Ваши ответы' : 'Javoblaringiz'}</dt><dd>{rightOf(o, lang)}</dd>
                <dt>{ru ? 'Уровень' : 'Daraja'}</dt><dd>{CATEGORY[o.category][i]}. {EFFORT_WHY[o.effort][i]}</dd>
                <dt>{ru ? 'Возможный рост' : 'Mumkin bo‘lgan o‘sish'}</dt><dd>{ru ? `доля верных выше примерно на ${num(o.step * 100)} п. п.` : `to‘g‘ri javoblar ulushi taxminan ${num(o.step * 100)} foizga oshishi`}</dd>
              </dl>
              <div className="cluster pt-actions">
                <button type="button" className={`btn ${lead ? 'btn--primary' : ''}`} disabled={wait || o.available === 0} onClick={() => set.start('practice', practice(o), key)}>{set.busy === key && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? 'Решить 10 вопросов' : '10 ta savol yechish'}</button>
                {o.due > 0 && <button type="button" className="btn" disabled={wait} onClick={() => set.start('review', { subject: o.subject, ...(o.topic ? { topic: o.topic } : {}) }, `${key}:r`)}>{set.busy === `${key}:r` && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? `Повторить ошибки (${o.due})` : `Xatolarni takrorlash (${o.due})`}</button>}
                {o.topic && o.category !== 'strong' && plan !== 'done' && <button type="button" className="btn btn--ghost" disabled={plan === 'busy'} onClick={addToPlan}>{plan === 'busy' && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? 'Добавить в план' : 'Rejaga qo‘shish'}</button>}
              </div>
              {o.available === 0 && <p className="t-small t-muted">{ru ? 'Вопросов для практики по этой теме пока нет.' : 'Bu mavzu bo‘yicha mashq savollari hozircha yo‘q.'}</p>}
              <p className="t-small" role="status">{plan === 'done' ? <>{ru ? 'Тема добавлена в план с завтрашнего дня. ' : 'Mavzu ertadan boshlab rejaga qo‘shildi. '}<Link className="link" to="/plan">{ru ? 'Открыть план' : 'Rejani ochish'}</Link></> : plan && plan !== 'busy' ? plan : null}</p>
            </div>
          </details>
        </div>
      </div>
    </li>
  );
}

function BySubject({ data, lang }) {
  const ru = lang === 'ru';
  return (
    <section className="panel stack" aria-labelledby="pt-subjects">
      <h2 id="pt-subjects" className="t-title t-strong">{ru ? 'По предметам' : 'Fanlar bo‘yicha'}</h2>
      <table className="table table--stack">
        <thead><tr><th scope="col">{ru ? 'Предмет' : 'Fan'}</th><th scope="col" className="num">{ru ? 'Вопросов' : 'Savollar'}</th><th scope="col" className="num">{ru ? 'Всего баллов' : 'Jami ball'}</th><th scope="col" className="num">{ru ? 'Верно сейчас' : 'Hozir to‘g‘ri'}</th><th scope="col" className="num">{ru ? 'Можно прибавить' : 'Qo‘shish mumkin'}</th></tr></thead>
        <tbody>{data.bySubject.map((s) => (
          <tr key={s.subject}>
            <td className="t-strong an-row-name">{subjectLabel(s.subject, lang)}</td><td className="num" data-label={ru ? 'Вопросов' : 'Savollar'}>{num(s.questions)}</td>
            <td className="num" data-label={ru ? 'Всего баллов' : 'Jami ball'}>{num(s.worth)}{data.scale.unit === 'percent' ? '%' : ''}</td><td className="num" data-label={ru ? 'Верно сейчас' : 'Hozir to‘g‘ri'}>{pct(s.accuracy)}</td>
            <td className="num" data-label={ru ? 'Можно прибавить' : 'Qo‘shish mumkin'}>{s.gain === null ? <span className="t-muted">{ru ? 'мало данных' : 'ma’lumot kam'}</span> : gainText(s.gain, data.scale, lang)}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

function Unknown({ data, lang, set }) {
  const ru = lang === 'ru';
  return (
    <section className="panel stack" aria-labelledby="pt-unknown">
      <h2 id="pt-unknown" className="t-title t-strong">{ru ? 'Пока нет данных' : 'Hali ma’lumot yo‘q'}</h2>
      <p className="t-small t-muted">{ru ? `По этим темам меньше ${data.minSample} ответов, поэтому оценки нет. Проверьте себя, и они попадут в карту.` : `Bu mavzulardan ${data.minSample} tadan kam javob bor, shuning uchun taxmin yo‘q. O‘zingizni sinab ko‘ring, shunda ular xaritaga qo‘shiladi.`}</p>
      <ul className="list-plain divided">
        {data.unknown.map((u) => {
          const key = `unknown:${keyOf(u)}`; const name = nameOf(u, lang);
          return (
            <li key={key} className="an-step an-step--short">
              <div className="an-step__text"><p><span className="t-strong">{name}</span> {u.topic && <span className="t-small t-muted">{subjectLabel(u.subject, lang)}</span>}</p><p className="t-small t-muted">{ru ? `${answersText(u.total, lang)}, в экзамене примерно ${questionsText(Math.round(u.questions), lang)}` : `${answersText(u.total, lang)}, imtihonda taxminan ${questionsText(Math.round(u.questions), lang)}`}</p></div>
              {u.available > 0 && <button type="button" className="btn" disabled={set.busy !== null} onClick={() => set.start('practice', practice(u), key)} aria-label={`${ru ? 'Проверить себя' : 'O‘zingizni sinang'}: ${name}`}>{set.busy === key && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{ru ? 'Проверить себя' : 'O‘zingizni sinang'}</button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Assumptions({ data, lang }) {
  const ru = lang === 'ru';
  const names = (list) => list.map((s) => subjectLabel(s, lang)).join(', ');
  const text = (a) => ({
    papers: ru ? `Частота тем взята из опубликованных у нас вариантов (${a.count}). В настоящем экзамене она может отличаться.` : `Mavzular qanchalik ko‘p uchrashi bizdagi variantlardan olingan (${a.count} ta). Haqiqiy imtihonda boshqacha bo‘lishi mumkin.`,
    gain: ru ? 'Рост доли верных ответов по теме ограничен 20 процентными пунктами и половиной того, чего вам не хватает до 100%.' : 'Mavzu bo‘yicha o‘sish ko‘pi bilan 20 foiz va 100% gacha qolgan farqning yarmidan oshmaydi deb olingan.',
    sample: ru ? 'Чем меньше у вас ответов по теме, тем осторожнее оценка.' : 'Mavzudan javoblaringiz qancha kam bo‘lsa, taxmin shuncha ehtiyotkor.',
    enough_time: ru ? `До экзамена ${daysText(data.daysLeft ?? 0, lang)}: этого хватает, чтобы оценку не уменьшать.` : `Imtihongacha ${daysText(data.daysLeft ?? 0, lang)}: taxminni kamaytirmaslik uchun yetarli.`,
    little_time: ru ? `До экзамена ${daysText(a.days ?? 0, lang)}, поэтому возможный рост уменьшен.` : `Imtihongacha ${daysText(a.days ?? 0, lang)} qoldi, shuning uchun mumkin bo‘lgan o‘sish kamaytirildi.`,
    no_date: ru ? 'Дата экзамена не указана, поэтому считаем, что времени достаточно.' : 'Imtihon sanasi kiritilmagan, shuning uchun vaqt yetarli deb olindi.',
    past_date: ru ? 'Дата экзамена в цели уже прошла. Обновите её, чтобы оценка учитывала время.' : 'Maqsaddagi imtihon sanasi o‘tib ketgan. Taxmin vaqtni hisobga olishi uchun uni yangilang.',
    block_level: ru ? `По предметам ${names(a.subjects || [])} у вопросов пока мало указанных тем, поэтому оценка дана на весь предмет.` : `${names(a.subjects || [])}: savollarda mavzular yetarli ko‘rsatilmagan, shuning uchun taxmin butun fan bo‘yicha berildi.`,
    untagged: ru ? `У ${a.percent}% вопросов в вариантах тема не указана, они не учтены.` : `Variantlardagi savollarning ${a.percent}% ida mavzu ko‘rsatilmagan, ular hisobga olinmadi.`,
    milliy75: ru ? 'Баллы пересчитаны в шкалу 75 пропорционально. Официальный балл Агентство считает другим методом.' : 'Ballar 75 ballik shkalaga mutanosib o‘tkazilgan. Agentlik rasmiy ballni boshqa usulda hisoblaydi.',
    percent: ru ? 'Показан процент баллов теста, а не официальный балл экзамена.' : 'Imtihonning rasmiy balli emas, test ballining foizi ko‘rsatilgan.',
    pair_from_mock: ru ? `Основные предметы взяты из вашего последнего пробного теста: ${names(a.subjects || [])}.` : `Asosiy fanlar oxirgi mock testingizdan olindi: ${names(a.subjects || [])}.`,
  })[a.code];
  return (
    <section className="stack stack-sm" aria-labelledby="pt-notes">
      <h2 id="pt-notes" className="t-title t-strong">{ru ? 'Как посчитано' : 'Qanday hisoblangan'}</h2>
      <p className="t-small">{ru ? 'Ожидаемое число вопросов по теме умножается на баллы за вопрос и на возможный рост доли верных ответов. Это примерная оценка, а не обещание результата.' : 'Mavzudan kutilayotgan savollar soni savol balliga va to‘g‘ri javoblar ulushining mumkin bo‘lgan o‘sishiga ko‘paytiriladi. Bu taxmin, natija va’dasi emas.'}</p>
      <ul className="pt-notes t-small t-muted">{data.assumptions.map((a) => <li key={a.code}>{text(a)}</li>)}</ul>
      <p className="t-xs t-muted">{ru ? `Учтены первые ответы на вопросы за последние ${daysText(data.windowDays, lang)}${data.current?.basis === 'mocks' ? `, ${mocksText(data.current.count, lang)}` : ''}.` : `Oxirgi ${daysText(data.windowDays, lang)}dagi savollarga birinchi javoblar${data.current?.basis === 'mocks' ? ` va ${mocksText(data.current.count, lang)}` : ''} hisobga olingan.`}</p>
    </section>
  );
}
