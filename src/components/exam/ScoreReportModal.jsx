import React, { useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { CheckCircle2, XCircle, RotateCcw, Clock, Home, FileCheck, MinusCircle, CircleDot, Flag, History } from 'lucide-react';
import MathText from '../MathText';
import CertificateModal from './CertificateModal';
import ResultNextSteps from './ResultNextSteps';
import ExplainPanel from '../learning/ExplainPanel';
import { translator } from '../../lib/i18n';
import { DTM_BLOCKS, dtmBlock } from '../../lib/examLogic';
import './Results.css';

// Milliy grade bands on the 75-point scale (share of the maximum). Shown only as an
// estimate: official grades come from UZBMB's Rasch scaling across all candidates.
const MILLIY_BANDS = [
  [93, 'A+'], [86, 'A'], [80, 'B+'], [73, 'B'], [66, 'C+'], [61, 'C'],
];

function milliyGrade(ball, maxBall) {
  const pct = Math.round((ball / maxBall) * 100) || 0;
  const band = MILLIY_BANDS.find(([min]) => pct >= min);
  return band ? band[1] : 'Fail';
}

// Status from the server when present (exam engine); older cached results fall back to
// comparing answers.
function questionStatus(q, userAns) {
  if (q.status) return q.status;
  if (userAns === undefined || userAns === null || userAns === '') return 'unanswered';
  return isCorrectAnswer(q, userAns) ? 'correct' : 'incorrect';
}

const STATUS_TAG = {
  correct: { cls: 'tag--success', Icon: CheckCircle2, label: ["To'g'ri", 'Верно'] },
  partial: { cls: 'tag--warning', Icon: CircleDot, label: ['Qisman', 'Частично'] },
  incorrect: { cls: 'tag--error', Icon: XCircle, label: ['Xato', 'Неверно'] },
  unanswered: { cls: '', Icon: MinusCircle, label: ['Javobsiz', 'Без ответа'] },
  pending: { cls: '', Icon: CircleDot, label: ['Baholanmoqda', 'Оценивается'] },
};

function isCorrectAnswer(q, userAns) {
  if (typeof q.is_correct === 'boolean') return q.is_correct;
  if (q.question_type === 'written') {
    const given = (userAns ?? '').toString().trim().toLowerCase();
    const accepted = (q.correct ?? q.correct_answer_text ?? '').toString().trim().toLowerCase()
      .split(',').map(a => a.trim()).filter(Boolean);
    return given !== '' && accepted.includes(given);
  }
  return userAns === q.correct;
}

// canvas-confetti only reads #rrggbb, and the tokens are oklch: resolve each token
// through a 1px canvas to get its sRGB value.
function tokenHex(name) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!value) return null;
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}

// Without a background worker: the page's security policy does not allow blob: workers.
let fire = null;
function celebrate() {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    const colours = ['--color-accent', '--color-board', '--color-paid'].map(tokenHex).filter(Boolean);
    fire = fire || confetti.create(null, { useWorker: false, resize: true });
    fire({ particleCount: 120, spread: 90, origin: { y: 0.4 }, colors: colours.length ? colours : undefined, disableForReducedMotion: true });
  } catch { /* decoration only */ }
}

const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

