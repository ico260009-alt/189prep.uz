// User-facing text for auth error codes (shared/authValidation.js, POST /api/auth/register
// and Supabase Auth). Raw server or Supabase messages are never shown to the user.

// Cloudflare Turnstile site key; the CAPTCHA widget renders only when it is configured.
export const CAPTCHA_SITE_KEY = import.meta.env?.VITE_TURNSTILE_SITE_KEY || '';

const M = {
  name_required: ['Ismingizni kiriting.', 'Введите имя.'],
  name_too_short: ['Ism juda qisqa.', 'Имя слишком короткое.'],
  name_too_long: ['Ism 80 ta belgidan oshmasin.', 'Имя — не больше 80 символов.'],
  name_invalid: ['Ismda faqat harflar, bo‘sh joy, tutuq belgisi va chiziqcha bo‘lishi mumkin.', 'В имени допустимы только буквы, пробел, апостроф и дефис.'],
  email_required: ['Email manzilingizni kiriting.', 'Введите email.'],
  email_too_long: ['Email manzil juda uzun.', 'Слишком длинный email.'],
  email_invalid: ['Email manzil noto‘g‘ri. Masalan: ism@gmail.com', 'Неверный email. Например: name@gmail.com'],
  email_reserved: ['Bu manzil bilan ro‘yxatdan o‘tib bo‘lmaydi. Telegram orqali kiring.', 'С этим адресом зарегистрироваться нельзя. Войдите через Telegram.'],
  password_required: ['Parolni kiriting.', 'Введите пароль.'],
  password_too_short: ['Parol kamida 8 ta belgidan iborat bo‘lsin.', 'Пароль — не меньше 8 символов.'],
  password_too_long: ['Parol juda uzun (ko‘pi bilan 72 bayt).', 'Пароль слишком длинный (не больше 72 байт).'],
  password_invalid: ['Parolda ko‘rinmas belgilar bo‘lmasin.', 'Пароль не должен содержать невидимых символов.'],
  password_needs_mix: ['Parolda kamida bitta harf va bitta raqam bo‘lsin.', 'В пароле нужна хотя бы одна буква и одна цифра.'],
  password_common: ['Bu parol juda keng tarqalgan. Boshqasini tanlang.', 'Этот пароль слишком распространён. Выберите другой.'],
  password_contains_personal: ['Parolda ismingiz yoki email manzilingiz bo‘lmasin.', 'Пароль не должен содержать ваше имя или email.'],
  password_weak: ['Parol xavfsizlik talablariga javob bermaydi yoki ma’lumotlar sizib chiqishida uchragan. Boshqasini tanlang.', 'Пароль не соответствует требованиям или встречался в утечках. Выберите другой.'],
  confirm_required: ['Parolni takrorlang.', 'Повторите пароль.'],
  password_mismatch: ['Parollar mos kelmadi.', 'Пароли не совпадают.'],
  terms_required: ['Davom etish uchun foydalanish shartlarini qabul qiling.', 'Чтобы продолжить, примите условия использования.'],
  privacy_required: ['Davom etish uchun maxfiylik siyosatini qabul qiling.', 'Чтобы продолжить, примите политику конфиденциальности.'],
  captcha_required: ['“Men robot emasman” tekshiruvini bajaring.', 'Пройдите проверку «я не робот».'],
  captcha_failed: ['Robot emasligingizni tekshirib bo‘lmadi. Qayta urinib ko‘ring.', 'Не удалось пройти проверку. Попробуйте ещё раз.'],
  rate_limited: ['Urinishlar juda ko‘p. Birozdan keyin qayta urinib ko‘ring.', 'Слишком много попыток. Попробуйте чуть позже.'],
  signup_unavailable: ['Ro‘yxatdan o‘tish vaqtincha yopiq. Telegram yoki Google orqali kiring.', 'Регистрация временно недоступна. Войдите через Telegram или Google.'],
  invalid_credentials: ['Email yoki parol noto‘g‘ri.', 'Неверный email или пароль.'],
  email_not_confirmed: ['Email manzilingiz hali tasdiqlanmagan. Pochtangizdagi havolani bosing.', 'Email ещё не подтверждён. Перейдите по ссылке из письма.'],
  network: ['Internet aloqasini tekshirib, qayta urinib ko‘ring.', 'Проверьте подключение к интернету и попробуйте снова.'],
  session_missing: ['Havola eskirgan yoki allaqachon ishlatilgan. Yangi havola so‘rang.', 'Ссылка устарела или уже использована. Запросите новую.'],
  same_password: ['Yangi parol eskisidan farq qilsin.', 'Новый пароль должен отличаться от старого.'],
  telegram_unavailable: ['Telegram orqali kirish hozir ochilmadi. Sahifani yangilang yoki Google/email orqali kiring.', 'Вход через Telegram сейчас недоступен. Обновите страницу или войдите через Google или email.'],
  generic: ['Nimadir xato ketdi. Keyinroq qayta urinib ko‘ring.', 'Что-то пошло не так. Попробуйте позже.'],
};

export function authMessage(code, lang = 'uz') {
  const entry = M[code] || M.generic;
  return entry[lang === 'ru' ? 1 : 0];
}

/** Maps a Supabase Auth error to one of the codes above, never exposing its raw message. */
export function supabaseErrorCode(error) {
  if (!error) return null;
  const code = error.code || '';
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(error.message || '')) return 'invalid_credentials';
  if (code === 'email_not_confirmed') return 'email_not_confirmed';
  if (code === 'weak_password') return 'password_weak';
  if (code === 'same_password') return 'same_password';
  if (code === 'session_not_found' || code === 'session_expired' || error.name === 'AuthSessionMissingError') return 'session_missing';
  if (code === 'captcha_failed') return 'captcha_failed';
  if (error.status === 429 || /rate_limit/.test(code)) return 'rate_limited';
  if (error.name === 'AuthRetryableFetchError' || error.status === 0) return 'network';
  return 'generic';
}
