// oldGoal: the DTM target older versions of this page kept in the browser.
// Results at a glance. The free part of the analytics: everything here is in a free response.
import { Link } from 'react-router-dom';
import { dateText, num, onScaleText, outOf, pct, pointsWord, rightOf, signed } from './format';

export default function OverviewSection({ data, lang, days, oldGoal = 0 }) {
  const ru = lang === 'ru';
  const o = data.overview; const { scale, target } = o;
  const max = outOf(scale); const approx = scale.estimate;
  const Value = ({ v }) => <>{num(v)}{v !== null && scale.unit === 'percent' ? '%' : null}{v !== null && max ? <span className="t-small t-muted"> / {max}</span> : null}</>;
  const stats = [
    ...(o.latest !== null ? [[ru ? 'Последний тест' : 'Oxirgi test', <Value key="l" v={o.latest} />]] : []),
    // One test is its own average and best.
    ...(o.mocks > 1 && o.average !== null ? [[ru ? 'Средний результат' : 'O‘rtacha natija', <Value key="a" v={o.average} />], [ru ? 'Лучший результат' : 'Eng yaxshi natija', <Value key="b" v={o.best} />]] : []),
    [ru ? 'Верно в пробных' : 'Mock testlarda to‘g‘ri', pct(o.accuracy.exam.accuracy)], [ru ? 'Верно в практике' : 'Mashqda to‘g‘ri', pct(o.accuracy.practice.accuracy)],
    [ru ? 'Пробных тестов' : 'Mock testlar', o.mocks], [ru ? 'Наборов практики' : 'Mashqlar', o.practiceSets],
  ];
  return (
    <section className="panel stack" aria-labelledby="an-overview">
      <h2 id="an-overview" className="t-title t-strong">{ru ? 'Коротко' : 'Umumiy natija'} <span className="t-small t-muted">{days ? (ru ? `за ${days} дней` : `oxirgi ${days} kun`) : (ru ? 'за всё время' : 'butun davr')}</span></h2>
      <dl className="an-stats">
        {stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="fig">{value}</dd></div>)}
      </dl>
      {o.change !== null && (
        <p className="t-small">{ru ? 'По сравнению с предыдущим тестом: ' : 'Oldingi testga nisbatan: '}<span className="t-strong">{signed(o.change)}{scale.unit === 'percent' ? (ru ? ' п. п.' : ' foiz') : (ru ? ` ${pointsWord(o.change)}` : ' ball')}</span></p>
      )}
      {approx && o.mocks > 0 && <p className="t-xs t-muted">{ru ? 'Баллы из 75 примерные: официальный балл выставляет только Агентство.' : '75 ballik natijalar taxminiy: rasmiy ballni faqat Agentlik beradi.'}</p>}
      {target && <Target target={target} scale={scale} lang={lang} />}
      {!target && (data.goal.examSystem ?? data.examSystem) === data.examSystem && (
        <p className="t-small t-muted">{oldGoal > 0 && (ru ? `Раньше вы ставили цель ${oldGoal}. ` : `Avval ${oldGoal} ball maqsad qilgansiz. `)}{ru ? 'Укажите цель, и здесь будет видно, сколько до неё осталось. ' : 'Maqsadni belgilang, shunda unga qancha qolgani shu yerda ko‘rinadi. '}<Link className="link" to="/onboarding">{ru ? 'Поставить цель' : 'Maqsad qo‘yish'}</Link></p>
      )}
      {o.scores.length > 0 && (
        <div className="stack stack-sm">
          <h3 className="t-small t-strong">{ru ? 'Последние пробные тесты' : 'Oxirgi mock testlar'}</h3>
          <ul className="list-plain divided an-scores">
            {o.scores.map((s) => (
              <li key={`${s.testId}${s.completedAt}`}>
                <span className="an-scores__name">{s.title}<span className="t-xs t-muted"> {dateText(s.completedAt)}{s.repeat ? (ru ? ', решали раньше' : ', avval ham ishlangan') : ''}</span></span>
                <span className="fig">{num(s.score)}{s.maxScore ? <span className="t-muted"> / {num(s.maxScore)}</span> : null}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(o.accuracy.exam.total > 0 || o.accuracy.practice.total > 0) && (
        <p className="t-xs t-muted">
          {ru ? 'Доля верных считается по первому ответу на каждый вопрос. ' : 'To‘g‘ri javoblar ulushi har bir savolga bergan birinchi javobingiz bo‘yicha hisoblanadi. '}
          {['exam', 'practice'].filter((k) => o.accuracy[k].total > 0).map((k) => `${k === 'exam' ? (ru ? 'Пробные тесты' : 'Mock testlar') : (ru ? 'Практика' : 'Mashq')}: ${rightOf(o.accuracy[k], lang)}.`).join(' ')}
        </p>
      )}
    </section>
  );
}

function Target({ target, scale, lang }) {
  const ru = lang === 'ru';
  if (!target.comparable) return <p className="t-small t-muted">{ru ? `Цель: ${num(target.score)}. Баллы наших тестов нельзя точно перевести в шкалу этого экзамена, поэтому разница не считается.` : `Maqsad: ${num(target.score)}. Bizdagi test ballarini bu imtihon shkalasiga aniq o‘tkazib bo‘lmaydi, shuning uchun farq hisoblanmaydi.`}</p>;
  if (!target.level) return <p className="t-small t-muted">{ru ? `Цель: ${onScaleText(target.score, scale, lang)}. Пройдите пробный тест по предметам цели, чтобы увидеть, сколько до неё осталось.` : `Maqsad: ${onScaleText(target.score, scale, lang)}. Qancha qolganini ko‘rish uchun maqsaddagi fanlardan mock test ishlang.`}</p>;
  const { value, count } = target.level;
  return (
    <div className="stack stack-sm">
      <div className="cluster-between t-small">
        <span className="t-strong">{target.gap > 0 ? (ru ? `До цели примерно ${onScaleText(target.gap, scale, lang)}` : `Maqsadgacha taxminan ${onScaleText(target.gap, scale, lang)}`) : (ru ? 'Вы на уровне своей цели' : 'Siz maqsadingiz darajasidasiz')}</span>
        <span className="t-muted">{ru ? `сейчас ${num(value)}, цель ${num(target.score)}` : `hozir ${num(value)}, maqsad ${num(target.score)}`}</span>
      </div>
      <div className="meter" aria-hidden="true"><span style={{ '--v': Math.min(value / target.score, 1) }} /></div>
      <p className="t-xs t-muted">{ru ? `Нынешний уровень: среднее по последним вариантам, которые вы решали впервые (${count}).` : `Hozirgi daraja: birinchi marta ishlagan oxirgi variantlaringizning o‘rtachasi (${count} ta).`}</p>
    </div>
  );
}
