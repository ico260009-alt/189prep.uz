import React from 'react';

// The 189prep wordmark: the score "189" set as a pressed seal, then the name.
export default function Wordmark({ onClick, href, label = '189prep' }) {
  const inner = (
    <>
      <span className="wordmark__seal" aria-hidden="true">189</span>
      <span aria-hidden="true">prep</span>
    </>
  );
  if (href) return <a className="wordmark" href={href} aria-label={label}>{inner}</a>;
  return <button type="button" className="wordmark" onClick={onClick} aria-label={label}>{inner}</button>;
}
