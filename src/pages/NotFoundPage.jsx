import React from 'react';
import { useNavigate } from 'react-router-dom';
import Wordmark from '../components/ui/Wordmark';

export default function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <main className="page-state">
      <div className="state state--center">
        <Wordmark href="/" />
        <p className="fig result-figure" aria-hidden="true">404</p>
        <h1 className="state__title">Sahifa topilmadi</h1>
        <p className="state__body">Siz qidirayotgan sahifa mavjud emas yoki sizda unga kirish huquqi yo'q.</p>
        <button type="button" className="btn btn--primary" onClick={() => navigate('/')}>Bosh sahifaga qaytish</button>
      </div>
    </main>
  );
}
