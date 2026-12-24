// Texts are written in place in both languages: const tx = translator(lang); tx('Yopish', 'Закрыть').
export const translator = (lang) => (uz, ru) => (lang === 'ru' ? ru : uz);

// The saved interface language, or Uzbek when nothing usable is stored.
export function readLang(raw) {
  let value = raw;
  try { value = JSON.parse(raw); } catch { /* written without quotes */ }
  return value === 'ru' ? 'ru' : 'uz';
}
