// Dates in Uzbek and Russian. Browsers ship incomplete uz-UZ month names (Chromium
// prints "M12"), so Uzbek months are spelled here.
const UZ_MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

export function formatDay(value, lang = 'uz', { year = false } = {}) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  if (lang === 'ru') return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) });
  return `${d.getDate()}-${UZ_MONTHS[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ''}`;
}

export function formatDayTime(value, lang = 'uz') {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${formatDay(d, lang)}, ${hm}`;
}
