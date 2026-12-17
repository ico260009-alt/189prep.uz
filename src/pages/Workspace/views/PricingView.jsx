import React from 'react';
import { Check, Shield, Zap, CreditCard } from 'lucide-react';
import { getPlanCards, formatPrice } from '../../../data/plans';

// Plans, prices and feature lists come from src/data/plans.js (shared with the landing page).
const getPlans = (isUz) => getPlanCards(isUz ? 'uz' : 'ru').map((card) => ({
  id: card.id,
  months: card.months,
  title: card.name,
  price: card.price,
  period: card.period,
  features: card.features,
  popular: card.popular,
  desc: card.desc,
}));

export default function PricingView({ lang }) {
  const isUz = lang === 'uz';
  const plans = getPlans(isUz);

  return (
    <div className="pricing-wrapper fade-in">
      <header className="dashboard-header" style={{ marginBottom: '40px', justifyContent: 'center', textAlign: 'center' }}>
        <div>
          <h1 className="dashboard-title">
            {isUz ? "Ta'riflar va To'lovlar" : 'Тарифы и Оплата'}
          </h1>
          <p className="dashboard-subtitle">
            {isUz ? "O'zingizga mos ta'rifni tanlang va maqsad sari olg'a qadam tashlang" : 'Выберите подходящий тариф и сделайте шаг к цели'}
          </p>
        </div>
      </header>

      <div className="pricing-grid">
        {plans.map((plan) => (
          <div key={plan.id} className={`pricing-card ${plan.popular ? 'recommended' : ''}`} style={{ display: 'flex', flexDirection: 'column' }}>
            {plan.popular && (
              <div className="recommended-badge">{isUz ? 'TAVSIYA ETILADI' : 'РЕКОМЕНДУЕТСЯ'}</div>
            )}
            
            <div className="pricing-header">
              <h2 className="plan-name">{plan.title}</h2>
              <p className="plan-desc">{plan.desc}</p>
              <div className="plan-price-wrap">
                <span className="plan-price">{formatPrice(plan.price, isUz ? 'uz' : 'ru')}</span>
                <span className="plan-period">UZS{plan.price === 0 ? '' : ` / ${plan.period}`}</span>
              </div>
            </div>

            <div className="pricing-features" style={{ flex: 1 }}>
              {plan.features.map((feature, idx) => (
                <div key={idx} className="feature-item">
                  <Check size={18} className="feature-icon" color="#2563EB" />
                  <span className="feature-text">{feature}</span>
                </div>
              ))}
            </div>

            <div className="pricing-actions">
              {plan.price === 0 ? (
                <button className="pricing-btn-primary" onClick={() => {}}>
                  {isUz ? 'Bepul Boshlash' : 'Начать бесплатно'}
                </button>
              ) : (
                <>
                  <a href="https://t.me/maxmuraliyev" target="_blank" rel="noopener noreferrer" style={{ textDecoration: 'none', display: 'block', width: '100%' }}>
                    <button className="pricing-btn-primary" style={{ width: '100%', cursor: 'pointer', background: '#2563EB' }}>
                      {isUz ? "Telegram orqali to'lov (Admin)" : "Оплата через Telegram (Админ)"}
                    </button>
                  </a>
                  <p style={{ fontSize: '12px', color: 'rgba(15, 23, 42, 0.5)', textAlign: 'center', margin: '8px 0 0 0', fontWeight: '600' }}>
                    {isUz ? "Tugmani bosib, adminga yozing va obunani faollashtiring." : "Нажмите кнопку, напишите админу и активируйте подписку."}
                  </p>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <div style={{ 
        marginTop: '64px', 
        padding: '32px', 
        background: '#FFFFFF', 
        borderRadius: '24px', 
        border: '1px solid rgba(15, 23, 42, 0.08)', 
        boxShadow: '0 4px 20px rgba(0,0,0,0.03)',
        maxWidth: '800px',
        marginLeft: 'auto',
        marginRight: 'auto',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '24px' }}>
          <Shield size={24} color="#2563EB" />
          <h3 style={{ fontSize: '20px', fontWeight: '800', color: '#0F172A', margin: 0, letterSpacing: '-0.5px' }}>
            {isUz ? "To'lov va faollashtirish" : 'Оплата и активация'}
          </h3>
        </div>
        
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', width: '100%' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', background: 'rgba(248, 250, 252, 0.8)', padding: '20px', borderRadius: '16px', border: '1px solid rgba(15, 23, 42, 0.04)', transition: 'all 0.2s', width: '100%', boxSizing: 'border-box' }}>
            <div style={{ marginBottom: '8px' }}>
              <CreditCard size={20} color="#2563EB" />
            </div>
            <h4 style={{ fontSize: '16px', color: '#0F172A', fontWeight: '700', margin: '0 0 6px 0' }}>
              {isUz ? 'To\'lov qanday amalga oshiriladi' : 'Как проходит оплата'}
            </h4>
            <p style={{ color: 'rgba(15, 23, 42, 0.6)', fontSize: '14px', lineHeight: '1.5', margin: 0, maxWidth: '600px' }}>
              {isUz ? 'Hozircha onlayn to\'lov tizimi ulanmagan. To\'lov Telegram orqali administrator bilan kelishiladi.' : 'Онлайн-оплата пока не подключена. Оплата согласовывается с администратором через Telegram.'}
            </p>
          </div>
          
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', background: 'rgba(248, 250, 252, 0.8)', padding: '20px', borderRadius: '16px', border: '1px solid rgba(15, 23, 42, 0.04)', transition: 'all 0.2s', width: '100%', boxSizing: 'border-box' }}>
            <div style={{ marginBottom: '8px' }}>
              <Zap size={20} color="#2563EB" />
            </div>
            <h4 style={{ fontSize: '16px', color: '#0F172A', fontWeight: '700', margin: '0 0 6px 0' }}>
              {isUz ? 'Obunani faollashtirish' : 'Активация подписки'}
            </h4>
            <p style={{ color: 'rgba(15, 23, 42, 0.6)', fontSize: '14px', lineHeight: '1.5', margin: 0, maxWidth: '600px' }}>
              {isUz ? 'To\'lov tasdiqlangach, obunangizni administrator qo\'lda faollashtiradi.' : 'После подтверждения оплаты администратор активирует подписку вручную.'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
