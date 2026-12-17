import React from 'react';
import { Lock } from 'lucide-react';

// What a free account sees in place of a Pro feature: what it is, where to get it.
export default function ProGate({ lang, title, body, onNavigate, heading }) {
  const ru = lang === 'ru';
  return (
    <div className="page fade-in">
      <header className="page-head"><div><h1 className="t-page">{heading}</h1></div></header>
      <section className="panel stack locked">
        <Lock size={20} aria-hidden="true" />
        <h2 className="t-title t-strong">{title}</h2>
        <p className="t-muted">{body}</p>
        <div className="cluster">
          <button type="button" className="btn btn--primary" onClick={() => onNavigate('pricing')}>{ru ? 'Посмотреть Pro' : 'Pro bilan tanishish'}</button>
          <button type="button" className="btn btn--ghost" onClick={() => onNavigate('dashboard')}>{ru ? 'На главную' : 'Bosh sahifa'}</button>
        </div>
      </section>
    </div>
  );
}
