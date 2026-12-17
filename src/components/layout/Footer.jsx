import React from 'react';
import { TRANSLATIONS } from '../../data/translations';
import Wordmark from '../ui/Wordmark';
import '../../pages/LandingPage/Landing.css';

// Letter close: a sign-off line, then the few links a visitor still needs.
export default function Footer({ lang = 'uz', onOpenLegal }) {
  const t = (TRANSLATIONS[lang] || TRANSLATIONS.uz).footer;
  const legal = [['privacy', t.privacy], ['terms', t.terms], ['offer', t.offer]];
  return (
    <footer className="site-foot">
      <div className="container site-foot__inner">
        <p className="site-foot__signoff">{t.signoff}</p>
        <div className="site-foot__cols">
          <div className="stack stack-sm">
            <h2 className="t-small t-muted">{t.contact}</h2>
            <a className="link" href="https://t.me/prep189" target="_blank" rel="noopener noreferrer">Telegram: @prep189</a>
          </div>
          <div className="stack stack-sm">
            <h2 className="t-small t-muted">{t.legal}</h2>
            {legal.map(([type, label]) => (
              <a key={type} className="link" href={`/legal/${type}`} onClick={(e) => { if (onOpenLegal) { e.preventDefault(); onOpenLegal(type); } }}>{label}</a>
            ))}
          </div>
        </div>
        <div className="site-foot__base">
          <Wordmark href="/" />
          <span className="t-small t-muted">{t.rights}</span>
        </div>
      </div>
    </footer>
  );
}
