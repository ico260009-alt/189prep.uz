// Subscription plans: the single source for the landing page pricing section, the in-app
// Pricing page and the admin plan editor.
//
// Product decision (December 2026, "Option A"): one paid tier, Pro, sold for two durations.
// Pro monthly and Pro quarterly give IDENTICAL access; only duration and price differ.
// Access itself is decided by shared/entitlements.js (tier 'pro', or the legacy 'plus',
// with subscription_until in the future); nothing here grants or checks access.
//
// PRICES: these are the prices that were already published for a 1-month and a 3-month
// plan (formerly "Plus" and "Pro"). They were not invented here and must be confirmed by
// the business owner before publication - see docs/redesign/decisions.md.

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
      ],
      btnText: 'Bepul boshlash',
    },
    paidFeatures: [
      'Barcha bepul imkoniyatlar',
      'Barcha PRO mock testlar',
      'AI ustoz (sun\'iy intellekt yordamchisi)',
      'AI esse tekshiruvi',
      'Natijalar tarixi va AI tahlili',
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
      ],
      btnText: 'Начать бесплатно',
    },
    paidFeatures: [
      'Все бесплатные возможности',
      'Все PRO пробные тесты',
      'ИИ-наставник (помощник на основе ИИ)',
      'Проверка эссе с помощью ИИ',
      'История результатов и ИИ-анализ',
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

// Expiry for a newly activated paid plan: `months` calendar months from `from`.
export function planExpiry(planId, from = new Date()) {
  const plan = PLANS.find((p) => p.id === planId);
  if (!plan || plan.months === 0) return null;
  const d = new Date(from.getTime());
  d.setMonth(d.getMonth() + plan.months);
  return d;
}

// Label for a stored subscription_tier. 'plus' is the legacy name of the same paid access.
export function tierLabel(tier, lang = 'uz') {
  if (tier === 'pro') return 'Pro';
  if (tier === 'plus') return lang === 'ru' ? 'Pro (ранее Plus)' : 'Pro (eski Plus)';
  return lang === 'ru' ? 'Бесплатный' : 'Bepul';
}
