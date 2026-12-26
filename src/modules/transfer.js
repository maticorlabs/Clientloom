import { countryCode, countryName } from '../core/countries.js';
import { parseCsv, stringifyCsv } from '../core/csv.js';
import { AppError, invalid } from '../core/errors.js';
import { emailDomain, nameKey, normaliseEmail } from '../core/text.js';
import { check, oneOf, str } from '../core/validate.js';
import { domainOf, websiteOf } from './companies.js';
import { checkLegal, LEGAL_BASES } from './contacts.js';

/** Fields of an import with headings that are recognised by themselves. */
export const IMPORT_FIELDS = {
  company_name: ['company', 'company name', 'organisation', 'organization', 'firma', 'unternehmen', 'account', 'account name', 'name of company', 'société', 'empresa'],
  website: ['website', 'web', 'url', 'homepage', 'domain', 'webseite', 'site', 'company website'],
  industry: ['industry', 'branche', 'sector', 'branch'],
  city: ['city', 'ort', 'stadt', 'town', 'location'],
  country: ['country', 'land', 'country code', 'pays'],
  address: ['address', 'adresse', 'anschrift', 'street', 'strasse', 'straße'],
  company_phone: ['company phone', 'telefon firma', 'main phone', 'switchboard'],
  tags: ['tags', 'tag', 'labels', 'schlagworte'],
  description: ['description', 'beschreibung'],
  full_name: ['name', 'full name', 'contact', 'contact name', 'ansprechpartner', 'person'],
  first_name: ['first name', 'firstname', 'given name', 'vorname', 'prénom'],
  last_name: ['last name', 'lastname', 'surname', 'family name', 'nachname', 'nom'],
  role: ['role', 'title', 'job title', 'position', 'funktion', 'jobtitle'],
  email: ['email', 'e-mail', 'mail', 'email address', 'e-mail address', 'e-mail-adresse'],
  phone: ['phone', 'telephone', 'telefon', 'mobile', 'phone number', 'tel'],
};
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail|gmx|web|t-online|mail|posteo|freenet)\.[a-z.]+$/;
const MAX_LENGTH = { company_name: 200, website: 500, industry: 120, city: 120, address: 400, company_phone: 60, description: 4000, first_name: 100, last_name: 100, role: 150, phone: 60 };

export function suggestMapping(header) {
  const mapping = {};
  const names = header.map((h) => h.trim().toLowerCase().replace(/[_\s]+/g, ' '));
  for (const [field, aliases] of Object.entries(IMPORT_FIELDS)) {
    const index = names.findIndex((n, i) => (n === field.replace(/_/g, ' ') || aliases.includes(n)) && !Object.values(mapping).includes(i));
    if (index >= 0) mapping[field] = index;
  }
  return mapping;
}

