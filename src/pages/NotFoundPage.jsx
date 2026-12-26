import React from 'react';
import { useNavigate } from 'react-router-dom';
import Wordmark from '../components/ui/Wordmark';

export default function NotFoundPage({ lang = 'uz' }) {
  const ru = lang === 'ru';
  const navigate = useNavigate();
  return (
    <main className="page-state">
      <div className="state state--center">
        <Wordmark href="/" />
        <p className="fig result-figure" aria-hidden="true">404</p>
        <h1 className="state__title">{ru ? 'Страница не найдена' : 'Sahifa topilmadi'}</h1>
        <p className="state__body">{ru ? 'Такой страницы нет, или у вас нет к ней доступа.' : "Siz qidirayotgan sahifa mavjud emas yoki sizda unga kirish huquqi yo'q."}</p>
        <button type="button" className="btn btn--primary" onClick={() => navigate('/')}>{ru ? 'На главную' : 'Bosh sahifaga qaytish'}</button>
      </div>
    </main>
  );
}
