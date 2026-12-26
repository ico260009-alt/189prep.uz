// Time per question, from the answers whose time was measured.
import { subjectLabel } from '../../../../shared/learning.js';
import { durationText } from '../practice/text.js';
import { answersText, clock, mocksText, nameOf, pct } from './format';

const BLOCK = { core: ['Majburiy fanlar', 'Обязательные предметы'], main1: ['1-asosiy fan', '1-й профильный предмет'], main2: ['2-asosiy fan', '2-й профильный предмет'] };
const SPEED = { fast: ['Tez javoblar', 'Быстрые ответы'], usual: ['Odatdagi tezlikda', 'В обычном темпе'], slow: ['Sekin javoblar', 'Медленные ответы'] };

export default function PacingSection({ pacing, lang }) {
  const ru = lang === 'ru'; const i = ru ? 1 : 0;
  const time = (s) => durationText(s, lang);
  const { unanswered } = pacing;
  const blank = unanswered.total > 0 && (
    <p>{ru ? <>Без ответа в пробных тестах: <strong>{unanswered.count} из {unanswered.total}</strong> ({pct(unanswered.rate)}).</> : <>Mock testlarda javobsiz qolgan savollar: <strong>{unanswered.total} tadan {unanswered.count} tasi</strong> ({pct(unanswered.rate)}).</>}</p>
  );
  return (
    <section className="panel stack" aria-labelledby="an-pace">
      <h2 id="an-pace" className="t-title t-strong">{ru ? 'Темп' : 'Vaqt taqsimoti'}</h2>
      {pacing.status !== 'ready' ? (
        <>
          <p className="t-muted">{ru ? `Чтобы судить о темпе, нужно не меньше 10 ответов с измеренным временем. Сейчас их ${pacing.basis}.` : `Tezlikni baholash uchun vaqti o‘lchangan kamida 10 ta javob kerak. Hozir ${pacing.basis} ta.`}</p>
          {blank}
        </>
      ) : (
        <>
          <dl className="an-stats">
            {pacing.exam && <div><dt>{ru ? 'На вопрос в пробных тестах' : 'Mock testda bitta savolga'}</dt><dd className="fig">{time(pacing.exam.average)}</dd></div>}
            {pacing.practice && <div><dt>{ru ? 'На вопрос в практике' : 'Mashqda bitta savolga'}</dt><dd className="fig">{time(pacing.practice.average)}</dd></div>}
            {pacing.examPace && <div><dt>{ru ? 'Сколько тест даёт на вопрос' : 'Testda bitta savolga beriladigan vaqt'}</dt><dd className="fig">{time(pacing.examPace)}</dd></div>}
          </dl>
          {blank}
          <div className="grid-2 an-tables">
            {pacing.subjects.length > 0 && <TimeTable title={ru ? 'По предметам' : 'Fanlar bo‘yicha'} head={ru ? 'Предмет' : 'Fan'} lang={lang} rows={pacing.subjects.map((s) => [s.subject, subjectLabel(s.subject, lang), s])} />}
            {pacing.slowTopics.length > 0 && <TimeTable title={ru ? 'Дольше всего' : 'Eng ko‘p vaqt ketadigan mavzular'} head={ru ? 'Тема' : 'Mavzu'} lang={lang} rows={pacing.slowTopics.map((t) => [`${t.subject}|${t.topic}`, nameOf(t, lang), t])} />}
          </div>
          {pacing.speed && (
            <div className="stack stack-sm">
              <h3 className="t-small t-strong">{ru ? 'Скорость и точность' : 'Tezlik va aniqlik'}</h3>
              <ul className="list-plain an-bars">
                {pacing.speed.map((s) => (
                  <li key={s.group}><span>{SPEED[s.group][i]} <span className="t-xs t-muted">{ru ? 'около' : 'taxminan'} {time(s.average)}</span></span><span className="an-bar" aria-hidden="true"><span style={{ width: `${Math.round(s.accuracy * 100)}%` }} /></span><span className="fig">{pct(s.accuracy)}</span></li>
                ))}
              </ul>
              <p className="t-xs t-muted">{ru ? 'Доля верных ответов. Скорость сравнивается с вашим обычным временем по тому же предмету.' : 'To‘g‘ri javoblar ulushi. Tezlik shu fandagi odatdagi vaqtingiz bilan solishtirilgan.'}</p>
            </div>
          )}
          {pacing.blocks && pacing.blocks.rows.length > 0 && (
            <div className="stack stack-sm">
              <h3 className="t-small t-strong">{ru ? 'Время по частям теста, в среднем' : 'Test qismlariga ketgan vaqt, o‘rtacha'}</h3>
              <ul className="list-plain an-bars">
                {pacing.blocks.rows.map((b) => (
                  <li key={b.block}><span>{BLOCK[b.block][i]}</span><span className="an-bar" aria-hidden="true"><span style={{ width: `${Math.round((b.minutes / Math.max(...pacing.blocks.rows.map((x) => x.minutes), 1)) * 100)}%` }} /></span><span className="fig">{b.minutes} {ru ? 'мин' : 'daq'}</span></li>
                ))}
              </ul>
              <p className="t-xs t-muted">{ru ? `По данным: ${mocksText(pacing.blocks.papers, lang)}.` : `${mocksText(pacing.blocks.papers, lang)} asosida.`}</p>
            </div>
          )}
          <p className="t-xs t-muted">
            {ru ? `Посчитано по ${pacing.basis} первым ответам.` : `${answersText(pacing.basis, lang)} asosida hisoblandi.`}
            {pacing.excluded > 0 && (ru ? ` Не учтено: ${pacing.excluded} (время не измерено или больше 10 минут).` : ` ${pacing.excluded} tasi hisobga olinmadi: vaqti o‘lchanmagan yoki 10 daqiqadan oshgan.`)}
          </p>
        </>
      )}
    </section>
  );
}

function TimeTable({ title, head, rows, lang }) {
  const ru = lang === 'ru';
  return (
    <div className="stack stack-sm">
      <h3 className="t-small t-strong">{title}</h3>
      <table className="table">
        <thead><tr><th scope="col">{head}</th><th scope="col" className="num">{ru ? 'Мин:с' : 'Daq:son.'}</th><th scope="col" className="num">{ru ? 'Верно' : 'To‘g‘ri'}</th></tr></thead>
        <tbody>{rows.map(([key, name, r]) => <tr key={key}><td>{name}</td><td className="num">{clock(r.average)}</td><td className="num">{pct(r.accuracy)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