export function createTransfer({ db, companies, contacts, scoring, audit, settings }) {
  function read(text) {
    if (typeof text !== 'string' || !text.trim()) throw invalid('The file is empty.');
    const rows = parseCsv(text);
    if (rows.length < 2) throw invalid('The file needs a line with headings and at least one line with data.');
    return { header: rows[0].cells.map((c) => c.trim()), rows: rows.slice(1) };
  }
  function checkMapping(mapping, columns) {
    if (!mapping || typeof mapping !== 'object') throw invalid('Assign the columns first.');
    const clean = {};
    for (const [field, index] of Object.entries(mapping)) {
      if (index === null) continue;
      if (!Object.hasOwn(IMPORT_FIELDS, field) || !Number.isInteger(index) || index < 0 || index >= columns) throw invalid(`The assignment of "${field}" is not valid.`);
      clean[field] = index;
    }
    if (!['company_name', 'website', 'email'].some((f) => f in clean)) throw invalid('At least the company name, the website or the e-mail address must be assigned.');
    return clean;
  }

  /** Turns one line into a company and perhaps a contact, or explains what is wrong. */
  function interpret(cells, mapping) {
    const value = (field) => {
      if (!(field in mapping)) return '';
      // The apostrophe that our own export puts in front of dangerous cells is removed again.
      return (cells[mapping[field]] ?? '').trim().replace(/^'(?=\s*[=+\-@])/, '');
    };
    const get = Object.fromEntries(Object.keys(IMPORT_FIELDS).map((f) => [f, value(f)]));
    for (const [field, max] of Object.entries(MAX_LENGTH)) if (get[field].length > max) throw invalid(`"${field.replace(/_/g, ' ')}" is longer than ${max} characters`);
    const email = get.email ? normaliseEmail(get.email) : null;
    if (get.email && !email) throw invalid(`"${get.email.slice(0, 60)}" is not a valid e-mail address`);
    let website = '';
    if (get.website) {
      website = websiteOf(get.website);
      if (!website || !domainOf(website)?.includes('.')) throw invalid(`"${get.website.slice(0, 60)}" is not a valid web address`);
    }
    const mailDomain = email && !FREE_MAIL.test(emailDomain(email)) ? emailDomain(email) : '';
    const name = get.company_name || (website && domainOf(website)) || mailDomain;
    if (!name) throw invalid('Neither company name nor website is given');
    const code = countryCode(get.country);
    if (get.country && !code) throw invalid(`The country "${get.country.slice(0, 40)}" is not known`);
    let { first_name: first, last_name: last } = get;
    if (!first && !last && get.full_name) {
      if (get.full_name.includes(',')) [last, first] = get.full_name.split(',').map((x) => x.trim());
      else { const parts = get.full_name.split(/\s+/); last = parts.pop(); first = parts.join(' '); }
    }
    return {
      company: { name, website, industry: get.industry, city: get.city, country: code, address: get.address, phone: get.company_phone, description: get.description },
      tags: get.tags.split(/[,;|]/).map((x) => x.trim().slice(0, 40)).filter(Boolean).slice(0, 30),
      contact: email || first || last ? { kind: !first && !last ? 'general' : 'person', first_name: first ?? '', last_name: last ?? '', role: get.role, email, phone: get.phone } : null,
    };
  }

  return {
    preview(input) {
      const { header, rows } = read(input.text);
      const mapping = input.mapping ? checkMapping(input.mapping, header.length) : suggestMapping(header);
      const usable = ['company_name', 'website', 'email'].some((f) => f in mapping);
      const errors = [];
      const sample = [];
      for (const row of usable ? rows : []) {
        try {
          const result = interpret(row.cells, mapping);
          if (sample.length < 8) sample.push({ line: row.line, ...result });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          errors.push({ line: row.line, reason: error.message });
        }
      }
      return { header, mapping, fields: Object.keys(IMPORT_FIELDS), rows: rows.length, usable, valid: usable ? rows.length - errors.length : 0, errors: errors.slice(0, 200), error_count: errors.length, sample, first: rows.slice(0, 3).map((r) => r.cells) };
    },

    run(user, input) {
      const { header, rows } = read(input.text);
      const mapping = checkMapping(input.mapping, header.length);
      const { source, legal_basis: basis, legal_note: note } = check({ source: str(200, { required: true }), legal_basis: oneOf(...LEGAL_BASES), legal_note: str(500) }, { source: input.source, legal_basis: input.legal_basis ?? 'undecided', legal_note: input.legal_note ?? '' });
      checkLegal(basis, note);
      const result = { companies_created: 0, companies_known: 0, contacts_created: 0, contacts_known: 0, errors: [], error_count: 0 };
      const touched = new Set();
      db.tx(() => {
        for (const row of rows) {
          try {
            db.tx(() => {
              const { company: data, contact, tags } = interpret(row.cells, mapping);
              const found = companies.byDomain(domainOf(data.website)) ?? (data.website ? undefined : companies.byNameKey(nameKey(data.name)));
              let id = found?.id;
              if (found) companies.fillEmpty(id, data);
              else ({ id } = companies.create({ ...data, tags }, { source: 'import', rescore: false }));
              if (found && tags.length) companies.addTags(id, tags);
              let known = false;
              if (contact) {
                known = Boolean(contact.email
                  ? db.get('SELECT 1 AS x FROM contacts WHERE company_id = ? AND email = ?', id, contact.email)
                  : db.get('SELECT 1 AS x FROM contacts WHERE company_id = ? AND first_name = ? AND last_name = ?', id, contact.first_name, contact.last_name));
                if (!known) contacts.create({ ...contact, company_id: id, legal_basis: basis, legal_note: note }, { source: `import: ${source}`, rescore: false });
              }
              touched.add(id);
              result[found ? 'companies_known' : 'companies_created'] += touched.has(`seen${id}`) ? 0 : 1;
              touched.add(`seen${id}`);
              if (contact) result[known ? 'contacts_known' : 'contacts_created'] += 1;
            });
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            result.error_count += 1;
            if (result.errors.length < 500) result.errors.push({ line: row.line, reason: error.message });
          }
        }
        const ideal = settings.get('ideal');
        for (const id of touched) if (typeof id === 'number') scoring.rescore(id, ideal);
        audit.record(user, 'import', { type: 'company', detail: { rows: rows.length, companies: result.companies_created, contacts: result.contacts_created, errors: result.error_count } });
      });
      return result;
    },

    export(user, kind) {
      const text = kind === 'companies' ? this.companiesCsv() : this.contactsCsv();
      audit.record(user, 'export', { detail: { kind } });
      return text;
    },
    companiesCsv() {
      const rows = db.all(`SELECT c.*, (SELECT group_concat(t.name, '; ') FROM company_tags x JOIN tags t ON t.id = x.tag_id WHERE x.company_id = c.id) AS tags FROM companies c ORDER BY c.name COLLATE NOCASE`);
      return stringifyCsv(['company name', 'website', 'industry', 'city', 'country', 'address', 'company phone', 'tags', 'description', 'stage', 'score', 'source', 'created'],
        rows.map((c) => [c.name, c.website, c.industry, c.city, countryName(c.country), c.address, c.phone, c.tags, c.description, c.stage, c.score, c.source, c.created_at.slice(0, 10)]));
    },
    contactsCsv() {
      const rows = db.all('SELECT k.*, c.name AS company_name, c.website, c.country FROM contacts k JOIN companies c ON c.id = k.company_id ORDER BY c.name COLLATE NOCASE, k.last_name');
      return stringifyCsv(['company name', 'website', 'country', 'first name', 'last name', 'role', 'level', 'email', 'phone', 'legal basis', 'legal note', 'source', 'source page', 'source date'],
        rows.map((k) => [k.company_name, k.website, countryName(k.country), k.first_name, k.last_name, k.role, k.level, k.email, k.phone, k.legal_basis, k.legal_note, k.source, k.source_url, k.source_at.slice(0, 10)]));
    },
  };
}
