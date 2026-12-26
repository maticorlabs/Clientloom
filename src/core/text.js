import crypto from 'node:crypto';
import { domainToASCII, domainToUnicode } from 'node:url';

/** Removes control characters (except line breaks if allowed), trims and normalises. */
export function cleanText(value, { lines = false } = {}) {
  let text = String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n');
  text = lines ? text.replace(/[\u0000-\u0009\u000B-\u001F\u007F\u2028\u2029]/g, (c) => (c === '\t' ? ' ' : '')) : text.replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, ' ');
  // Direction marks could make a text look different from what it is.
  return text.replace(/[\u202A-\u202E\u2066-\u2069]/g, '').trim();
}

export const shorten = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

const LOCAL = /^[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+(?:\.[\p{L}\p{N}!#$%&'*+/=?^_`{|}~-]+)*$/u;
const LABEL = /^[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?$/u;

/** One spelling for domains with letters such as ü, which may also be written as xn--... */
export const readableDomain = (domain) => (domain.includes('xn--') && domainToUnicode(domain)) || domain;
/** Both spellings of an address, for searching in texts. */
export const spellingsOf = (address) => [...new Set([address, `${address.slice(0, address.lastIndexOf('@') + 1)}${domainToASCII(emailDomain(address)) || emailDomain(address)}`])];

/** A form for searching: small letters without accents. */
export function fold(value) {
  const text = String(value ?? '');
  return /^[\x00-\x7F]*$/.test(text) ? text.toLowerCase() : text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss');
}

/** Returns the address in normal form or null. */
export function normaliseEmail(value) {
  const text = String(value ?? '').normalize('NFC').trim();
  const at = text.lastIndexOf('@');
  if (at < 1 || text.length > 254) return null;
  const local = text.slice(0, at);
  const domain = readableDomain(text.slice(at + 1).toLowerCase());
  const labels = domain.split('.');
  if (local.length > 64 || !LOCAL.test(local) || labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  if (!/\p{L}/u.test(labels.at(-1))) return null;
  return `${local.toLowerCase()}@${domain}`;
}

export const emailDomain = (email) => email.slice(email.lastIndexOf('@') + 1);

const RESERVED = /(^|\.)(example\.(com|net|org)|test|example|invalid|localhost)$/i;
/** Addresses that can never belong to a real recipient (RFC 2606). Sample data uses them. */
export const isReservedDomain = (domain) => RESERVED.test(domain);

const LEGAL_FORMS = /\b(gmbh|mbh|ag|kg|ohg|ug|se|inc|incorporated|llc|llp|ltd|limited|plc|corp|corporation|co|company|sa|sas|sarl|srl|spa|bv|nv|ab|as|aps|oy|pty|pte|gbr|ek)\b/g;
/** A form of a company name for comparison: without accents, legal form and punctuation. */
export function nameKey(name) {
  const plain = String(name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/&/g, ' and ').replace(/[.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const without = plain.replace(LEGAL_FORMS, ' ').replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
  return without || plain;
}

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Returns the address if it is a web address, otherwise an empty text. */
export function webUrl(value) {
  try {
    const url = new URL(String(value));
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
