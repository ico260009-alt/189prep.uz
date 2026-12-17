import React, { useEffect, useMemo, useState } from 'react';
import confetti from 'canvas-confetti';
import { CheckCircle2, XCircle, RotateCcw, Clock, Home, FileCheck } from 'lucide-react';
import MathText from '../MathText';
import CertificateModal from './CertificateModal';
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

function isCorrectAnswer(q, userAns) {
  if (typeof q.is_correct === 'boolean') return q.is_correct;
  if (q.question_type === 'written') {
    const given = (userAns || '').toString().trim().toLowerCase();
    const accepted = (q.correct || q.correct_answer_text || '').toString().trim().toLowerCase()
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

function celebrate() {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  try {
    const colours = ['--color-accent', '--color-board', '--color-paid'].map(tokenHex).filter(Boolean);
    confetti({ particleCount: 120, spread: 90, origin: { y: 0.4 }, colors: colours.length ? colours : undefined, disableForReducedMotion: true });
  } catch { /* decoration only */ }
}

const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

export default function ScoreReportModal({ result, onRestart, onExit, user }) {
  const [filter, setFilter] = useState('all');
  const [showCertificate, setShowCertificate] = useState(false);

  useEffect(() => { celebrate(); }, []);

  const { subject, questions, answers, correctCount, earnedBall, maxBall, timeSpent, essayScore, essayMax } = result;
  const total = questions.length;
  const accuracy = Math.round((correctCount / total) * 100) || 0;
  const isMilliy = subject.system === 'milliy_sertifikat';
  const isDTM = subject.system === 'dtm';
  const grade = isMilliy ? milliyGrade(earnedBall, maxBall) : null;
  const hasEssay = essayScore !== undefined && essayScore !== null;
  const showTime = typeof timeSpent === 'string' && /\d/.test(timeSpent);

  // DTM: per-block breakdown with the official block weights when a question has no topic.
  const topicStats = useMemo(() => {
    if (!isDTM) return [];
    const parts = (subject?.name || '').split('|');
    const main1 = parts[0]?.trim() || 'Asosiy fan 1';
    const main2 = parts[1]?.trim() || 'Asosiy fan 2';
    const stats = {};
    questions.forEach((q, index) => {
      let topic = q.topic;
      let defaultPoints = 1;
      if (!topic || topic === 'Umumiy') {
        if (index < 10) { topic = 'Majburiy: Ona tili'; defaultPoints = 1.1; }
        else if (index < 20) { topic = 'Majburiy: Matematika'; defaultPoints = 1.1; }
        else if (index < 30) { topic = "Majburiy: O'zbekiston tarixi"; defaultPoints = 1.1; }
        else if (index < 60) { topic = `Asosiy: ${main1}`; defaultPoints = 3.1; }
        else if (index < 90) { topic = `Asosiy: ${main2}`; defaultPoints = 2.1; }
        else { topic = 'Umumiy'; }
      }
      q.displayTopic = topic;
      const points = Number(q.points || defaultPoints);
      const s = stats[topic] || (stats[topic] = { total: 0, correct: 0, earned: 0, max: 0 });
      s.total += 1;
      s.max += points;
      if (isCorrectAnswer(q, answers[q.id])) { s.correct += 1; s.earned += points; }
    });
    return Object.entries(stats);
  }, [isDTM, subject?.name, questions, answers]);

  const filtered = questions.filter(q => {
    const ok = isCorrectAnswer(q, answers[q.id]);
    return filter === 'correct' ? ok : filter === 'wrong' ? !ok : true;
  });

  return (
    <div className="results">
      <main className="results__inner">
        <header className="results__head">
          <h1 className="t-page">Imtihon natijasi</h1>
          <p className="t-muted cluster">
            <span>{subject.name}</span>
            {showTime && <span className="cluster" style={{ gap: 'var(--space-2xs)' }}><Clock size={15} aria-hidden="true" /> {timeSpent} sarflandi</span>}
          </p>
        </header>

        <section className="results__score panel" aria-labelledby="score-title">
          <h2 id="score-title" className="visually-hidden">Ball</h2>
          <div className="results__figure">
            <p className="results__ball fig">
              {earnedBall}<span className="results__max"> / {maxBall}</span>
            </p>
            <p className="t-muted">
              {isMilliy ? 'Taxminiy ball (75 ballik shkala)' : hasEssay ? 'Test bali' : 'Ball'}
            </p>
            {isMilliy && grade !== 'Fail' && (
              <p><span className="tag tag--ink">Taxminiy daraja: {grade}</span></p>
            )}
          </div>

          <dl className="stats results__stats">
            <div className="stat"><dt className="stat__label">To'g'ri javoblar</dt><dd className="stat__value">{correctCount}/{total}</dd></div>
            <div className="stat"><dt className="stat__label">Aniqlik</dt><dd className="stat__value">{accuracy}%</dd></div>
            {hasEssay && (
              <div className="stat" data-testid="essay-score">
                <dt className="stat__label">Esse (AI baholashi)</dt>
                <dd className="stat__value">{essayScore}{essayMax ? `/${essayMax}` : ''}</dd>
              </div>
            )}
          </dl>

          {hasEssay && (
            <p className="notice">
              Esse bali test baliga qo'shilmaydi: bu sun'iy intellektning taxminiy bahosi, rasmiy baho emas.
            </p>
          )}

          {isMilliy && (
            <p className="notice" data-testid="milliy-estimate-note">
              Taxminiy natija: bu rasmiy UZBMB (Bilim va malakalarni baholash agentligi) bali emas. Ball to'g'ri javoblar ulushidan 75 ballik shkalaga chiziqli hisoblangan; rasmiy ball Rasch modeli asosida, barcha ishtirokchilar natijalari bilan birga hisoblanadi va farq qilishi mumkin.
            </p>
          )}

          <div className="cluster results__actions">
            <button type="button" className="btn btn--primary" onClick={() => onRestart(subject.id)}>
              <RotateCcw size={16} aria-hidden="true" /> Qayta topshirish
            </button>
            <button type="button" className="btn" onClick={onExit}>
              <Home size={16} aria-hidden="true" /> Bosh sahifa
            </button>
            {isMilliy && (
              <button type="button" className="btn" onClick={() => setShowCertificate(true)}>
                <FileCheck size={16} aria-hidden="true" /> Natija varag'i
              </button>
            )}
          </div>
        </section>

        {topicStats.length > 0 && (
          <section className="panel" aria-labelledby="blocks-title">
            <h2 id="blocks-title" className="t-section panel__head">Fanlar bo'yicha</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th scope="col">Blok</th><th scope="col" className="num">To'g'ri</th><th scope="col" className="num">Ball</th></tr>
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

        <section aria-labelledby="review-title" className="stack">
          <div className="cluster-between">
            <div>
              <h2 id="review-title" className="t-section">Savollar tahlili</h2>
              <p className="t-muted t-small">Har bir savol bo'yicha javobingiz va to'g'ri javob.</p>
            </div>
            <div className="groove" role="group" aria-label="Savollarni saralash">
              <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Barchasi ({total})</button>
              <button type="button" aria-pressed={filter === 'wrong'} onClick={() => setFilter('wrong')}>Xatolar ({total - correctCount})</button>
              <button type="button" aria-pressed={filter === 'correct'} onClick={() => setFilter('correct')}>To'g'rilar ({correctCount})</button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <p className="t-muted">Bu bo'limda savol yo'q.</p>
          ) : (
            <ol className="list-plain stack">
              {filtered.map((q) => {
                const n = questions.findIndex(o => o.id === q.id) + 1;
                const userAns = answers[q.id];
                const ok = isCorrectAnswer(q, userAns);
                const explanation = q.explanation_uz || q.explanation_ru || q.explanation || q.solution;
                return (
                  <li key={q.id} className="panel review-item" data-correct={ok}>
                    <div className="review-item__head">
                      <span className="review-item__n fig" aria-label={`Savol ${n}`}>{n}</span>
                      <div className="stack-sm stack" style={{ minWidth: 0, flex: 1 }}>
                        <span className="t-xs t-muted">{q.displayTopic || q.topic || 'Umumiy'}</span>
                        <div className="t-strong"><MathText>{q.question || q.text}</MathText></div>
                      </div>
                      {ok
                        ? <span className="tag tag--success"><CheckCircle2 size={14} aria-hidden="true" /> To'g'ri</span>
                        : <span className="tag tag--error"><XCircle size={14} aria-hidden="true" /> Xato</span>}
                    </div>
                    <div className="review-item__answers">
                      <div className="well">
                        <p className="t-xs t-muted">Sizning javobingiz</p>
                        <div className="t-strong">
                          {userAns ? <MathText>{String(userAns)}</MathText> : <span className="t-muted">Belgilanmagan</span>}
                        </div>
                      </div>
                      <div className="well">
                        <p className="t-xs t-muted">To'g'ri javob</p>
                        <div className="t-strong">{q.correct ? <MathText>{String(q.correct)}</MathText> : <span className="t-muted">—</span>}</div>
                      </div>
                    </div>
                    {explanation && (
                      <div className="review-item__note">
                        <p className="t-xs t-muted">Izoh</p>
                        <div className="prose"><MathText>{explanation}</MathText></div>
                      </div>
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
      />
    </div>
  );
}
