import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Send } from 'lucide-react';
import { TRANSLATIONS } from '../../data/translations';
import { PLANS } from '../../data/plans';
import AnswerSheet from './AnswerSheet';
import Odometer from '../../components/ui/Odometer';
import ScoreCalculator from './ScoreCalculator';
import WarmUp from './WarmUp';
import './Landing.css';

// Thousands grouped with a narrow space: a comma would read as a decimal mark in Russian.
const fmtUzs = (n) => Math.round(n).toLocaleString('en-US').replace(/,/g, '\u202F');
const monthly = PLANS.find((p) => p.months === 1)?.price;

const TELEGRAM = 'https://t.me/maxmuraliyev';

export default function LandingPage({ lang, onStartTest }) {
  const t = TRANSLATIONS[lang] || TRANSLATIONS.uz;
  const [step, setStep] = useState(0);
  const [months, setMonths] = useState(1);
  const stepRefs = useRef([]);

  useEffect(() => { document.title = t.meta.title; }, [t]);

  // The pinned sheet follows the panel in the middle of the screen.
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setStep(Number(e.target.dataset.step)); });
    }, { rootMargin: '-45% 0px -45% 0px' });
    stepRefs.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  const free = t.pricing.plans.find((p) => p.id === 'free');
  const pro = t.pricing.plans.find((p) => p.months === months && p.id !== 'free');
  const proPrice = PLANS.find((p) => p.months === months && p.tier !== 'free').price;
  const saving = monthly * months - proPrice;   // against buying 1 month at a time

  return (
    <>
      <section className="l-hero container" aria-labelledby="hero-title">
        <div className="l-hero__main">
          <h1 id="hero-title" className="l-hero__title">{t.hero.title}</h1>
          <p className="lead">{t.hero.lead}</p>
          <div className="cluster">
            <button type="button" className="btn btn--primary btn--lg" onClick={() => onStartTest()}>{t.nav.start}</button>
            <a className="btn btn--lg" href="#pricing">{t.hero.secondary}</a>
          </div>
          <p className="t-small t-muted">{t.hero.terms}</p>
        </div>
        <div className="l-hero__side">
          <ScoreCalculator c={t.calc} />
        </div>
      </section>

      <section id="how" className="l-pinned desk" aria-labelledby="how-title">
        <div className="container l-pinned__grid">
          <div className="l-pinned__visual">
            <AnswerSheet t={t.sheet} step={step} />
          </div>
          <div className="l-pinned__steps">
            <h2 id="how-title" className="t-section">{t.how.title}</h2>
            <ol className="l-steps">
              {t.how.steps.map((s, i) => (
                <li key={s.title} ref={(el) => { stepRefs.current[i] = el; }} data-step={i} className={step === i ? 'is-current' : ''}>
                  <span className="fig t-muted">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <h3>{s.title}</h3>
                    <p>{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <WarmUp w={t.warmup} onStart={onStartTest} />

      <section id="formats" className="l-section container" aria-labelledby="formats-title">
        <div className="l-section__head">
          <h2 id="formats-title" className="t-page">{t.formats.title}</h2>
          <p className="t-muted">{t.formats.lead}</p>
        </div>
        <div className="table-wrap">
          <table className="table table--stack l-formats">
            <thead>
              <tr><th scope="col">{t.formats.head.exam}</th><th scope="col">{t.formats.head.scale}</th><th scope="col">{t.formats.head.how}</th></tr>
            </thead>
            <tbody>
              {t.formats.rows.map((r) => (
                <tr key={r.exam}>
                  <th scope="row" data-label={t.formats.head.exam}>{r.exam}</th>
                  <td data-label={t.formats.head.scale}>{r.scale}</td>
                  <td data-label={t.formats.head.how}>{r.how}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="pricing" className="l-section l-pricing" aria-labelledby="pricing-title">
        <div className="container">
          <div className="l-section__head">
            <h2 id="pricing-title" className="t-page">{t.pricing.title}</h2>
            <p className="t-muted">{t.pricing.lead}</p>
          </div>
          <div className="l-pricing__grid">
            <article className="l-plan">
              <h3 className="t-title">{free.name}</h3>
              <p className="l-plan__price"><span className="fig">0</span> <span className="t-muted">UZS</span></p>
              <p className="t-muted t-small">{free.desc}</p>
              <ul className="l-plan__list">{free.features.map((f) => <li key={f}>{f}</li>)}</ul>
              <button type="button" className="btn btn--lg btn--block" onClick={() => onStartTest()}>{t.nav.start}</button>
            </article>
            <article className="l-plan l-plan--pro board">
              <div className="cluster cluster-between">
                <h3 className="t-title">Pro</h3>
                <div className="groove l-plan__switch" role="group" aria-label={t.pricing.period}>
                  {t.pricing.plans.filter((p) => p.id !== 'free').map((p) => (
                    <button key={p.id} type="button" aria-pressed={months === p.months} onClick={() => setMonths(p.months)}>{p.period}</button>
                  ))}
                </div>
              </div>
              <p className="l-plan__price l-plan__price--big"><Odometer value={fmtUzs(proPrice)} className="fig" /> <span className="t-muted l-plan__per">UZS / {pro.period}</span></p>
              <p className="l-value">
                <span className="l-value__day"><span className="fig">≈ {fmtUzs(proPrice / (months * 30))}</span> UZS {t.value.perDay}</span>
                {saving > 0 && <span className="l-value__save" title={t.value.vs}>{t.value.save.replace('{x}', fmtUzs(saving))} <span className="fig">−{Math.round((saving / (monthly * months)) * 100)}%</span></span>}
              </p>
              <p className="t-muted t-small">{pro.desc}</p>
              <ul className="l-plan__list">{pro.features.map((f) => <li key={f}>{f}</li>)}</ul>
              <a className="btn btn--lg btn--block" href={TELEGRAM} target="_blank" rel="noopener noreferrer"><Send size={16} /> {t.pricing.telegram}</a>
            </article>
          </div>
          <div className="l-pay">
            <h3 className="t-title">{t.pricing.payTitle}</h3>
            <p className="t-muted">{t.pricing.pay}</p>
          </div>
        </div>
      </section>

      <section id="faq" className="l-section container l-faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className="t-page">{t.faq.title}</h2>
        <div className="divided">
          {t.faq.items.map((item) => (
            <details key={item.q} className="l-faq__item">
              <summary><span>{item.q}</span><ChevronDown size={18} aria-hidden="true" /></summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="l-close container" aria-labelledby="close-title">
        <h2 id="close-title" className="t-page">{t.close.title}</h2>
        <button type="button" className="btn btn--primary btn--lg" onClick={() => onStartTest()}>{t.close.action}</button>
      </section>
    </>
  );
}
