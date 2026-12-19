import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';

// "Continue with Telegram", drawn as the platform's own button so it matches the Google
// one exactly (same .btn, border, height, radius, focus ring). Telegram's embeddable widget
// is an iframe whose look can't be changed; instead this opens Telegram's official login
// popup (Telegram.Login.auth from telegram-widget.js), which returns the same signed user
// data the widget did, verified by POST /api/auth/telegram exactly as before.
const SCRIPT_SRC = 'https://telegram.org/js/telegram-widget.js?22';

let scriptPromise = null;
function loadTelegram() {
  if (window.Telegram?.Login?.auth) return Promise.resolve(window.Telegram.Login);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.onload = () => (window.Telegram?.Login?.auth ? resolve(window.Telegram.Login) : reject(new Error('telegram_unavailable')));
      s.onerror = () => reject(new Error('telegram_unavailable'));
      document.head.appendChild(s);
    }).catch((err) => { scriptPromise = null; throw err; });
  }
  return scriptPromise;
}

let botIdPromise = null;
function loadBotId() {
  if (!botIdPromise) {
    botIdPromise = fetch('/api/auth/telegram/config')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('telegram_unavailable'))))
      .then((d) => (Number.isInteger(d?.botId) ? d.botId : Promise.reject(new Error('telegram_unavailable'))))
      .catch((err) => { botIdPromise = null; throw err; });
  }
  return botIdPromise;
}

// Telegram's mark: the blue disc with the paper plane cut out, over white.
export function TelegramIcon({ size = 20 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="11" fill="#fff" />
      <path
        fill="#229ED9"
        d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"
      />
    </svg>
  );
}

export default function TelegramButton({ lang = 'uz', label, busy = false, disabled = false, onAuth, onError }) {
  const [login, setLogin] = useState(null);   // { auth, botId } once ready; false if unavailable

  // Load ahead of the click: the popup must open inside the click itself, or the browser
  // treats it as unrequested and blocks it.
  useEffect(() => {
    let alive = true;
    Promise.all([loadTelegram(), loadBotId()])
      .then(([tg, botId]) => { if (alive) setLogin({ auth: tg.auth, botId }); })
      .catch(() => { if (alive) setLogin(false); });
    return () => { alive = false; };
  }, []);

  const click = () => {
    if (!login) { onError?.('telegram_unavailable'); return; }
    login.auth({ bot_id: login.botId, request_access: 'write', lang: lang === 'ru' ? 'ru' : 'en' }, (user) => {
      if (user && user.id && user.hash) onAuth(user);   // false = the student closed the popup
    });
  };

  return (
    <button type="button" className="btn btn--lg btn--block" onClick={click} disabled={disabled || login === null} aria-busy={busy || login === null}>
      {busy ? <Loader2 size={20} className="animate-spin" aria-hidden="true" /> : <TelegramIcon />}
      <span>{label}</span>
    </button>
  );
}
