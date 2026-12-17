import React, { useEffect, useRef, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { TRANSLATIONS } from '../../data/translations';
import Wordmark from '../ui/Wordmark';
import '../../pages/LandingPage/Landing.css';
import LangSwitch from '../ui/LangSwitch';

// Public bar: retracts while reading down, returns on the way up.
export default function Navbar({ lang, setLang, onStartTest }) {
  const t = (TRANSLATIONS[lang] || TRANSLATIONS.uz).nav;
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setHidden(y > 120 && y > lastY.current);
      lastY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const links = [['how', t.how], ['formats', t.formats], ['pricing', t.pricing], ['faq', t.faq]];

  return (
    <header className={`site-bar${hidden && !open ? ' is-hidden' : ''}`}>
      <div className="container site-bar__inner">
        <Wordmark href="/" />
        <nav className="site-bar__links" aria-label={t.menu}>
          {links.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
        </nav>
        <div className="site-bar__actions">
          <span className="site-bar__lang"><LangSwitch lang={lang} setLang={setLang} /></span>
          <button type="button" className="btn btn--ghost site-bar__login" onClick={() => onStartTest()}>{t.login}</button>
          <button type="button" className="btn btn--primary" onClick={() => onStartTest()}>{t.start}</button>
          <button type="button" className="btn btn--icon btn--ghost site-bar__toggle" aria-expanded={open} aria-controls="site-menu" aria-label={t.menu} onClick={() => setOpen((v) => !v)}>
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>
      {open && (
        <div id="site-menu" className="site-menu container">
          <nav aria-label={t.menu} className="stack stack-sm">
            {links.map(([id, label]) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)}>{label}</a>)}
          </nav>
          <LangSwitch lang={lang} setLang={setLang} />
          <button type="button" className="btn btn--block" onClick={() => onStartTest()}>{t.login}</button>
        </div>
      )}
    </header>
  );
}
