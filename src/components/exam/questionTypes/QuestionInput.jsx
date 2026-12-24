// Answer inputs by question type. Add a type by adding one entry to RENDERERS (and the
// server's normalizeAnswer / gradeQuestion in lib/). Every input is keyboard operable:
// single choice is a radio group with arrow keys, multi-select a group of checkboxes.
import React, { useRef } from 'react';
import MathText from '../../MathText';

const letter = (i) => String.fromCharCode(65 + i);

function parseOptions(options) {
  if (typeof options === 'string') {
    try { return JSON.parse(options); } catch { return []; }
  }
  return Array.isArray(options) ? options : [];
}

function SingleChoice({ question, value, onChange, labelledBy, labels }) {
  const options = labels || parseOptions(question.options);
  const refs = useRef([]);
  const selected = typeof value === 'number' ? value : (/^\d+$/.test(String(value ?? '')) ? Number(value) : null);
  const onKey = (e, i) => {
    const n = options.length;
    let next = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % n;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + n) % n;
    if (next !== null) {
      e.preventDefault();
      onChange(next);
      refs.current[next]?.focus();
    }
  };
  return (
    <div className="exam__options" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((opt, i) => {
        const isSelected = selected === i;
        return (
          <button
            key={i}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={isSelected}
            tabIndex={isSelected || (selected === null && i === 0) ? 0 : -1}
            className="option exam-option"
            onClick={() => onChange(i)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className="option__key" aria-hidden="true">{letter(i)}</span>
            <span className="option__text"><MathText>{String(opt)}</MathText></span>
          </button>
        );
      })}
    </div>
  );
}

function TrueFalse(props) {
  const opts = parseOptions(props.question.options);
  const labels = opts.length === 2 ? opts : ['To‘g‘ri', 'Noto‘g‘ri'];
  return <SingleChoice {...props} labels={labels} />;
}

function MultiSelect({ question, value, onChange, labelledBy }) {
  const options = parseOptions(question.options);
  const chosen = new Set(Array.isArray(value) ? value : []);
  const toggle = (i) => {
    const next = new Set(chosen);
    if (next.has(i)) next.delete(i); else next.add(i);
    const list = [...next].sort((a, b) => a - b);
    onChange(list.length ? list : null);
  };
  return (
    <div className="exam__options" role="group" aria-labelledby={labelledBy}>
      <p className="t-xs t-muted">Bir nechta to‘g‘ri javob bo‘lishi mumkin. Hammasini belgilang.</p>
      {options.map((opt, i) => (
        <button
          key={i}
          type="button"
          role="checkbox"
          aria-checked={chosen.has(i)}
          className="option exam-option"
          data-multi="true"
          onClick={() => toggle(i)}
        >
          <span className="option__key" aria-hidden="true">{chosen.has(i) ? '✓' : letter(i)}</span>
          <span className="option__text"><MathText>{String(opt)}</MathText></span>
        </button>
      ))}
    </div>
  );
}

function NumericAnswer({ question, value, onChange, number }) {
  const id = `a-${question.id}`;
  const text = value === null || value === undefined ? '' : String(value);
  const valid = text.trim() === '' || /^[-+]?(\d+([.,]\d*)?|[.,]\d+)([eE][-+]?\d{1,3})?$/.test(text.trim());
  return (
    <div className="field exam-written-answer">
      <label className="label" htmlFor={id}>{number}-savol javobi (son)</label>
      <input
        id={id}
        className="input exam__numeric fig"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        maxLength={64}
        value={text}
        aria-invalid={!valid || undefined}
        aria-describedby={`${id}-help`}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
      />
      <p id={`${id}-help`} className={valid ? 'help' : 'help help--error'} role={valid ? undefined : 'alert'}>
        {valid ? 'Masalan: 12, -3,5 yoki 0.25' : 'Faqat son kiriting (masalan: 2,5)'}
      </p>
    </div>
  );
}

function WrittenAnswer({ question, value, onChange, maxLength = 2000 }) {
  const id = `a-${question.id}`;
  return (
    <div className="exam-written-answer">
      <label className="visually-hidden" htmlFor={id}>Javobingiz</label>
      <textarea id={id} className="textarea" maxLength={maxLength} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function EssayAnswer({ question, value, onChange }) {
  const id = `a-${question.id}`;
  const words = String(value ?? '').trim().split(/\s+/).filter(Boolean).length;
  return (
    <div className="exam-written-answer field">
      <label className="visually-hidden" htmlFor={id}>Esse matni</label>
      <textarea id={id} className="textarea exam__essay" maxLength={20000} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
      <p className="help fig" aria-live="polite">{words} so‘z</p>
    </div>
  );
}

function MultipartAnswer({ value, onChange, number }) {
  let parts = { a: '', b: '' };
  try { if (value) parts = typeof value === 'string' ? JSON.parse(value) : value; } catch { /* keep empty */ }
  return (
    <div className="exam-written-answer stack">
      {['a', 'b'].map((part) => (
        <label key={part} className="exam__ab">
          <span className="fig t-strong">{part})</span>
          <input
            className="input"
            type="text"
            maxLength={500}
            aria-label={`${number}-savol, ${part} qism javobi`}
            value={parts?.[part] ?? ''}
            onChange={(e) => onChange(JSON.stringify({ ...parts, [part]: e.target.value }))}
          />
        </label>
      ))}
    </div>
  );
}

const RENDERERS = {
  mcq: SingleChoice,
  matching: SingleChoice,
  true_false: TrueFalse,
  multi_select: MultiSelect,
  numeric: NumericAnswer,
  written: WrittenAnswer,
  multipart_ab: MultipartAnswer,
  essay: EssayAnswer,
};


export default function QuestionInput({ question, value, onChange, labelledBy, number }) {
  const Renderer = RENDERERS[question.question_type || 'mcq'] || SingleChoice;
  return <Renderer question={question} value={value} onChange={onChange} labelledBy={labelledBy} number={number} />;
}
