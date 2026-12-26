import { useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

const TEXT = {
  practice_limit: ["Bugungi bepul mashq savollari tugadi.", 'Бесплатные вопросы на сегодня закончились.'],
  review_limit: ["Bugungi bepul takrorlash limiti tugadi.", 'Бесплатный лимит повторений на сегодня исчерпан.'],
  no_questions: ["Bu tanlov bo‘yicha hozircha savol yo‘q. Boshqa mavzuni tanlang.", 'По этому выбору пока нет вопросов. Выберите другую тему.'],
  nothing_due: ["Bugun takrorlash uchun savol yo‘q.", 'Сегодня нечего повторять.'],
  subscription_required: ['Bu imkoniyat Pro obunaga kiradi.', 'Эта возможность входит в подписку Pro.'],
  insufficient_data: ['Zaif mavzularni aniqlash uchun hali javoblar yetarli emas.', 'Пока мало ответов, чтобы определить слабые темы.'],
  account_unavailable: ['Hisobingiz vaqtincha cheklangan. Yordam xizmatiga yozing.', 'Ваш аккаунт временно ограничен. Напишите в поддержку.'],
  session_closed: ['Bu mashq yakunlangan.', 'Эта практика уже завершена.'],
  not_found: ['Mashq topilmadi.', 'Практика не найдена.'],
  rate_limited: ['So‘rovlar juda ko‘p. Bir daqiqadan keyin qayta urinib ko‘ring.', 'Слишком много запросов. Попробуйте через минуту.'],
  network: ['Internet aloqasi yo‘q. Aloqani tekshirib, qayta urinib ko‘ring.', 'Нет соединения. Проверьте интернет и попробуйте ещё раз.'],
};
export const learningErrorText = (err, lang) => (TEXT[err?.code] || ['Amal bajarilmadi. Birozdan keyin qayta urinib ko‘ring.', 'Не получилось. Попробуйте чуть позже.'])[lang === 'ru' ? 1 : 0];

// Limits renew at midnight in Tashkent.
export function resetText(lang, what = 'practice') {
  if (what === 'review') return lang === 'ru' ? 'Продолжить повторение можно после полуночи, с 00:00 по Ташкенту.' : 'Takrorlashni yarim tundan keyin, Toshkent vaqti bilan 00:00 dan davom ettirasiz.';
  return lang === 'ru' ? 'Новые вопросы откроются сегодня в полночь, в 00:00 по Ташкенту.' : 'Yangi savollar bugun yarim tunda, Toshkent vaqti bilan 00:00 da ochiladi.';
}

// Why a set could not be started and what the student can do instead. Renders nothing without a problem.
// The button pressed may be far down a long page, so the message brings itself into view.
export default function StartProblem({ problem, lang }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const box = useRef(null);
  useEffect(() => { if (problem) box.current?.scrollIntoView({ block: 'nearest' }); }, [problem]);
  if (!problem) return null;
  const limit = problem.code === 'practice_limit' || problem.code === 'review_limit';
  const ru = lang === 'ru';
  return (
    <div ref={box} style={{ scrollMargin: '96px' }} className={`notice ${limit || problem.code === 'subscription_required' ? 'notice--warning' : 'notice--error'}`} role="alert">
      <div className="stack-sm">
        <span>{learningErrorText(problem, lang)}{limit ? ` ${resetText(lang, problem.code === 'review_limit' ? 'review' : 'practice')}` : ''}</span>
        {(limit || problem.code === 'subscription_required') && (
          <span className="cluster">
            <button type="button" className="btn btn--sm btn--primary" onClick={() => navigate('/pricing', { state: { from: pathname } })}>
              {ru ? (limit ? 'Pro: без дневного лимита' : 'Посмотреть Pro') : (limit ? 'Pro: kunlik limitsiz mashq' : 'Pro bilan tanishish')}
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
