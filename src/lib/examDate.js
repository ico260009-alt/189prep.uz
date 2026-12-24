// The exam date in the profile: a calendar date (profiles.exam_date) with an optional time
// (profiles.exam_time), both in the student's own time zone. new Date('2027-06-15') would be
// midnight in Greenwich, 05:00 in Tashkent.

// Value of the datetime-local input. Without a time it shows 00:00, which means "no time".
export function toExamInput(date, time) {
  if (!date) return '';
  return `${String(date).slice(0, 10)}T${String(time || '00:00').slice(0, 5)}`;
}

export function fromExamInput(value) {
  const [date, time] = String(value || '').split('T');
  if (!date) return { date: null, time: null };
  return { date, time: time && time.slice(0, 5) !== '00:00' ? time.slice(0, 5) : null };
}

// What the dashboard shows: none | soon (days, hours, minutes) | today | started | past.
export function examCountdown(date, time, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return { state: 'none' };
  const [h, min] = String(time || '').split(':').map(Number);
  const hasTime = !!time;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hasTime ? h : 0, hasTime ? min : 0);
  const left = Math.floor((at - now) / 60000);
  const sameDay = at.toDateString() === now.toDateString();
  if (sameDay) {
    if (!hasTime) return { state: 'today' };
    return left >= 0 ? { state: 'today', hours: Math.floor(left / 60), minutes: left % 60 } : { state: 'started' };
  }
  if (at < now) return { state: 'past' };
  return { state: 'soon', days: Math.floor(left / 1440), hours: Math.floor(left / 60) % 24, minutes: left % 60 };
}
