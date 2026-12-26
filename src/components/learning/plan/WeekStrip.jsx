// Seven days of the plan as buttons. Arrow keys, Home and End move between the days; the
// arrows beside the title change the week. days: days of GET plan, whole weeks from Monday.
import { useRef } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, isoWeekday } from '../../../../shared/learning.js';
import { dateText, minutesText, rangeText, weekdayLong, weekdayShort } from './planText';

export default function WeekStrip({ days, today, selected, onSelect, lang, titleId }) {
  const ru = lang === 'ru';
  const row = useRef(null);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const monday = addDays(selected, 1 - isoWeekday(selected));
  const week = Array.from({ length: 7 }, (_, i) => byDay.get(addDays(monday, i)) || { day: addDays(monday, i), kind: 'out', minutes: 0, tasks: [] });
  const first = days[0].day; const last = days.at(-1).day;
  const clamp = (day) => (day < first ? first : day > last ? last : day);
  const text = (d) => {
    const counted = d.tasks.filter((t) => t.status !== 'skipped');
    const left = counted.filter((t) => t.status !== 'completed').length;
    if (d.kind === 'exam') return { short: ru ? 'Экз.' : 'Imt.', long: ru ? 'день экзамена' : 'imtihon kuni' };
    if (counted.length && left === 0) return { short: <Check size={14} strokeWidth={3} aria-hidden="true" />, long: ru ? 'всё сделано' : 'hammasi bajarildi' };
    if (d.kind === 'mock') return { short: 'Mock', long: ru ? `пробный тест, ${minutesText(d.minutes, lang)}` : `mock test, ${minutesText(d.minutes, lang)}` };
    if (d.minutes) return { short: `${d.minutes}′`, long: d.day < today ? (ru ? `не сделано заданий: ${left}` : `${left} ta vazifa bajarilmagan`) : minutesText(d.minutes, lang) };
    return { short: '–', long: d.kind === 'rest' ? (ru ? 'день отдыха' : 'dam olish kuni') : (ru ? 'заданий нет' : 'vazifa yo‘q') };
  };
  const onKeyDown = (e) => {
    const at = week.findIndex((d) => d.day === selected);
    const to = { ArrowLeft: addDays(selected, -1), ArrowRight: addDays(selected, 1), Home: week[0].day, End: week[6].day }[e.key];
    if (at < 0 || !to || clamp(to) === selected) return;
    e.preventDefault();
    onSelect(clamp(to));
    requestAnimationFrame(() => row.current?.querySelector('[aria-pressed="true"]')?.focus());
  };
  return (
    <div className="stack stack-sm">
      <div className="plan-week__head">
        <button type="button" className="btn btn--icon btn--ghost" disabled={monday <= first} onClick={() => onSelect(clamp(addDays(selected, -7)))} aria-label={ru ? 'Предыдущая неделя' : 'Oldingi hafta'}><ChevronLeft size={18} aria-hidden="true" /></button>
        <p className="t-small t-strong" aria-live="polite">{rangeText(monday, addDays(monday, 6), lang)}</p>
        <button type="button" className="btn btn--icon btn--ghost" disabled={addDays(monday, 6) >= last} onClick={() => onSelect(clamp(addDays(monday, 7)))} aria-label={ru ? 'Следующая неделя' : 'Keyingi hafta'}><ChevronRight size={18} aria-hidden="true" /></button>
      </div>
      <div className="plan-week" role="group" aria-labelledby={titleId} ref={row} onKeyDown={onKeyDown}>
        {week.map((d) => {
          const s = text(d); const on = d.day === selected;
          return (
            <button key={d.day} type="button" className="plan-day" data-kind={d.kind} data-past={d.day < today || undefined} aria-pressed={on} aria-current={d.day === today ? 'date' : undefined}
              tabIndex={on ? 0 : -1} disabled={d.kind === 'out'} onClick={() => onSelect(d.day)}
              aria-label={`${weekdayLong(d.day, lang)}, ${dateText(d.day, lang)}${d.day === today ? (ru ? ', сегодня' : ', bugun') : ''}: ${s.long}`}>
              <span className="t-xs">{weekdayShort(d.day, lang)}</span>
              <span className="fig plan-day__n">{Number(d.day.slice(8))}</span>
              <span className="t-xs plan-day__s">{s.short}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
