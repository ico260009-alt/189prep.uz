import React, { useEffect, useRef, useState } from 'react';
import { Clock, Flag, NotebookPen, Sparkles, TrendingUp, RotateCcw } from 'lucide-react';
import { TRANSLATIONS } from '../../data/translations';

// The board beside the sign-in and registration forms: pieces of the real platform laid
// out as paper cards, so the page shows what the account opens. Every figure here is
// sample data and is labelled as such; facts (189-point DTM scale and its 93/63/33 split,
// the 75-point Milliy estimate, server-side grading, AI tutor on Pro) match the product.

const COPY = {
  uz: {
    sample: 'Namuna ma’lumotlar. Sizning natijalaringiz kabinetda ko‘rinadi.',
    login: {
      eyebrow: 'Qaytganingizdan xursandmiz',
      title: 'Tayyorgarlik to‘xtagan joyidan davom etadi.',
      trend: 'Natijalar dinamikasi', trendNote: '6 ta DTM mockida', target: 'Maqsad',
      gained: '+38 ball',
      resume: 'Davom etilmoqda', resumeSubject: 'Matematika', left: 'qoldi', answered: '23 / 30 javob',
      mistakes: 'Xatolar daftari', mistakesCount: '12 ta savol qayta ishlashga tayyor',
      subjects: [['Matematika', 5], ['Ona tili', 4], ['Tarix', 3]], retry: 'Qayta ishlash',
    },
    register: {
      eyebrow: 'Bepul hisob · 1 daqiqa',
      steps: [
        { title: 'Vaqtli mock', body: 'Taymer, savollar xaritasi, shubhali savolni belgilash.' },
        { title: 'Ball serverda', body: 'DTM — 189 ball: 93 + 63 + 33. Har bir xato izoh bilan.' },
        { title: 'AI ustoz', body: 'Pro obunada savol bo‘yicha tushuntirish va esse tekshiruvi.' },
      ],
      mockSubject: 'Matematika', left: 'qoldi', flagged: 'Belgilangan',
      result: 'DTM natija', parts: ['Asosiy fan', 'Ikkinchi fan', 'Majburiy fanlar'],
      tutor: 'AI ustoz', pro: 'Pro',
      formats: 'Imtihonlar',
    },
  },
  ru: {
    sample: 'Пример данных. Ваши результаты появятся в кабинете.',
    login: {
      eyebrow: 'С возвращением',
      title: 'Подготовка продолжится с того места, где вы остановились.',
      trend: 'Динамика результатов', trendNote: 'за 6 моков ДТМ', target: 'Цель',
      gained: '+38 баллов',
      resume: 'В процессе', resumeSubject: 'Математика', left: 'осталось', answered: '23 / 30 ответов',
      mistakes: 'Тетрадь ошибок', mistakesCount: '12 вопросов готовы к повтору',
      subjects: [['Математика', 5], ['Родной язык', 4], ['История', 3]], retry: 'Повторить',
    },
    register: {
      eyebrow: 'Бесплатный аккаунт · 1 минута',
      steps: [
        { title: 'Мок на время', body: 'Таймер, карта вопросов, пометка сомнительных.' },
        { title: 'Балл на сервере', body: 'ДТМ — 189 баллов: 93 + 63 + 33. Каждая ошибка с разбором.' },
        { title: 'AI-репетитор', body: 'В Pro: объяснение по вопросу и проверка эссе.' },
      ],
      mockSubject: 'Математика', left: 'осталось', flagged: 'Помечено',
      result: 'Результат ДТМ', parts: ['Основной предмет', 'Второй предмет', 'Обязательные'],
      tutor: 'AI-репетитор', pro: 'Pro',
      formats: 'Экзамены',
    },
  },
};

// Six sample DTM mocks out of 189, and the student's target.
const SCORES = [118, 126, 124, 139, 147, 156];
const TARGET = 170;

