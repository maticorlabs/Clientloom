import { countryName } from '../core/countries.js';

const normal = (text) => ` ${String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** True if the word stands in the text; from four letters on also as the beginning of a word. */
export function mentions(text, word) {
  const needle = normal(word).trim();
  if (!needle) return false;
  const hay = normal(text);
  // Chinese and similar scripts have no spaces between words.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(needle)) return hay.includes(needle);
  return hay.includes(needle.length >= 4 ? ` ${needle}` : ` ${needle} `);
}

/** Points for the ideal customer. The reasons always add up to the score. */
export function scoreCompany({ company, contacts, facts }, ideal) {
  const reasons = [];
  const add = (points, text) => reasons.push({ points, text });
  const of = (kind) => facts.filter((f) => f.kind === kind).map((f) => f.value);
  const services = [company.industry, company.description, ...of('service'), ...of('industry')].join(' | ');

  const industry = ideal.industries.find((w) => mentions(company.industry, w)) ?? ideal.industries.find((w) => mentions(services, w));
  if (industry) add(30, `Industry fits: ${industry}`);
  const places = [company.city, company.address, company.country, countryName(company.country), ...of('location')].join(' | ');
  const place = ideal.places.find((w) => mentions(places, w));
  if (place) add(20, `Place fits: ${place}`);
  const everything = `${services} | ${of('signal').join(' | ')}`;
  const words = ideal.keywords.filter((w) => mentions(everything, w)).slice(0, 2);
  if (words.length) add(words.length * 10, `Mentions ${words.join(' and ')}`);

  const signals = of('signal');
  const wanted = ideal.signals.find((w) => signals.some((s) => mentions(s, w)));
  if (wanted) add(15, `Shows the wanted need: ${wanted}`);
  else if (signals.length) add(5, `Shows a need: ${signals[0]}`);

  const people = contacts.filter((c) => c.kind === 'person' && c.legal_basis !== 'none');
  const best = people.find((c) => c.level === 'leader') ?? people.find((c) => c.level === 'manager');
  if (best) add(best.level === 'leader' ? 10 : 5, best.level === 'leader' ? 'A leader is known' : 'A manager is known');
  if (contacts.some((c) => c.email && c.legal_basis !== 'none')) add(5, 'An e-mail address is known');
  return { score: Math.min(100, reasons.reduce((sum, r) => sum + r.points, 0)), reasons };
}

export function createScoring({ db, settings }) {
  function rescore(id, ideal = settings.get('ideal')) {
    const company = db.get('SELECT id, industry, description, city, country, address, score, score_reasons FROM companies WHERE id = ?', id);
    if (!company) return;
    const { score, reasons } = scoreCompany({
      company,
      contacts: db.all('SELECT kind, level, email, legal_basis FROM contacts WHERE company_id = ?', id),
      facts: db.all('SELECT kind, value FROM facts WHERE company_id = ? ORDER BY id', id),
    }, ideal);
    const text = JSON.stringify(reasons);
    if (company.score !== score || company.score_reasons !== text) db.run('UPDATE companies SET score = ?, score_reasons = ? WHERE id = ?', score, text, id);
  }
  function rescoreAll(ideal) {
    db.tx(() => { for (const { id } of db.all('SELECT id FROM companies')) rescore(id, ideal); });
  }
  settings.onChange((area, value) => { if (area === 'ideal') rescoreAll(value); });
  return { rescore, rescoreAll };
}