export default function ScoreReportModal({ result, onRestart, onExit, onHistory, user, lang = 'uz', celebrateOnOpen = true }) {
  const tx = translator(lang);
  const [filter, setFilter] = useState('all');
  const [showCertificate, setShowCertificate] = useState(false);

  useEffect(() => { if (celebrateOnOpen) celebrate(); }, [celebrateOnOpen]);

  const { subject, questions, answers, correctCount, earnedBall, maxBall, timeSpent, essayScore, essayMax, analytics, submitReason, contentSource } = result;
  const total = questions.length;
  const statuses = useMemo(() => Object.fromEntries(questions.map((q) => [q.id, questionStatus(q, answers[q.id])])), [questions, answers]);
  const countOf = (st) => Object.values(statuses).filter((x) => x === st).length;
  const nWrong = countOf('incorrect') + countOf('partial');
  const nUnanswered = countOf('unanswered');
  const nFlagged = questions.filter((q) => q.flagged).length;
  const accuracy = Math.round((correctCount / total) * 100) || 0;
  const isMilliy = subject.system === 'milliy_sertifikat';
  const isDTM = subject.system === 'dtm';
  const grade = isMilliy ? milliyGrade(earnedBall, maxBall) : null;
  const hasEssay = essayScore !== undefined && essayScore !== null;
  const showTime = typeof timeSpent === 'string' && /\d/.test(timeSpent);

  // DTM: a full paper is broken down by its subject blocks, a shorter one by topic (or by
  // block, with the official weights, when a question has no topic).
  const topicStats = useMemo(() => {
    if (!isDTM) return [];
    const parts = (subject?.name || '').split('|');
    const main1 = parts[0]?.trim() || tx('Asosiy fan 1', 'предмет 1');
    const main2 = parts[1]?.trim() || tx('Asosiy fan 2', 'предмет 2');
    const blocks = [
      tx('Majburiy: Ona tili', 'Обязательный: родной язык'), tx('Majburiy: Matematika', 'Обязательный: математика'),
      tx("Majburiy: O'zbekiston tarixi", 'Обязательный: история Узбекистана'),
      tx(`Asosiy: ${main1}`, `Профильный: ${main1}`), tx(`Asosiy: ${main2}`, `Профильный: ${main2}`),
    ];
    const stats = {};
    questions.forEach((q, index) => {
      const block = dtmBlock(index);
      const own = q.topic && q.topic !== 'Umumiy' ? q.topic : null;
      const blockName = blocks[block] || tx('Umumiy', 'Общее');
      q.displayTopic = own || blockName;
      const topic = questions.length === 90 ? blockName : q.displayTopic;
      const defaultPoints = questions.length === 90 || !own ? DTM_BLOCKS[block]?.points ?? 1 : 1;
      const points = Number(q.points || defaultPoints);
      const s = stats[topic] || (stats[topic] = { total: 0, correct: 0, earned: 0, max: 0 });
      s.total += 1;
      s.max += points;
      if (isCorrectAnswer(q, answers[q.id])) { s.correct += 1; s.earned += points; }
    });
    return Object.entries(stats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDTM, subject?.name, questions, answers, lang]);

  const filtered = questions.filter((q) => {
    const st = statuses[q.id];
    if (filter === 'correct') return st === 'correct';
    if (filter === 'wrong') return st === 'incorrect' || st === 'partial';
    if (filter === 'unanswered') return st === 'unanswered';
    if (filter === 'flagged') return !!q.flagged;
    return true;
  });
  // Topic breakdown from the server (all exam systems); DTM keeps its block table.
  const topicRows = !isDTM && analytics?.topics?.length > 1 ? analytics.topics : [];

  return (
    <div className="results">
      <main className="results__inner">
        <header className="results__head">
          <h1 className="t-page">{tx('Imtihon natijasi', 'Результат экзамена')}</h1>
          <p className="t-muted cluster">
            <span>{subject.name}</span>
            {showTime && <span className="cluster" style={{ gap: 'var(--space-2xs)' }}><Clock size={15} aria-hidden="true" /> {tx(`${timeSpent} sarflandi`, `затрачено ${timeSpent}`)}</span>}
          </p>
        </header>

        {submitReason === 'timeout' && (
          <p className="notice notice--warning" role="status">
            {tx('Vaqt tugadi: imtihon muddat tugagan paytda saqlangan javoblaringiz bo‘yicha baholandi.', 'Время вышло: экзамен оценён по ответам, сохранённым к этому моменту.')}
          </p>
        )}

        {(contentSource === 'current' || contentSource === 'in_progress') && (
          <p className="notice" role="status">
            {contentSource === 'current'
              ? tx('Bu imtihon savollarining asl nusxasi saqlanmagan. Quyida savollarning hozirgi matni va kaliti ko‘rsatilgan, ular imtihondagidan farq qilishi mumkin. Ball o‘zgarmagan.', 'Исходный вариант этого экзамена не сохранился. Ниже показаны нынешние тексты и ответы, они могут отличаться от экзаменационных. Балл не изменился.')
              : tx('Bu imtihon savollarining nusxasi imtihon boshlanganidan keyin saqlangan. Undan oldingi tahrirlar ko‘rinmasligi mumkin.', 'Копия вопросов этого экзамена сохранена уже после его начала. Более ранние правки могут быть не видны.')}
          </p>
        )}

        <section className="results__score panel" aria-labelledby="score-title">
          <h2 id="score-title" className="visually-hidden">{tx('Ball', 'Балл')}</h2>
          <div className="results__figure">
            <p className="results__ball fig">
              {earnedBall}<span className="results__max"> / {maxBall}</span>
            </p>
            <p className="t-muted">
              {isMilliy ? tx('Taxminiy ball (75 ballik shkala)', 'Примерный балл (шкала 75)') : hasEssay ? tx('Test bali', 'Балл за тест') : tx('Ball', 'Балл')}
            </p>
            {isMilliy && grade !== 'Fail' && (
              <p><span className="tag tag--ink">{tx('Taxminiy daraja:', 'Примерный уровень:')} {grade}</span></p>
            )}
          </div>

          <dl className="stats results__stats">
            <div className="stat"><dt className="stat__label">{tx('To\'g\'ri javoblar', 'Верные ответы')}</dt><dd className="stat__value">{correctCount}/{total}</dd></div>
            <div className="stat"><dt className="stat__label">{tx('Aniqlik', 'Точность')}</dt><dd className="stat__value">{accuracy}%</dd></div>
            <div className="stat"><dt className="stat__label">{tx('Xato', 'Неверно')}</dt><dd className="stat__value fig">{nWrong}</dd></div>
            <div className="stat"><dt className="stat__label">{tx('Javobsiz', 'Без ответа')}</dt><dd className="stat__value fig" data-testid="result-unanswered">{nUnanswered}</dd></div>
            {hasEssay && (
              <div className="stat" data-testid="essay-score">
                <dt className="stat__label">{tx('Esse (AI baholashi)', 'Эссе (оценка ИИ)')}</dt>
                <dd className="stat__value">{essayScore}{essayMax ? `/${essayMax}` : ''}</dd>
              </div>
            )}
          </dl>

          {hasEssay && (
            <p className="notice">
              {tx('Esse bali test baliga qo\'shilmaydi: bu sun\'iy intellektning taxminiy bahosi, rasmiy baho emas.', 'Оценка эссе не входит в балл за тест: это примерная оценка ИИ, а не официальная.')}
            </p>
          )}

          {isMilliy && (
            <p className="notice" data-testid="milliy-estimate-note">
              {tx('Taxminiy natija: bu rasmiy UZBMB (Bilim va malakalarni baholash agentligi) bali emas. Ball to\'g\'ri javoblar ulushidan 75 ballik shkalaga chiziqli hisoblangan; rasmiy ball Rasch modeli asosida, barcha ishtirokchilar natijalari bilan birga hisoblanadi va farq qilishi mumkin.', 'Примерный результат: это не официальный балл UZBMB (Агентства по оценке знаний и квалификаций). Балл линейно пересчитан из доли верных ответов на шкалу 75; официальный считается по модели Раша вместе с результатами всех участников и может отличаться.')}
            </p>
          )}

          <div className="cluster results__actions">
            <button type="button" className="btn" onClick={() => onRestart(subject.id)}>
              <RotateCcw size={16} aria-hidden="true" /> {tx('Qayta topshirish', 'Пройти снова')}
            </button>
            <button type="button" className="btn" onClick={onExit}>
              <Home size={16} aria-hidden="true" /> {tx('Bosh sahifa', 'Главная')}
            </button>
            {onHistory && (
              <button type="button" className="btn" onClick={onHistory}>
                <History size={16} aria-hidden="true" /> {tx('Natijalarim', 'Мои результаты')}
              </button>
            )}
            {isMilliy && (
              <button type="button" className="btn" onClick={() => setShowCertificate(true)}>
                <FileCheck size={16} aria-hidden="true" /> {tx('Natija varag\'i', 'Лист результата')}
              </button>
            )}
          </div>
        </section>

        {result.sessionId && <ResultNextSteps sessionId={result.sessionId} mistakes={nWrong} lang={lang} />}

        {topicStats.length > 0 && (
          <section className="panel" aria-labelledby="blocks-title">
            <h2 id="blocks-title" className="t-section panel__head">{tx('Fanlar bo\'yicha', 'По предметам')}</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th scope="col">{tx('Blok', 'Блок')}</th><th scope="col" className="num">{tx('To\'g\'ri', 'Верно')}</th><th scope="col" className="num">{tx('Ball', 'Балл')}</th></tr>
                </thead>
                <tbody>
                  {topicStats.map(([topic, s]) => (
                    <tr key={topic}>
                      <td>{topic}</td>
                      <td className="num fig">{s.correct} / {s.total}</td>
                      <td className="num fig">{fmt1(s.earned)} / {fmt1(s.max)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {topicRows.length > 0 && (
          <section className="panel" aria-labelledby="topics-title">
            <h2 id="topics-title" className="t-section panel__head">{tx('Mavzular bo\'yicha', 'По темам')}</h2>
            <p className="t-small t-muted">{tx('Eng zaif mavzular birinchi. Shu mavzularni takrorlang.', 'Сначала самые слабые темы. Повторите их.')}</p>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th scope="col">{tx('Mavzu', 'Тема')}</th><th scope="col" className="num">{tx('To\'g\'ri', 'Верно')}</th><th scope="col" className="num">{tx('Javobsiz', 'Без ответа')}</th><th scope="col" className="num">{tx('Ball', 'Балл')}</th><th scope="col" className="num">%</th></tr>
                </thead>
                <tbody>
                  {topicRows.map((t) => (
                    <tr key={t.name}>
                      <td>{t.name}</td>
                      <td className="num fig">{t.correct} / {t.total}</td>
                      <td className="num fig">{t.unanswered}</td>
                      <td className="num fig">{fmt1(t.points)} / {fmt1(t.maxPoints)}</td>
                      <td className="num fig">{t.percent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section aria-labelledby="review-title" className="stack">
          <div className="cluster-between">
            <div>
              <h2 id="review-title" className="t-section">{tx('Savollar tahlili', 'Разбор вопросов')}</h2>
              <p className="t-muted t-small">{tx('Har bir savol bo\'yicha javobingiz va to\'g\'ri javob.', 'Ваш и верный ответ на каждый вопрос.')}</p>
            </div>
            <div className="groove" role="group" aria-label={tx('Savollarni saralash', 'Фильтр вопросов')}>
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>{tx('Barchasi', 'Все')} ({total})</button>
              <button type="button" aria-pressed={filter === 'wrong'} onClick={() => setFilter('wrong')}>{tx('Xatolar', 'Ошибки')} ({nWrong})</button>
              <button type="button" aria-pressed={filter === 'unanswered'} onClick={() => setFilter('unanswered')}>{tx('Javobsiz', 'Без ответа')} ({nUnanswered})</button>
              <button type="button" aria-pressed={filter === 'correct'} onClick={() => setFilter('correct')}>{tx('To\'g\'rilar', 'Верные')} ({countOf('correct')})</button>
              {nFlagged > 0 && <button type="button" aria-pressed={filter === 'flagged'} onClick={() => setFilter('flagged')}>{tx('Belgilangan', 'Отмеченные')} ({nFlagged})</button>}
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="t-muted">{tx('Bu bo\'limda savol yo\'q.', 'В этом разделе вопросов нет.')}</p>
          ) : (
            <ol className="list-plain stack">
              {filtered.map((q) => {
                const n = questions.findIndex(o => o.id === q.id) + 1;
                const userAns = q.displayAnswer ?? answers[q.id];
                const st = statuses[q.id];
                const tag = STATUS_TAG[st] || STATUS_TAG.incorrect;
                const explanation = (lang === 'ru' ? q.explanation_ru || q.explanation_uz : q.explanation_uz || q.explanation_ru) || q.explanation || q.solution;
                return (
                  <li key={q.id} className="panel review-item" data-correct={st === 'correct'} data-status={st}>
                    <div className="review-item__head">
                      <span className="review-item__n fig" aria-label={tx(`Savol ${n}`, `Вопрос ${n}`)}>{n}</span>
                      <div className="stack-sm stack" style={{ minWidth: 0, flex: 1 }}>
                        <span className="t-xs t-muted cluster" style={{ gap: 'var(--space-xs)' }}>
                          <span>{q.displayTopic || q.topic || tx('Umumiy', 'Общее')}</span>
                          {q.time_spent_seconds ? <span className="fig" style={{ whiteSpace: 'nowrap' }}><Clock size={12} aria-hidden="true" style={{ display: 'inline', verticalAlign: '-1px' }} /> {q.time_spent_seconds} {tx('s', 'с')}</span> : null}
                          {q.flagged ? <span><Flag size={12} aria-hidden="true" /> {tx('belgilangan', 'отмечен')}</span> : null}
                          {q.points_earned !== undefined && q.points !== undefined ? <span className="fig">{fmt1(Number(q.points_earned) || 0)} / {fmt1(Number(q.points) || 0)} {tx('ball', 'балл.')}</span> : null}
                        </span>
                        <div className="t-strong"><MathText>{q.question || q.text}</MathText></div>
                      </div>
                      <span className={`tag ${tag.cls}`}><tag.Icon size={14} aria-hidden="true" /> {tx(...tag.label)}</span>
                    </div>
                    <div className="review-item__answers">
                      <div className="well">
                        <p className="t-xs t-muted">{tx('Sizning javobingiz', 'Ваш ответ')}</p>
                        <div className="t-strong">
                          {userAns ? <MathText>{String(userAns)}</MathText> : <span className="t-muted">{tx('Belgilanmagan', 'Не отмечен')}</span>}
                        </div>
                      </div>
                      <div className="well">
                        <p className="t-xs t-muted">{tx('To\'g\'ri javob', 'Верный ответ')}</p>
                        <div className="t-strong">{q.answer_locked
                          ? <span className="t-muted">{tx('Bu test hali yopiq: javob keyinroq ochiladi', 'Этот тест ещё закрыт: ответ откроется позже')}</span>
                          : q.correct !== undefined && q.correct !== null && q.correct !== '' ? <MathText>{String(q.correct)}</MathText> : <span className="t-muted">—</span>}</div>
                      </div>
                    </div>
                    {explanation && (
                      <div className="review-item__note">
                        <p className="t-xs t-muted">{tx('Izoh', 'Объяснение')}</p>
                        <div className="prose"><MathText>{explanation}</MathText></div>
                      </div>
                    )}
                    {result.sessionId && !q.answer_locked && st !== 'pending' && (
                      <ExplainPanel lang={lang} sessionId={result.sessionId}
                        question={{ id: q.id, questionType: q.question_type, answered: st !== 'unanswered', result: { isCorrect: st === 'correct' } }} />
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </main>

      <CertificateModal
        isOpen={showCertificate}
        onClose={() => setShowCertificate(false)}
        result={result}
        user={user}
        grade={grade}
        lang={lang}
      />
    </div>
  );
}
