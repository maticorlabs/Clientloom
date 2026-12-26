import { addDays, localDate, zonedParts, zonedToUtc } from '../../src/core/timezone.js';
import { digitsOf, formatMilli, formatMoney, formatRate } from '../../src/core/money.js';

export { addDays, digitsOf, formatMilli, formatMoney, formatRate };

/** Set after the sign-in: every time is shown in the time zone of the program. */
export const general = { time_zone: 'UTC', currency: 'EUR', tax_bp: 0, consent_countries: [] };
const LOCALE = 'en-GB';
const formats = new Map();
function format(ms, options) {
  const key = general.time_zone + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(LOCALE, { timeZone: general.time_zone, ...options }));
  return formats.get(key).format(ms);
}
export const today = (now = Date.now()) => localDate(now, general.time_zone);
export const clockTime = (iso) => format(Date.parse(iso), { hour: '2-digit', minute: '2-digit' });

/** "today, 10:42", "yesterday, 09:00" or "2 Mar 2026, 10:42". */
export function when(iso, now = Date.now()) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  const day = localDate(ms, general.time_zone);
  const near = { [today(now)]: 'today', [addDays(today(now), 1)]: 'tomorrow', [addDays(today(now), -1)]: 'yesterday' }[day];
  return `${near ?? format(ms, { day: 'numeric', month: 'short', year: 'numeric' })}, ${clockTime(iso)}`;
}
export const dateOf = (iso) => (iso ? format(Date.parse(iso), { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** A calendar day without a time, such as the date of a task. */
export function day(date, now = Date.now()) {
  if (!date) return '';
  const near = { [today(now)]: 'today', [addDays(today(now), 1)]: 'tomorrow', [addDays(today(now), -1)]: 'yesterday' }[date];
  return near ?? new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', ...(date.slice(0, 4) !== today(now).slice(0, 4) && { year: 'numeric' }) }).format(new Date(`${date}T00:00:00Z`));
}

const two = (n) => String(n).padStart(2, '0');
/** For fields of the type datetime-local. */
export function toField(iso) {
  if (!iso) return '';
  const p = zonedParts(Date.parse(iso), general.time_zone);
  return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}`;
}
export function fromField(text) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(text ?? '');
  return match ? new Date(zonedToUtc(match[1], match[2], general.time_zone)).toISOString() : null;
}

export const number = (value) => new Intl.NumberFormat(LOCALE).format(value);
export const plural = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
export const share = ({ part, of }) => (of ? `${Math.round((part / of) * 100)} %` : '–');

/**
 * Reads an amount such as "1,234.50", "1.234,50" or "1234" as a whole number of the smallest
 * unit. Returns NaN if the text is not clear. `grouping: false` is meant for quantities.
 */
export function parseDecimal(text, digits, { grouping = true } = {}) {
  let clean = String(text).trim().replace(/[\s'’\u00a0\u202f]/g, '');
  if (!/^-?\d[\d.,]*$|^-?[.,]\d+$/.test(clean)) return NaN;
  const last = Math.max(clean.lastIndexOf('.'), clean.lastIndexOf(','));
  if (last >= 0) {
    const mark = clean[last];
    const after = clean.length - last - 1;
    const same = clean.split(mark).length - 1;
    const other = mark === '.' ? ',' : '.';
    const groups = new RegExp(`^-?\\d{1,3}(\\${mark}\\d{3})+$`).test(clean);
    if (grouping && groups && (same > 1 || digits < 3)) clean = clean.replaceAll(mark, '');
    else if (same > 1 || after > digits || (clean.includes(other) && (!grouping || !new RegExp(`^-?\\d{1,3}(\\${other}\\d{3})+$`).test(clean.slice(0, last))))) return NaN;
    else clean = clean.replaceAll(other, '').replace(mark, '.');
  }
  const [whole, part = ''] = clean.replace('-', '').split('.');
  const value = Number(`${whole || '0'}${part.padEnd(digits, '0')}`);
  return Number.isSafeInteger(value) ? (clean.startsWith('-') ? -value : value) : NaN;
}
/** The value as it can be typed again, without grouping. */
export function decimalText(value, digits) {
  const text = String(Math.abs(value)).padStart(digits + 1, '0');
  const part = digits ? text.slice(-digits) : '';
  return `${value < 0 ? '-' : ''}${digits ? text.slice(0, -digits) : text}${part ? `.${part}` : ''}`;
}

let countries;
/** All countries with their English names. */
export function countryList() {
  if (countries) return countries;
  const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  countries = letters.flatMap((a) => letters.map((b) => a + b)).filter((c) => !['ZZ', 'XA', 'XB', 'EU', 'EZ', 'UN', 'QO'].includes(c) && Intl.getCanonicalLocales(`und-${c}`)[0] === `und-${c}`)
    .map((code) => ({ code, name: names.of(code) })).filter((c) => c.name).sort((a, b) => a.name.localeCompare(b.name));
  return countries;
}
export const countryName = (code) => (code ? countryList().find((c) => c.code === code)?.name ?? code : '');