function TrendChart({ label, targetLabel }) {
  const w = 460; const h = 132; const pad = 8;
  const min = 100; const max = 189;
  const x = (i) => pad + (i * (w - pad * 2)) / (SCORES.length - 1);
  const y = (v) => h - pad - ((v - min) / (max - min)) * (h - pad * 2);
  const line = SCORES.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(SCORES.length - 1)},${h} L${x(0)},${h} Z`;
  return (
    <svg className="trend" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line className="trend__target" x1={pad} x2={w - pad} y1={y(TARGET)} y2={y(TARGET)} />
      <text className="trend__target-label" x={w - pad} y={y(TARGET) - 5} textAnchor="end">{targetLabel} {TARGET}</text>
      <path className="trend__area" d={area} fill="url(#trend-fill)" />
      <path className="trend__line" d={line} pathLength="1" />
      {SCORES.map((v, i) => (
        <circle key={i} className={`trend__dot${i === SCORES.length - 1 ? ' trend__dot--last' : ''}`} cx={x(i)} cy={y(v)} r={i === SCORES.length - 1 ? 4.5 : 2.5} style={{ '--i': i }} />
      ))}
    </svg>
  );
}

function LoginBoard({ c }) {
  return (
    <div className="showcase__stage showcase__stage--login" aria-hidden="true">
      <div className="show-card show-card--trend" style={{ '--r': '-1.5deg', '--d': '80ms' }}>
        <div className="show-card__head">
          <span className="show-card__label"><TrendingUp size={14} /> {c.trend}</span>
          <span className="t-xs t-muted">{c.trendNote}</span>
        </div>
        <div className="show-card__score">
          <span className="fig">{SCORES.at(-1)}</span><span className="fig t-muted"> / 189</span>
          <span className="show-card__delta">{c.gained}</span>
        </div>
        <TrendChart label={c.trend} targetLabel={c.target} />
      </div>

      <div className="show-card show-card--resume" style={{ '--r': '2deg', '--d': '220ms' }}>
        <span className="show-card__label"><Clock size={14} /> {c.resume}</span>
        <div className="show-card__row">
          <span className="t-strong">{c.resumeSubject}</span>
          <span className="fig show-card__timer">38:12 <span className="t-xs t-muted">{c.left}</span></span>
        </div>
        <div className="show-bar"><span style={{ width: `${(23 / 30) * 100}%` }} /></div>
        <span className="t-xs t-muted">{c.answered}</span>
      </div>

      <div className="show-card show-card--mistakes" style={{ '--r': '-2.5deg', '--d': '360ms' }}>
        <span className="show-card__label"><NotebookPen size={14} /> {c.mistakes}</span>
        <p className="t-small t-strong">{c.mistakesCount}</p>
        <ul className="show-chips">
          {c.subjects.map(([name, n]) => <li key={name}>{name} <span className="fig">{n}</span></li>)}
        </ul>
        <span className="show-card__action"><RotateCcw size={13} /> {c.retry}</span>
      </div>
    </div>
  );
}

const PARTS = [[71, 93], [48, 63], [28, 33]];   // 71 + 48 + 28 = 147

function RegisterBoard({ c, sheet, active }) {
  const cells = Array.from({ length: 20 }, (_, i) => i + 1);
  const done = new Set([1, 2, 3, 4, 5, 6, 8, 9, 11, 12, 13]);
  const total = PARTS.reduce((s, [v]) => s + v, 0);
  return (
    <div className="showcase__stage showcase__stage--register" data-active={active} aria-hidden="true">
      <div className={`show-card show-card--mock${active === 0 ? ' is-active' : ''}`} style={{ '--r': '-3deg', '--d': '80ms' }}>
        <div className="show-card__row">
          <span className="t-strong">{c.mockSubject}</span>
          <span className="fig show-card__timer">38:12 <span className="t-xs t-muted">{c.left}</span></span>
        </div>
        <div className="show-grid">
          {cells.map((n) => <span key={n} className={`show-cell fig${done.has(n) ? ' is-done' : ''}${n === 7 ? ' is-current' : ''}${n === 10 ? ' is-flag' : ''}`}>{n}</span>)}
        </div>
        <span className="t-xs t-muted show-card__flag"><Flag size={12} /> {c.flagged}: 10</span>
      </div>

      <div className={`show-card show-card--result${active === 1 ? ' is-active' : ''}`} style={{ '--r': '2.5deg', '--d': '200ms' }}>
        <span className="show-card__label">{c.result}</span>
        <div className="show-card__score"><span className="fig">{total}</span><span className="fig t-muted"> / 189</span></div>
        <div className="show-parts">
          {PARTS.map(([v, max], i) => (
            <div key={i} className="show-part">
              <span className="t-xs">{c.parts[i]}</span>
              <span className="show-bar"><span style={{ width: `${(v / max) * 100}%` }} /></span>
              <span className="fig t-xs t-muted">{v}/{max}</span>
            </div>
          ))}
        </div>
      </div>

      <div className={`show-card show-card--tutor${active === 2 ? ' is-active' : ''}`} style={{ '--r': '-1deg', '--d': '320ms' }}>
        <div className="show-card__head">
          <span className="show-card__label"><Sparkles size={14} /> {c.tutor}</span>
          <span className="show-tag">{c.pro}</span>
        </div>
        <p className="show-bubble show-bubble--q t-small">{sheet.tutorQ}</p>
        <p className="show-bubble t-small">{sheet.tutorA}</p>
      </div>
    </div>
  );
}

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function AuthShowcase({ variant = 'login', lang = 'uz' }) {
  const ru = lang === 'ru';
  const copy = COPY[ru ? 'ru' : 'uz'];
  const t = TRANSLATIONS[ru ? 'ru' : 'uz'];
  const [active, setActive] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  const paused = useRef(false);

  // Registration: the three steps take turns at the front. Pauses on hover/focus and when
  // the tab is hidden, stops for good once the student picks a step (WCAG 2.2.2: moving
  // content can be stopped), and never runs with reduced motion.
  useEffect(() => {
    if (variant !== 'register' || !autoplay || prefersReducedMotion()) return undefined;
    const id = setInterval(() => {
      if (!paused.current && document.visibilityState === 'visible') setActive((a) => (a + 1) % 3);
    }, 4200);
    return () => clearInterval(id);
  }, [variant, autoplay]);

  const pick = (i) => { setAutoplay(false); setActive(i); };

  const c = copy[variant];
  const formats = t.formats?.rows?.map((r) => r.exam) || ['DTM', 'Milliy sertifikat'];

  return (
    <aside
      className={`showcase showcase--${variant}`}
      aria-label={ru ? 'Что внутри 189prep' : '189prep ichida nima bor'}
      onMouseEnter={() => { paused.current = true; }}
      onMouseLeave={() => { paused.current = false; }}
      onFocus={() => { paused.current = true; }}
      onBlur={() => { paused.current = false; }}
    >
      <span className="showcase__numeral" aria-hidden="true">189</span>
      <div className="showcase__text">
        <span className="showcase__eyebrow">{c.eyebrow}</span>
        <p className="showcase__title">{variant === 'login' ? c.title : t.hero.title}</p>
      </div>

      {variant === 'login' ? <LoginBoard c={c} /> : <RegisterBoard c={c} sheet={t.sheet} active={active} />}

      {variant === 'register' ? (
        <>
          <ol className="showcase__steps">
            {c.steps.map((s, i) => (
              <li key={s.title}>
                <button type="button" className={active === i ? 'is-active' : ''} aria-pressed={active === i} onClick={() => pick(i)}>
                  <span className="fig showcase__step-n">{String(i + 1).padStart(2, '0')}</span>
                  <span><span className="showcase__step-title">{s.title}</span><span className="showcase__step-body">{s.body}</span></span>
                </button>
              </li>
            ))}
          </ol>
          <ul className="showcase__formats" aria-label={c.formats}>
            {formats.map((f) => <li key={f}>{f}</li>)}
          </ul>
        </>
      ) : null}

      <p className="showcase__caption">{copy.sample}</p>
    </aside>
  );
}
