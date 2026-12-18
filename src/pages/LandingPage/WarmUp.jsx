import React, { useEffect, useRef, useState } from 'react';
import { Check, X, ArrowRight, RotateCcw, Keyboard } from 'lucide-react';

// A playable taste of the exam: one question from each compulsory DTM subject, answered
// right here without an account. Feedback is instant, with the reason; the result is told
// in real DTM points (compulsory subjects: 1.1 per question, see lib/scoring.js).
// Keys A-D (or 1-4) pick an answer, Enter moves on, like a keyboard-driven exam sheet.
const KEYS = 'ABCD';

export default function WarmUp({ w, onStart }) {
  const [phase, setPhase] = useState('intro');      // intro | question | done
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState(null);
  const [answers, setAnswers] = useState([]);       // true/false per question
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);
  const nextRef = useRef(null);
  const firstOptionRef = useRef(null);
  const resultRef = useRef(null);

  const q = w.questions[index];
  const answered = picked !== null;
  const right = answers.filter(Boolean).length;

  // Stopwatch, not a countdown: nobody is timed out of a demo (WCAG 2.2.1).
  useEffect(() => {
    if (phase !== 'question') return undefined;
    const id = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 500);
    return () => clearInterval(id);
  }, [phase]);

  // Keep keyboard focus where the next action is.
  useEffect(() => {
    if (phase === 'question' && answered) nextRef.current?.focus();
    else if (phase === 'question') firstOptionRef.current?.focus({ preventScroll: true });
    else if (phase === 'done') resultRef.current?.focus();
  }, [phase, index, answered]);

  const start = () => {
    startedAt.current = Date.now();
    setElapsed(0); setIndex(0); setPicked(null); setAnswers([]); setPhase('question');
  };

  const pick = (i) => {
    if (answered) return;
    setPicked(i);
    setAnswers((a) => [...a, i === q.answer]);
  };

  const next = () => {
    if (index + 1 < w.questions.length) { setIndex(index + 1); setPicked(null); return; }
    setElapsed(Math.round((Date.now() - startedAt.current) / 1000));
    setPhase('done');
  };

  const onKeyDown = (e) => {
    if (phase !== 'question' || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key.toUpperCase();
    const i = KEYS.indexOf(k) >= 0 ? KEYS.indexOf(k) : ['1', '2', '3', '4'].indexOf(k);
    if (i >= 0 && i < q.options.length && !answered) { e.preventDefault(); pick(i); }
  };

  const pts = (n) => (n * 1.1).toFixed(1).replace('.', ',');

  return (
    <section id="warmup" className="l-warmup" aria-labelledby="warmup-title">
      <div className="container l-warmup__grid">
        <div className="l-warmup__intro">
          <span className="l-warmup__eyebrow">{w.eyebrow}</span>
          <h2 id="warmup-title" className="t-page">{w.title}</h2>
          <p className="t-muted">{w.lead}</p>
          <ol className="l-warmup__tape" aria-label={w.progress}>
            {w.questions.map((item, i) => {
              const state = answers[i] === true ? 'right' : answers[i] === false ? 'wrong' : (phase === 'question' && i === index ? 'now' : 'todo');
              return (
                <li key={item.subject} className={`is-${state}`}>
                  <span className="l-warmup__tape-mark" aria-hidden="true">
                    {state === 'right' ? <Check size={14} /> : state === 'wrong' ? <X size={14} /> : i + 1}
                  </span>
                  <span>{item.subject}</span>
                  <span className="visually-hidden">{state === 'right' ? w.right : state === 'wrong' ? w.wrong : ''}</span>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="l-warmup__card stock" onKeyDown={onKeyDown}>
          {phase === 'intro' && (
            <div className="l-warmup__intro-card">
              <p className="l-warmup__big fig">3 × 1,1</p>
              <p>{w.intro}</p>
              <button type="button" className="btn btn--primary btn--lg" onClick={start}>{w.start} <ArrowRight size={16} aria-hidden="true" /></button>
              <p className="t-xs t-muted l-warmup__kbd"><Keyboard size={14} aria-hidden="true" /> {w.keys}</p>
            </div>
          )}

          {phase === 'question' && (
            <div className="l-warmup__q" key={index}>
              <div className="l-warmup__q-head">
                <span className="t-small t-strong">{q.subject}</span>
                <span className="t-small t-muted">{w.counter.replace('{n}', index + 1).replace('{total}', w.questions.length)}</span>
                <span className="fig t-small l-warmup__clock" aria-hidden="true">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
              </div>
              <p className="l-warmup__prompt" id={`warmup-q-${index}`}>{q.prompt}</p>
              <div className="l-warmup__options" role="group" aria-labelledby={`warmup-q-${index}`}>
                {q.options.map((o, i) => {
                  const cls = !answered ? '' : i === q.answer ? ' option--correct' : i === picked ? ' option--wrong' : ' is-dim';
                  return (
                    <button
                      key={o}
                      ref={i === 0 ? firstOptionRef : undefined}
                      type="button"
                      className={`option${cls}`}
                      aria-pressed={picked === i}
                      disabled={answered && i !== picked && i !== q.answer}
                      onClick={() => pick(i)}
                    >
                      <span className="option__key">{KEYS[i]}</span><span>{o}</span>
                    </button>
                  );
                })}
              </div>
              <div className="l-warmup__feedback" role="status" aria-live="polite">
                {answered && (
                  <>
                    <p className={`l-warmup__verdict ${picked === q.answer ? 'is-right' : 'is-wrong'}`}>
                      {picked === q.answer ? <Check size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
                      {picked === q.answer ? w.right : w.wrong}
                    </p>
                    <p className="t-small">{q.why}</p>
                  </>
                )}
              </div>
              {answered && (
                <button ref={nextRef} type="button" className="btn btn--primary l-warmup__next" onClick={next}>
                  {index + 1 < w.questions.length ? w.next : w.finish} <ArrowRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {phase === 'done' && (
            <div className="l-warmup__done" ref={resultRef} tabIndex={-1} aria-labelledby="warmup-result">
              <p id="warmup-result" className="l-warmup__score">
                <span className="fig">{right}</span><span className="fig t-muted l-warmup__of">/ {w.questions.length}</span>
                <span className="l-warmup__pts fig">+{pts(right)} {w.points}</span>
              </p>
              <p>{w.result.replace('{s}', elapsed)}</p>
              <p className="t-small t-muted">{w.scale}</p>
              <div className="cluster">
                <button type="button" className="btn btn--primary btn--lg" onClick={() => onStart()}>{w.full}</button>
                <button type="button" className="btn btn--lg" onClick={start}><RotateCcw size={16} aria-hidden="true" /> {w.again}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
