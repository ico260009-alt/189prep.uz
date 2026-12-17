import React, { useState } from 'react';
import { Send } from 'lucide-react';
import { getPlanCards, formatPrice, tierLabel } from '../../../data/plans';
import { isSubscriptionActive } from '../../../lib/entitlements';


// Subscription: the student's current access first, then the two Pro durations.
// Plans, prices and features come from src/data/plans.js (shared with the landing page).
export default function PricingView({ lang, user }) {
  const isUz = lang !== 'ru';
  const code = isUz ? 'uz' : 'ru';
  const cards = getPlanCards(code);
  const free = cards.find((c) => c.id === 'free');
  const paid = cards.filter((c) => c.id !== 'free');
  const [months, setMonths] = useState(1);
  const pro = paid.find((c) => c.months === months) || paid[0];

  const active = isSubscriptionActive(user);
  const until = user?.subscription_until ? new Date(user.subscription_until) : null;
  const fmt = (d) => d.toLocaleDateString(isUz ? 'uz-UZ' : 'ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div className="page fade-in">
      <header className="page-head">
        <div>
          <h1 className="t-page">{isUz ? 'Obuna' : 'Подписка'}</h1>
          <p>{isUz ? 'Pro bitta: 1 yoki 3 oyga. Imkoniyatlar bir xil, farqi muddat va narxda.' : 'Pro один: на 1 или 3 месяца. Возможности одинаковые, отличаются срок и цена.'}</p>
        </div>
      </header>

      <section className="panel sub-status" aria-labelledby="sub-status-title">
        <h2 id="sub-status-title" className="t-small t-muted">{isUz ? 'Hozirgi holat' : 'Сейчас'}</h2>
        {active ? (
          <p className="t-title"><span className="tag tag--ink">{tierLabel(user.subscription_tier, code)}</span> {isUz ? `${fmt(until)} gacha faol` : `активна до ${fmt(until)}`}</p>
        ) : (
          <p className="t-title">
            {free.name}
            {until && <span className="t-small t-muted"> {isUz ? `(Pro ${fmt(until)} da tugagan)` : `(Pro закончилась ${fmt(until)})`}</span>}
          </p>
        )}
        {active && <p className="t-small t-muted">{isUz ? 'Uzaytirsangiz, yangi muddat joriy muddat tugagan kundan boshlab qo‘shiladi.' : 'При продлении новый срок добавляется к дате окончания текущего.'}</p>}
      </section>

      <section className="section sub-plans" aria-label={isUz ? 'Ta’riflar' : 'Тарифы'}>
        <article className="l-plan-app panel">
          <h2 className="t-title t-strong">{free.name}</h2>
          <p className="sub-price"><span className="fig">0</span> <span className="t-small t-muted">UZS</span></p>
          <p className="t-small t-muted">{free.desc}</p>
          <ul className="sub-list">{free.features.map((f) => <li key={f}>{f}</li>)}</ul>
        </article>

        <article className="l-plan-app board">
          <div className="cluster cluster-between">
            <h2 className="t-title t-strong">Pro</h2>
            <div className="groove groove--board" role="group" aria-label={isUz ? 'Muddat' : 'Срок'}>
              {paid.map((p) => (
                <button key={p.id} type="button" aria-pressed={months === p.months} onClick={() => setMonths(p.months)}>{p.period}</button>
              ))}
            </div>
          </div>
          <p className="sub-price"><span className="fig">{formatPrice(pro.price, code)}</span> <span className="t-small t-muted">UZS / {pro.period}</span></p>
          <p className="t-small t-muted">{pro.desc}</p>
          <ul className="sub-list">{pro.features.map((f) => <li key={f}>{f}</li>)}</ul>
          <a className="btn btn--lg btn--block sub-buy" href="https://t.me/maxmuraliyev" target="_blank" rel="noopener noreferrer">
            <Send size={16} aria-hidden="true" /> {isUz ? 'Telegram orqali yozish' : 'Написать в Telegram'}
          </a>
        </article>
      </section>

      <section className="section prose" aria-labelledby="activation-title">
        <h2 id="activation-title">{isUz ? 'Obunani faollashtirish' : 'Активация подписки'}</h2>
        <p>{isUz ? 'Hozircha onlayn to‘lov ulanmagan. Telegram’da administratorga yozasiz, to‘lov kelishiladi va tasdiqlangach obuna qo‘lda faollashtiriladi.' : 'Онлайн-оплата пока не подключена. Вы пишете администратору в Telegram, договариваетесь об оплате, и после подтверждения подписка активируется вручную.'}</p>
        <p>{isUz ? 'Obuna avtomatik uzaytirilmaydi. Muddat kalendar oylarida hisoblanadi.' : 'Подписка не продлевается автоматически. Срок считается в календарных месяцах.'}</p>
      </section>
    </div>
  );
}
