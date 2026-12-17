import React from 'react';
import { Flag } from 'lucide-react';

// The signature object: one exam question as the student sees it, built on cotton stock,
// with the graded result and an AI-tutor card laid beside it. Sample content, labelled.
// `step` (0 to 3) decides which pieces are laid on the desk; all are shown when undefined.
export default function AnswerSheet({ t, step }) {
  const show = (n) => step === undefined || step >= n;
  const cells = Array.from({ length: 30 }, (_, i) => i + 1);
  const answered = new Set([1, 2, 3, 4, 5, 6, 8, 9, 11, 12]);
  return (
    <figure className="desk-scene" data-step={step ?? 'all'}>
      <div className="sheet stock" aria-hidden="true">
        <div className="sheet__head">
          <span className="t-small t-strong">{t.subject}</span>
          <span className="t-small t-muted">{t.question}</span>
          <span className="sheet__timer"><span className="t-xs t-muted">{t.timeLeft}</span> <span className="fig">38:12</span></span>
        </div>
        <p className="sheet__passage">{t.passage}</p>
        <p className="sheet__prompt">{t.prompt}</p>
        <div className="sheet__options">
          {t.options.map((o, i) => (
            <span key={o} className="option" aria-pressed={i === 1 ? 'true' : 'false'}>
              <span className="option__key">{'ABCD'[i]}</span><span>{o}</span>
            </span>
          ))}
        </div>
        <div className="sheet__foot">
          <div className="sheet__grid">
            {cells.map((n) => (
              <span key={n} className={`cell fig${answered.has(n) ? ' cell--done' : ''}${n === 7 ? ' cell--current' : ''}${n === 10 ? ' cell--flag' : ''}`}>{n}</span>
            ))}
          </div>
          <span className="sheet__flag t-xs t-muted"><Flag size={12} /> {t.flagged}: 10</span>
          <span className={`btn btn--primary btn--sm sheet__submit${step === 1 ? ' is-pressing' : ''}`}>{t.submit}</span>
        </div>
      </div>

      <div className={`result-card stock${show(2) ? ' is-on' : ''}`} aria-hidden="true">
        <span className="t-small t-muted">{t.resultTitle}</span>
        <span className="result-card__score"><span className="fig">24</span><span className="fig t-muted"> / 30</span></span>
        <span className="t-small">{t.resultScore}</span>
        <span className="t-xs t-muted">{t.resultNote}</span>
      </div>

      <div className={`tutor-card stock${show(3) ? ' is-on' : ''}`} aria-hidden="true">
        <span className="t-xs t-muted">{t.tutor}</span>
        <p className="t-small t-strong">{t.tutorQ}</p>
        <p className="t-small">{t.tutorA}</p>
      </div>
      <figcaption className="t-xs t-muted desk-scene__caption">{t.caption}</figcaption>
    </figure>
  );
}
