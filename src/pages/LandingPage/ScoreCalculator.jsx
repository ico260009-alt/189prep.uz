import React, { useState } from 'react';
import { Calculator } from 'lucide-react';
import Odometer from '../../components/ui/Odometer';
import { DTM_BLOCKS as BLOCKS, formatTenths as fmt } from './dtmBlocks';

const MAX_TENTHS = BLOCKS.reduce((s, b) => s + b.tenths * b.max, 0);

// The DTM scale the platform grades with (weights and their check live in dtmBlocks.js).
export default function ScoreCalculator({ c }) {
  const [counts, setCounts] = useState({ main: 24, second: 20, core: 25 });
  const totalTenths = BLOCKS.reduce((s, b) => s + counts[b.key] * b.tenths, 0);
  const total = fmt(totalTenths);

  return (
    <section className="calc stock" aria-labelledby="calc-title">
      <div className="calc__head">
        <h2 id="calc-title" className="calc__title"><Calculator size={16} aria-hidden="true" /> {c.title}</h2>
        <span className="t-xs t-muted">{c.scale}</span>
      </div>

      <div className="calc__total">
        <Odometer value={total} className="calc__odo fig" />
        <span className="fig t-muted calc__of">/ 189</span>
      </div>

      {/* One track of 189 points: each block owns its share, filled by what it earned. */}
      <div className="calc__bar" aria-hidden="true">
        {BLOCKS.map((b) => (
          <span key={b.key} className={`calc__seg calc__seg--${b.key}`} style={{ flexGrow: b.tenths * b.max }}>
            <span style={{ transform: `scaleX(${counts[b.key] / b.max})` }} />
          </span>
        ))}
      </div>

      <div className="calc__rows">
        {BLOCKS.map((b) => {
          const pts = fmt(counts[b.key] * b.tenths);
          const label = c.blocks[b.key];
          return (
            <div key={b.key} className={`calc__row calc__row--${b.key}`}>
              <label htmlFor={`calc-${b.key}`} className="calc__label">
                <span className="calc__dot" aria-hidden="true" />
                <span>{label}</span>
                <span className="t-xs t-muted fig">{counts[b.key]} × {(b.tenths / 10).toFixed(1).replace('.', ',')}</span>
              </label>
              <span className="fig calc__pts">{pts}</span>
              <input
                id={`calc-${b.key}`}
                type="range"
                className="calc__range"
                min="0"
                max={b.max}
                step="1"
                value={counts[b.key]}
                style={{ '--fill': `${(counts[b.key] / b.max) * 100}%` }}
                aria-valuetext={`${counts[b.key]} / ${b.max} ${c.correct}, ${pts} ${c.points}. ${c.total}: ${total} ${c.points}`}
                onChange={(e) => setCounts((s) => ({ ...s, [b.key]: Number(e.target.value) }))}
              />
            </div>
          );
        })}
      </div>

      <div className="calc__foot">
        <button type="button" className="link t-xs" onClick={() => setCounts({ main: 30, second: 30, core: 30 })} disabled={totalTenths === MAX_TENTHS}>{c.max}</button>
        <span className="t-xs t-muted">{c.note}</span>
      </div>
    </section>
  );
}
