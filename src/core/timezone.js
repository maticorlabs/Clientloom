import { DAY } from './clock.js';

const formatters = new Map();
const WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function formatter(zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
    formatters.set(zone, f);
  }
  return f;
}

export function isValidZone(zone) {
  try {
    return typeof zone === 'string' && zone.length > 0 && !/^[+-]/.test(zone) && Boolean(new Intl.DateTimeFormat('en-US', { timeZone: zone }));
  } catch {
    return false;
  }
}

export const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** The parts of the local time in a zone; weekday 1 is Monday. */
export function zonedParts(ms, zone) {
  const p = Object.fromEntries(formatter(zone).formatToParts(ms).map((x) => [x.type, x.value]));
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour, minute: +p.minute, second: +p.second, weekday: WEEKDAYS[p.weekday] };
}

const two = (n) => String(n).padStart(2, '0');
export const localDate = (ms, zone) => {
  const p = zonedParts(ms, zone);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
};

function offsetAt(ms, zone) {
  const whole = Math.floor(ms / 1000) * 1000;
  const p = zonedParts(whole, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - whole;
}

/**
 * Converts local date and time to a moment. A time that is skipped in spring moves
 * forward by the skipped span; a time that exists twice in autumn means the first one.
 */
export function zonedToUtc(date, time, zone) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const before = offsetAt(wall - DAY, zone);
  const after = offsetAt(wall + DAY, zone);
  const matches = [wall - before, wall - after].filter((t) => t + offsetAt(t, zone) === wall);
  return matches.length ? Math.min(...matches) : wall - before;
}

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

export const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
export const isTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** The moments at which the window of a local day begins and ends. */
export function windowBounds(window, date, zone) {
  const end = window.end === '24:00' ? zonedToUtc(addDays(date, 1), '00:00', zone) : zonedToUtc(date, window.end, zone);
  return { from: zonedToUtc(date, window.start, zone), to: end };
}

/** window: {days:[1..7], start:'HH:MM', end:'HH:MM' or '24:00'} */
export function isWindowOpen(window, ms, zone) {
  const date = localDate(ms, zone);
  if (!window.days.includes(weekdayOf(date))) return false;
  const { from, to } = windowBounds(window, date, zone);
  return ms >= from && ms < to;
}

/** The first moment from ms on at which the window is open, or null if no day is chosen. */
export function nextWindowOpen(window, ms, zone) {
  let date = localDate(ms, zone);
  for (let i = 0; i < 9; i += 1, date = addDays(date, 1)) {
    if (!window.days.includes(weekdayOf(date))) continue;
    const { from, to } = windowBounds(window, date, zone);
    if (to > from && ms < to) return Math.max(ms, from);
  }
  return null;
}

export const startOfLocalDay = (ms, zone) => zonedToUtc(localDate(ms, zone), '00:00', zone);
