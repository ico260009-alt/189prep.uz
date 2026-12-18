import React from 'react';

// The 189prep logo: the original ikat "189" in the platform's ink tones, then "PREP" set close beside it.
export default function Wordmark({ onClick, href, label = '189prep' }) {
  const inner = (
    <>
      <img className="wordmark__mark" src="/logo-189-ink.png" alt="" width="213" height="120" />
      <span aria-hidden="true">PREP</span>
    </>
  );
  if (href) return <a className="wordmark" href={href} aria-label={label}>{inner}</a>;
  return <button type="button" className="wordmark" onClick={onClick} aria-label={label}>{inner}</button>;
}
