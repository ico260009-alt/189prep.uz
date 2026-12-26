import React from 'react';
import './odometer.css';

// A number whose digits roll like a mechanical counter when it changes. Characters are
// keyed from the right, so "99,000" -> "199,000" rolls the shared digits and only adds the
// new leading one. Screen readers get the plain value; the rolling strips are hidden.
const STRIP = '0123456789';

export default function Odometer({ value, className = '' }) {
  const chars = String(value).split('');
  return (
    <span className={`odo ${className}`}>
      <span className="visually-hidden">{value}</span>
      <span className="odo__track" aria-hidden="true">
        {chars.map((ch, i) => {
          const key = chars.length - i;   // position from the right
          if (!/\d/.test(ch)) return <span key={`s${key}`} className="odo__sep">{ch}</span>;
          return (
            <span key={`d${key}`} className="odo__col">
              <span className="odo__strip" style={{ '--n': Number(ch) }}>
                {STRIP.split('').map((d) => <span key={d}>{d}</span>)}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
