import { invalid } from '../../core/errors.js';
import { countryName } from '../../core/countries.js';
import { cleanText, escapeHtml } from '../../core/text.js';

/** Placeholders of campaign texts. {{first_name|there}} uses "there" if the name is unknown. */
export const PLACEHOLDERS = {
  first_name: 'First name', last_name: 'Last name', full_name: 'First and last name', role: 'Role', company: 'Company', city: 'City', country: 'Country', industry: 'Industry',
  sender_name: 'Your name', sender_company: 'Your company', offer: 'Your offer', value_proposition: 'What your customers gain',
};
const PATTERN = /\{\{\s*([^{}|]*?)\s*(?:\|([^{}]*))?\}\}/g;

/** Refuses unknown placeholders and damaged brackets when a text is saved. */
export function verifyTemplate(text, field) {
  const unknown = [...text.matchAll(PATTERN)].map((m) => m[1]).filter((name) => !Object.hasOwn(PLACEHOLDERS, name));
  if (unknown.length) throw invalid(`Unknown placeholder: ${unknown.map((n) => `{{${n}}}`).join(', ')}. Possible are ${Object.keys(PLACEHOLDERS).join(', ')}.`, { [field]: 'contains an unknown placeholder' });
  if (/\{\{|\}\}/.test(text.replace(PATTERN, ''))) throw invalid('A placeholder is not complete. It must look like {{first_name}} or {{first_name|there}}.', { [field]: 'contains an incomplete placeholder' });
}

export function valuesFor(contact, company, profile) {
  const values = {
    first_name: contact.first_name, last_name: contact.last_name, full_name: [contact.first_name, contact.last_name].filter(Boolean).join(' '), role: contact.role,
    company: company.name, city: company.city, country: countryName(company.country), industry: company.industry,
    sender_name: profile.sender_name, sender_company: profile.company_name, offer: profile.offer, value_proposition: profile.value_proposition,
  };
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, cleanText(v ?? '')]));
}

/** Fills a text once. Values that look like placeholders stay as they are. */
export function fill(text, values) {
  const missing = new Set();
  const result = text.replace(PATTERN, (_, name, fallback) => {
    if (values[name]) return values[name];
    if (fallback !== undefined && fallback.trim()) return fallback.trim();
    missing.add(name);
    return '';
  });
  return { text: result, missing: [...missing] };
}

const WORDS = {
  en: { found: (host) => `We found your address on ${host}.`, source: (text) => `Source of your address: ${text}.`, unsubscribe: 'If you do not want to hear from us again, one click is enough:', link: 'Unsubscribe' },
  de: { found: (host) => `Ihre Adresse haben wir auf ${host} gefunden.`, source: (text) => `Herkunft Ihrer Adresse: ${text}.`, unsubscribe: 'Wenn Sie nichts mehr von uns hören möchten, genügt ein Klick:', link: 'Abmelden' },
};

function htmlOf(text) {
  const inline = (part) => part.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])/g).map((x, i) => (i % 2 ? `<a href="${escapeHtml(x)}">${escapeHtml(x)}</a>` : escapeHtml(x))).join('');
  return text.split(/\n{2,}/).map((p) => `<p style="margin:0 0 1em">${p.split('\n').map(inline).join('<br>')}</p>`).join('\n');
}

/** The finished message with footer: who writes, from where the address comes, how to stop. */
export function composeMessage({ step, contact, company, profile, language, unsubscribeUrl }) {
  const values = valuesFor(contact, company, profile);
  const subject = fill(step.subject, values);
  const body = fill(step.body, values);
  const words = WORDS[language] ?? WORDS.en;
  let host = '';
  try { host = contact.source_url ? new URL(contact.source_url).hostname : ''; } catch { /* no address of origin */ }
  const sender = [profile.sender_name, profile.company_name, profile.postal_address, profile.website].filter(Boolean).join('\n');
  const source = /^import: (.+)$/.exec(contact.source ?? '')?.[1].replace(/[.\s]+$/, '');
  const known = host ? words.found(host) : source ? words.source(source) : '';
  const origin = ['consent', 'existing_customer'].includes(contact.legal_basis) ? '' : known;
  const text = `${body.text.trim()}\n\n-- \n${sender}\n\n${[origin, words.unsubscribe].filter(Boolean).join('\n')}\n${unsubscribeUrl}\n`;
  const html = `<!doctype html><html lang="${language}"><head><meta charset="utf-8"></head><body style="font:15px/1.5 'Segoe UI',Arial,sans-serif;color:#1c1f24">\n${htmlOf(body.text.trim())}\n<p style="margin:2em 0 0;padding-top:1em;border-top:1px solid #c9ccd1;font-size:13px;color:#555b63">${escapeHtml(sender).replace(/\n/g, '<br>')}</p>\n<p style="font-size:13px;color:#555b63">${origin ? `${escapeHtml(origin)}<br>` : ''}${escapeHtml(words.unsubscribe)} <a href="${escapeHtml(unsubscribeUrl)}" style="color:#555b63">${words.link}</a></p>\n</body></html>`;
  return { subject: subject.text.replace(/\s+/g, ' ').trim(), body: body.text.trim(), text, html, missing: [...new Set([...subject.missing, ...body.missing])] };
}
