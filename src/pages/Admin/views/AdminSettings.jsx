import React from 'react';
import { PLANS, formatPrice } from '../../../data/plans';
import { PageHead } from '../../../components/ui/States';

// Read-only: the platform has no settings table, so nothing here pretends to save.
// Each row says where the value really lives and how it is changed.
export default function AdminSettings() {
  const paid = PLANS.filter((p) => p.tier !== 'free');
  return (
    <div className="page fade-in">
      <PageHead
        title="Sozlamalar"
        lead="Platforma sozlamalari kodda va Supabase’da saqlanadi. Bu sahifa ularning qayerda ekanini ko‘rsatadi, o‘zgartirish shu joylarda qilinadi."
      />

      <div className="grid-2">
        <section className="panel" aria-labelledby="set-plans">
          <h2 id="set-plans" className="t-section panel__head">Ta’riflar va narxlar</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Ta’rif</th><th scope="col" className="num">Muddat</th><th scope="col" className="num">Narx</th></tr></thead>
              <tbody>
                {paid.map((p) => (
                  <tr key={p.id}>
                    <td>Pro</td>
                    <td className="num fig">{p.months} oy</td>
                    <td className="num fig">{formatPrice(p.price, 'uz')} UZS</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="t-small t-muted section-tight">
            Manba: <code>src/data/plans.js</code>. Narx o‘zgarsa, oferta matni ham yangilanishi kerak.
          </p>
        </section>

        <section className="panel" aria-labelledby="set-where">
          <h2 id="set-where" className="t-section panel__head">Qayerda boshqariladi</h2>
          <dl className="kv">
            <dt>Obuna berish va uzaytirish</dt>
            <dd>Foydalanuvchilar bo‘limi, foydalanuvchi kartasi</dd>
            <dt>Admin huquqi</dt>
            <dd>Foydalanuvchilar bo‘limi; har o‘zgarish audit jurnaliga yoziladi</dd>
            <dt>Kirish va parollar</dt>
            <dd>Supabase Auth paneli</dd>
            <dt>Ma’lumotlarga ruxsat</dt>
            <dd>Supabase RLS siyosatlari, <code>supabase/migrations</code></dd>
            <dt>To‘lov bo‘yicha aloqa</dt>
            <dd>Telegram @maxmuraliyev</dd>
            <dt>Muhit</dt>
            <dd className="fig">{import.meta.env.MODE}</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
