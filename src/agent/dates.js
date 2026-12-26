// All dates are IST calendar days as 'YYYY-MM-DD'. The server may run in UTC,
// which is a day behind India until 05:30, so nothing here uses the local clock.
const DAY = 86400000;
export const SLOTS = ['morning', 'afternoon', 'evening'];
/** The latest IST hour at which a slot can still be booked for the same day. */
const SAME_DAY_CUTOFF = { morning: 8, afternoon: 12, evening: 16 };
const MAX_DAYS_AHEAD = 3;

const ist = (now) => new Date(now.getTime() + 5.5 * 3600000);
export const today = (now) => ist(now).toISOString().slice(0, 10);
export const addDays = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
export const weekday = (date) => new Date(date).getUTCDay();
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

/** Turns what the customer said ({offset} | {weekday} | {dayOfMonth}) into a date. */
export function resolveDay(day, now) {
  const start = today(now);
  if (day.offset !== undefined) return addDays(start, day.offset);
  for (let i = 0; i <= 31; i++) {
    const date = addDays(start, i);
    if (day.weekday !== undefined && weekday(date) === day.weekday) return date;
    if (day.dayOfMonth !== undefined && Number(date.slice(8)) === day.dayOfMonth) return date;
  }
  return null;
}

/** Why the TMS or the courier could not honour this booking, or null if it is fine. */
export function bookingProblem(date, slot, now) {
  const ahead = daysBetween(today(now), date);
  if (ahead < 0) return 'past';
  if (ahead > MAX_DAYS_AHEAD) return 'too_far';
  if (weekday(date) === 0) return 'sunday';
  // The live TMS accepts a slot that has already gone by, so this check is ours.
  if (ahead === 0 && slot && ist(now).getUTCHours() >= SAME_DAY_CUTOFF[slot]) return 'past';
  return null;
}

/** The nearest valid booking to what was asked, keeping the slot. */
export function nearestBooking(date, slot, now) {
  const start = today(now);
  const wanted = Math.min(Math.max(daysBetween(start, date), 0), MAX_DAYS_AHEAD);
  const later = Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => i).sort(
    (a, b) => Math.abs(a - wanted) - Math.abs(b - wanted) || b - a,
  );
  for (const n of later) {
    const candidate = addDays(start, n);
    if (!bookingProblem(candidate, slot, now)) return { date: candidate, slot };
  }
  return null;
}

/** What to offer a customer who says yes without naming a day. */
export const defaultBooking = (now, slot = 'evening') => nearestBooking(addDays(today(now), 1), slot, now);
