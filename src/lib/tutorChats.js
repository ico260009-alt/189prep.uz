// The AI tutor's conversations are kept in localStorage. Anything there that is not a
// conversation (an old format, an edited value) is left out instead of breaking the page.
const isMessage = (m) => m && typeof m.content === 'string' && typeof m.role === 'string';

export function readChats(raw) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((c) => c && c.id !== undefined && c.id !== null && Array.isArray(c.messages))
    .map((c) => ({ ...c, id: String(c.id), title: String(c.title || '…'), messages: c.messages.filter(isMessage) }));
}

// /api/ai-tutor accepts at most 50 earlier messages: a longer conversation sends its end.
export const HISTORY_LIMIT = 40;
export const recentHistory = (messages) => messages.slice(-HISTORY_LIMIT);
