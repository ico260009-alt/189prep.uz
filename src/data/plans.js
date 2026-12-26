// Subscription plans: the single source for the landing page pricing section, the in-app
// Pricing page and the admin plan editor.
//
// Product decision (December 2026, "Option A"): one paid tier, Pro, sold for two durations.
// Pro monthly and Pro quarterly give IDENTICAL access; only duration and price differ.
// Access itself is decided by shared/entitlements.js (tier 'pro', or the legacy 'plus',
// with subscription_until in the future); nothing here grants or checks access.
//
// PRICES (UZS): 1 month 99,000; 3 months 199,000. Confirmed by the business owner
// (December 2026). Change them only here - every pricing screen reads this list.

import { addCalendarMonths } from '../../shared/subscriptionRenewal.js';

export const PLANS = [
  { id: 'free', tier: 'free', months: 0, price: 0 },
  { id: 'pro_monthly', tier: 'pro', months: 1, price: 99000 },
  { id: 'pro_quarterly', tier: 'pro', months: 3, price: 199000 },
];

export const PAID_PLANS = PLANS.filter((p) => p.tier !== 'free');

// Only features that exist and are gated exactly like this in the code.
const COPY = {
  uz: {
    free: {
      name: 'Bepul',
      period: 'doimiy bepul',
      desc: "Platforma bilan tanishish uchun",
      features: [
        'Bepul mock testlar (cheklovsiz)',
        "Natijalar, to'g'ri javoblar va izohlar",
        'DTM 189 ballik hisoblash tizimi',
        'Har kuni 10 ta shaxsiy savol',
        'Mavzular bo‘yicha kuniga 20 ta mashq savoli',
        'Xatolarni takrorlash (kuniga 10 tagacha)',
        'Uchta eng zaif mavzu',
      ],
      btnText: 'Bepul boshlash',
    },
    paidFeatures: [
      'Barcha bepul imkoniyatlar',
      'Barcha PRO mock testlar',
      'Cheklanmagan mashq va takrorlash',
      'Shaxsiy o‘quv reja',
      'To‘liq tahlil va ball xaritasi',
      'Savollarga AI izohlari (kuniga 30 tagacha)',
      'AI ustoz (sun\'iy intellekt yordamchisi)',
      'AI esse tekshiruvi',
      'Natijalarning AI tahlili',
    ],
    pro_monthly: { name: 'Pro — 1 oy', period: '1 oy', desc: "Barcha Pro imkoniyatlariga 1 oylik kirish" },
    pro_quarterly: { name: 'Pro — 3 oy', period: '3 oy', desc: "Barcha Pro imkoniyatlariga 3 oylik kirish. Imkoniyatlar 1 oylik bilan bir xil." },
    btnBuy: 'Sotib olish',
  },
  ru: {
    free: {
      name: 'Бесплатный',
      period: 'навсегда',
      desc: 'Для знакомства с платформой',
      features: [
        'Бесплатные пробные тесты (без ограничений)',
        'Результаты, правильные ответы и объяснения',
        'Расчет по шкале ГЦТ 189 баллов',
        '10 персональных вопросов каждый день',
        'Практика по темам: 20 вопросов в день',
        'Повторение ошибок (до 10 в день)',
        'Три самые слабые темы',
      ],
      btnText: 'Начать бесплатно',
    },
    paidFeatures: [
      'Все бесплатные возможности',
      'Все PRO пробные тесты',
      'Практика и повторение без ограничений',
      'Личный учебный план',
      'Полная аналитика и карта баллов',
      'ИИ-объяснения вопросов (до 30 в день)',
      'ИИ-наставник (помощник на основе ИИ)',
      'Проверка эссе с помощью ИИ',
      'ИИ-анализ результатов',
    ],
    pro_monthly: { name: 'Pro — 1 месяц', period: '1 месяц', desc: 'Доступ ко всем возможностям Pro на 1 месяц' },
    pro_quarterly: { name: 'Pro — 3 месяца', period: '3 месяца', desc: 'Доступ ко всем возможностям Pro на 3 месяца. Возможности такие же, как в тарифе на 1 месяц.' },
    btnBuy: 'Купить',
  },
};

export function formatPrice(price, lang) {
  if (price === 0) return '0';
  // uz pages have always shown "99,000"; ru pages "99 000".
  return lang === 'ru' ? price.toLocaleString('ru-RU').replace(/\u00a0/g, ' ') : price.toLocaleString('en-US');
}

// Cards for the pricing sections, in display order.
export function getPlanCards(lang) {
  const c = COPY[lang === 'ru' ? 'ru' : 'uz'];
  return PLANS.map((plan) => {
    const isFree = plan.tier === 'free';
    const text = isFree ? c.free : c[plan.id];
    return {
      id: plan.id,
      tier: plan.tier,
      months: plan.months,
      price: plan.price,
      priceLabel: `${formatPrice(plan.price, lang)} UZS`,
      name: text.name,
      period: text.period,
      desc: text.desc,
      features: isFree ? c.free.features : c.paidFeatures,
      btnText: isFree ? c.free.btnText : c.btnBuy,
      popular: plan.id === 'pro_monthly',
    };
  });
}

// Expiry of a paid plan started at `from`: calendar months in Tashkent time, clamped to
// the end of shorter months (31 Jan + 1 month = end of February). Renewals of an active
// subscription start from its current expiry - see shared/subscriptionRenewal.js.
export function planExpiry(planId, from = new Date()) {
  const plan = PLANS.find((p) => p.id === planId);
  if (!plan || plan.months === 0) return null;
  return addCalendarMonths(from, plan.months);
}

// Label for a stored subscription_tier. 'plus' is the legacy name of the same paid access.
export function tierLabel(tier, lang = 'uz') {
  if (tier === 'pro') return 'Pro';
  if (tier === 'plus') return lang === 'ru' ? 'Pro (ранее Plus)' : 'Pro (eski Plus)';
  return lang === 'ru' ? 'Бесплатный' : 'Bepul';
}
