// What to tell the student when an exam or practice request fails. The server's own message
// is English and technical: it goes to the console, never to the screen.
import { translator } from './i18n.js';

export function examErrorText(err, lang) {
  const tx = translator(lang);
  switch (err?.code) {
    case 'account_unavailable':
      return tx('Hisobingiz bloklangan. Bu xato bo‘lsa, Telegram orqali yozing: @maxmuraliyev.', 'Ваш аккаунт заблокирован. Если это ошибка, напишите нам в Telegram: @maxmuraliyev.');
    case 'subscription_required':
      return tx('Bu test Pro obuna bilan ochiladi.', 'Этот тест доступен с подпиской Pro.');
    case 'expired':
      return tx('Imtihon vaqti tugagan.', 'Время экзамена вышло.');
    case 'closed':
      return tx('Bu imtihon allaqachon yakunlangan.', 'Этот экзамен уже завершён.');
    case 'answer_locked':
      return tx('Bu savol hozir ochiq imtihonda ishlatilmoqda, javobi keyinroq ochiladi.', 'Этот вопрос сейчас используется на экзамене, ответ откроется позже.');
    case 'network':
      return tx('Internet aloqasi yo‘q. Ulanishni tekshirib, qayta urinib ko‘ring.', 'Нет связи с интернетом. Проверьте соединение и попробуйте ещё раз.');
    default:
  }
  if (err?.status === 429) return tx('So‘rovlar juda ko‘p. Bir daqiqadan keyin qayta urinib ko‘ring.', 'Слишком много запросов. Попробуйте ещё раз через минуту.');
  return tx('Server javob bermadi. Birozdan keyin qayta urinib ko‘ring.', 'Сервер не ответил. Попробуйте ещё раз чуть позже.');
}
