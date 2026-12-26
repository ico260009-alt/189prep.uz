// Results over time: mock scores, and the share of right answers in mocks and in practice.
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown } from 'lucide-react';
import Change from './Change';
import { SOURCE, dateText, dayText, num, onScaleText, outOf, pct, signed, token } from './format';

const MONTHS = { uz: ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'], ru: ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'] };

function Tip({ active, payload, render }) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tip t-small">{render(payload[0].payload)}</div>;
}

export default function TrendSection({ data, lang, days }) {
  const ru = lang === 'ru'; const i = ru ? 1 : 0;
  const { trend, overview: { scale }, goal, examSystem } = data;
  const ink = token('--color-ink'); const accent = token('--color-accent-2'); const rule = token('--color-rule'); const muted = token('--color-muted'); const paper = token('--color-cotton');
  const axis = { axisLine: false, tickLine: false, tick: { fill: muted, fontSize: 12 } };
  const target = goal.examSystem === examSystem && scale.target ? goal.targetScore : null;
  const label = (p) => (days === 0 ? `${MONTHS[ru ? 'ru' : 'uz'][Number(p.from.slice(5, 7)) - 1]} ${p.from.slice(2, 4)}` : days === 7 ? dayText(p.from) : `${dayText(p.from)}–${dayText(p.to)}`);
  const parts = trend.parts.map((p) => ({ ...p, name: days === 0 ? label(p) : dayText(p.from), full: label(p), examPct: p.exam.accuracy === null ? null : Math.round(p.exam.accuracy * 100), practicePct: p.practice.accuracy === null ? null : Math.round(p.practice.accuracy * 100) }));
  const scores = trend.scores.map((s, n) => ({ ...s, n: n + 1 }));
  const enough = (k) => parts.filter((p) => p[k] !== null).length;
  const lines = [['examPct', 'exam', ink, 'none'], ['practicePct', 'practice', accent, '0']].filter(([k]) => enough(k) > 0);
  const c = trend.comparison;
  return (
    <section className="panel stack stack-lg" aria-labelledby="an-trend">
      <h2 id="an-trend" className="t-title t-strong">{ru ? 'Изменения со временем' : 'Vaqt davomida o‘zgarish'}</h2>
      {c && (
        <dl className="kv an-compare">
          <dt>{ru ? 'Пробные тесты, доля верных' : 'Mock testlar, to‘g‘ri javoblar'}</dt><dd>{c.exam && <>{pct(c.exam.previous)} → {pct(c.exam.current)}, </>}<Change change={c.exam} lang={lang} /></dd>
          <dt>{ru ? 'Практика, доля верных' : 'Mashq, to‘g‘ri javoblar'}</dt><dd>{c.practice && <>{pct(c.practice.previous)} → {pct(c.practice.current)}, </>}<Change change={c.practice} lang={lang} /></dd>
          <dt>{ru ? 'Средний балл' : 'O‘rtacha ball'}</dt><dd>{c.scores ? `${num(c.scores.previous)} → ${num(c.scores.current)} (${signed(c.scores.delta)})` : <span className="t-muted">{ru ? 'мало данных' : 'ma’lumot yetarli emas'}</span>}</dd>
          <dt>{ru ? 'Разных вопросов решено' : 'Yechilgan turli savollar'}</dt><dd>{c.answers.previous} → {c.answers.current}</dd>
        </dl>
      )}
      {c && <p className="t-xs t-muted">{ru ? `Последние ${days} дней и ${days} дней до них. Сравниваем, только если в каждом периоде не меньше ${trend.minCompare} ответов или двух пробных тестов.` : `Oxirgi ${days} kun va undan oldingi ${days} kun. Faqat har ikki davrda kamida ${trend.minCompare} ta javob yoki ikkitadan mock test bo‘lsa solishtiriladi.`}</p>}

      <figure className="stack stack-sm an-figure">
        <figcaption className="t-small t-strong">{ru ? 'Баллы пробных тестов' : 'Mock testlar ballari'}{outOf(scale) ? <span className="t-muted"> ({ru ? 'из' : 'maksimal'} {outOf(scale)}{scale.estimate ? (ru ? ', примерно' : ', taxminan') : ''})</span> : <span className="t-muted"> (%)</span>}</figcaption>
        {scores.length > 1 ? (
          <>
            <div className="chart-wrap an-chart" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={scores} margin={{ top: 16, right: 16, bottom: 4, left: -16 }}>
                  <CartesianGrid vertical={false} stroke={rule} />
                  <XAxis dataKey="n" {...axis} tickFormatter={(n) => dateText(scores[n - 1].completedAt).slice(0, 5)} minTickGap={16} />
                  <YAxis domain={[0, scale.max]} {...axis} ticks={[0, scale.max / 3, (scale.max * 2) / 3, scale.max].map(Math.round)} />
                  <Tooltip cursor={{ stroke: rule }} content={<Tip render={(s) => <><p className="fig t-strong">{onScaleText(s.value, scale, lang)}</p><p className="t-xs t-muted">{dateText(s.completedAt)}, {s.title}</p></>} />} />
                  {target && <ReferenceLine y={target} stroke={muted} strokeWidth={1.5} strokeDasharray="6 4" label={{ value: `${ru ? 'цель' : 'maqsad'} ${num(target)}`, position: 'insideTopLeft', fill: muted, fontSize: 12 }} />}
                  <Line type="linear" dataKey="value" stroke={ink} strokeWidth={2} dot={{ r: 4, fill: ink, stroke: paper, strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <DataTable lang={lang} head={[ru ? 'Дата' : 'Sana', ru ? 'Тест' : 'Test', ru ? 'Балл' : 'Ball']} rows={scores.map((s) => [dateText(s.completedAt), s.title, num(s.value)])} />
          </>
        ) : <p className="t-muted t-small">{ru ? 'График появится после двух пробных тестов за этот период.' : 'Bu davrda ikkita mock test ishlangach, grafik chiqadi.'}</p>}
      </figure>

      <figure className="stack stack-sm an-figure">
        <figcaption className="t-small t-strong">{ru ? 'Доля верных ответов' : 'To‘g‘ri javoblar ulushi'}</figcaption>
        {lines.some(([k]) => enough(k) > 1) ? (
          <>
            <ul className="list-plain cluster t-small an-legend">{lines.map(([k, s]) => <li key={k} data-series={s}>{SOURCE[s][i]}</li>)}</ul>
            <div className="chart-wrap an-chart" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={parts} margin={{ top: 16, right: 16, bottom: 4, left: -16 }}>
                  <CartesianGrid vertical={false} stroke={rule} />
                  <XAxis dataKey="name" {...axis} minTickGap={12} />
                  <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} {...axis} />
                  <Tooltip cursor={{ stroke: rule }} content={<Tip render={(p) => <><p className="t-xs t-muted">{p.full}</p>{lines.map(([k, s]) => <p key={k}><span className="fig t-strong">{p[k] === null ? '—' : `${p[k]}%`}</span> <span className="t-muted">{SOURCE[s][i]}, {p[s].total}</span></p>)}</>} />} />
                  {lines.map(([k, , color, hollow]) => <Line key={k} type="linear" dataKey={k} connectNulls stroke={color} strokeWidth={2} dot={hollow === 'none' ? { r: 4, fill: color, stroke: paper, strokeWidth: 2 } : { r: 4, fill: paper, stroke: color, strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />)}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <DataTable lang={lang} head={[ru ? 'Период' : 'Davr', ...lines.map(([, s]) => SOURCE[s][i])]} rows={parts.map((p) => [p.full, ...lines.map(([k, s]) => (p[k] === null ? `— (${p[s].total})` : `${p[k]}% (${p[s].total})`))])} />
            <p className="t-xs t-muted">{ru ? `Каждый отрезок считается отдельно, по первым ответам в нём. Где меньше ${trend.minAnswers} ответов, точки нет.` : `Har bir oraliq alohida, undagi birinchi javoblar bo‘yicha hisoblanadi. ${trend.minAnswers} tadan kam javob bo‘lsa, nuqta qo‘yilmaydi.`}</p>
          </>
        ) : <p className="t-muted t-small">{ru ? 'Пока мало ответов в разные дни, чтобы показать изменения.' : 'O‘zgarishni ko‘rsatish uchun turli kunlardagi javoblar hali kam.'}</p>}
      </figure>
    </section>
  );
}

// The same numbers as the chart, for screen readers and for exact values.
function DataTable({ head, rows, lang }) {
  const number = (i) => i > 0 && rows.every((r) => /^[—\d]/.test(r[i]));
  return (
    <details className="an-details">
      <summary>{lang === 'ru' ? 'Показать цифрами' : 'Raqamlarda ko‘rish'}<ChevronDown size={16} aria-hidden="true" /></summary>
      <table className="table">
        <thead><tr>{head.map((h, i) => <th key={h} scope="col" className={number(i) ? 'num' : undefined}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{r.map((v, i) => <td key={head[i]} className={number(i) ? 'num' : undefined}>{v}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}
