import { invalid } from './errors.js';
import { isDate, isTime, isValidZone } from './timezone.js';
import { cleanText, normaliseEmail, webUrl } from './text.js';

class FieldProblem extends Error {}
const problem = (text) => { throw new FieldProblem(text); };

/** Rules for input fields. Each rule returns the cleaned value or reports a problem. */
export const str = (max, { required = false, lines = false } = {}) => (value) => {
  if (value === null || value === undefined) value = '';
  if (typeof value !== 'string') problem('must be a text');
  if (value.length > max * 4) problem(`must not be longer than ${max} characters`);
  const text = cleanText(value, { lines });
  if (required && !text) problem('is required');
  if (text.length > max) problem(`must not be longer than ${max} characters`);
  return text;
};
export const int = (min, max) => (value) => (Number.isSafeInteger(value) && value >= min && value <= max ? value : problem(`must be a whole number from ${min} to ${max}`));
export const bool = () => (value) => (typeof value === 'boolean' ? value : problem('must be yes or no'));
export const oneOf = (...options) => (value) => (options.includes(value) ? value : problem(`must be one of: ${options.join(', ')}`));
export const email = ({ required = false } = {}) => (value) => {
  if (value === null || value === undefined || value === '') return required ? problem('is required') : null;
  return (typeof value === 'string' && normaliseEmail(value)) || problem('is not a valid e-mail address');
};
export const url = ({ required = false, httpsOnly = false } = {}) => (value) => {
  if (value === null || value === undefined || value === '') return required ? problem('is required') : '';
  const clean = typeof value === 'string' && value.length <= 2000 ? webUrl(value.trim()) : '';
  if (!clean) problem('must be a web address that begins with https:// or http://');
  if (httpsOnly && !clean.startsWith('https:')) problem('must begin with https://');
  return clean;
};
export const date = ({ required = false } = {}) => (value) => {
  if (value === null || value === undefined || value === '') return required ? problem('is required') : null;
  return isDate(value) ? value : problem('is not a valid date');
};
export const instant = () => (value) => {
  if (value === null || value === undefined || value === '') return null;
  const ms = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && /(Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? problem('is not a valid time') : new Date(ms).toISOString();
};
export const time = ({ midnight = false } = {}) => (value) => (isTime(value) || (midnight && value === '24:00') ? value : problem('must be a time such as 09:00'));
export const zone = () => (value) => (isValidZone(value) ? value : problem('is not a known time zone'));
export const id = ({ required = false } = {}) => (value) => {
  if (value === null || value === undefined || value === '') return required ? problem('is required') : null;
  return Number.isSafeInteger(value) && value > 0 ? value : problem('is not a valid number');
};
export const list = (rule, max, { min = 0, unique = true } = {}) => (value) => {
  if (!Array.isArray(value)) problem('must be a list');
  if (value.length > max) problem(`must not have more than ${max} entries`);
  let items = value.map((v) => rule(v)).filter((v) => v !== '' && v !== null);
  if (unique && items.every((v) => typeof v !== 'object')) {
    const seen = new Set();
    items = items.filter((v) => { const k = String(v).toLowerCase(); return seen.has(k) ? false : seen.add(k); });
  }
  if (items.length < min) problem(min === 1 ? 'needs at least one entry' : `needs at least ${min} entries`);
  return items;
};
export const object = (rules) => (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) problem('has a wrong form');
  try {
    return check(rules, value);
  } catch (error) {
    throw error.fields ? new FieldProblem(Object.entries(error.fields).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join('; ')) : error;
  }
};

/**
 * Checks an object against rules. Unknown fields are refused. With `partial`, only the
 * given fields are checked and returned; otherwise a missing field is checked as undefined.
 */
export function check(rules, input, { partial = false } = {}) {
  const result = {};
  const fields = {};
  for (const name of Object.keys(input)) if (!Object.hasOwn(rules, name)) fields[name] = 'is not known here';
  for (const [name, rule] of Object.entries(rules)) {
    if (partial && !Object.hasOwn(input, name)) continue;
    try {
      result[name] = rule(input[name]);
    } catch (error) {
      if (!(error instanceof FieldProblem)) throw error;
      fields[name] = error.message;
    }
  }
  const names = Object.keys(fields);
  if (names.length) throw invalid(names.map((n) => `"${n.replace(/_/g, ' ')}" ${fields[n]}`).join('. ') + '.', fields);
  return result;
}

/** A value that may be left out. */
export const optional = (rule, fallback) => (value) => (value === undefined ? fallback : rule(value));

export function pageOf(query, { size = 50, max = 200 } = {}) {
  const page = Math.max(1, Math.min(1_000_000, Number.parseInt(query.page, 10) || 1));
  const pageSize = Math.max(1, Math.min(max, Number.parseInt(query.pageSize, 10) || size));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function idParam(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw invalid('The number in the address is not valid.');
  return number;
}
