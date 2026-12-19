// Telegram Login Widget, redirect mode (data-auth-url).
//
// The callback mode (data-onauth) makes telegram-widget.js build the callback with
// eval(), which the enforced Content-Security-Policy (no 'unsafe-eval') blocks, so the
// button was never rendered. In redirect mode Telegram sends the browser back to the
// auth URL with the signed user fields in the query string; no eval is needed.

// The fields Telegram signs (https://core.telegram.org/widgets/login#receiving-authorization-data).
// The server checks the hash over every key it receives except `hash`, so only these
// may be sent: any other query parameter would make the signature check fail.
export const TELEGRAM_AUTH_FIELDS = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date', 'hash'];

// Returns the Telegram payload from a location.search string, or null when the URL
// is not a Telegram redirect.
export function extractTelegramAuth(search) {
  const params = new URLSearchParams(search || '');
  if (!params.get('id') || !params.get('hash') || !params.get('auth_date')) return null;
  const payload = {};
  for (const key of TELEGRAM_AUTH_FIELDS) {
    if (params.has(key)) payload[key] = params.get(key);
  }
  return payload;
}

// The same query string without the Telegram fields, so they do not stay in the
// address bar or browser history.
export function stripTelegramAuth(search) {
  const params = new URLSearchParams(search || '');
  for (const key of TELEGRAM_AUTH_FIELDS) params.delete(key);
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}
