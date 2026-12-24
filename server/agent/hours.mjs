// Business hours for a customer profile (#172). Pure functions: the clock and the holiday list come in, so tests never wait.
import { holidaysFor } from '../holidays.mjs';

const WD = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
export function zonedParts(date, tz = 'Europe/Zurich') {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { dow: WD[p.weekday], date: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute), year: Number(p.year) };
}
const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };

export function holidayOn(profile, dateStr) {
  const y = Number(dateStr.slice(0, 4));
  const all = { ...holidaysFor(y, profile.region || 'CH'), ...(profile.holidays || {}) };
  return all[dateStr] || null;
}
// State of the clock for this profile: { open, why }. why is 'hours', 'weekend', 'holiday', 'early' or 'late'.
export function hoursState(profile, now = new Date()) {
  const h = profile.hours, z = zonedParts(now, profile.tz);
  if (!h.days.includes(z.dow)) return { open: false, why: 'weekend', z };
  const hol = holidayOn(profile, z.date);
  if (hol) return { open: false, why: 'holiday', holiday: hol, z };
  if (z.min < toMin(h.start)) return { open: false, why: 'early', z };
  if (z.min > toMin(h.end)) return { open: false, why: 'late', z };
  return { open: true, why: 'hours', z };
}
// Every slot of one working day, as minutes since midnight: 07:00, 07:30 ... 18:00.
export function slotsOfDay(profile) {
  const h = profile.hours, out = [];
  for (let m = toMin(h.start); m <= toMin(h.end); m += h.everyMin) out.push(m);
  return out;
}
// Next time the profile may run (a Date), looking up to 14 days ahead.
export function nextRun(profile, now = new Date()) {
  const step = 60e3;
  let t = new Date(Math.floor(now.getTime() / step) * step + step);
  const slots = new Set(slotsOfDay(profile));
  for (let i = 0; i < 14 * 24 * 60; i++, t = new Date(t.getTime() + step)) {
    const s = hoursState(profile, t);
    if (s.open && slots.has(s.z.min)) return t;
  }
  return null;
}
export const hhmm = (date, tz = 'Europe/Zurich') => { const z = zonedParts(date, tz); return `${String(Math.floor(z.min / 60)).padStart(2, '0')}:${String(z.min % 60).padStart(2, '0')}`; };
