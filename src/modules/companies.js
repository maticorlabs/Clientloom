import { nowIso } from '../core/clock.js';
import { countryCode } from '../core/countries.js';
import { conflict, forbidden, invalid, notFound } from '../core/errors.js';
import { fold, nameKey, webUrl } from '../core/text.js';
import { check, id as idRule, list, oneOf, optional, pageOf, str } from '../core/validate.js';

export const COMPANY_STAGES = ['new', 'contacted', 'replied', 'customer', 'not_interested'];
const SORTS = { score: 'c.score DESC, c.id', name: 'c.name COLLATE NOCASE, c.id', newest: 'c.id DESC', researched: 'c.researched_at DESC, c.id' };

/** Accepts "firma.de" as well as a full address. */
export function websiteOf(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return webUrl(/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text) ? text : `https://${text}`);
}
export function domainOf(website) {
  try {
    return new URL(website).hostname.replace(/^www\./, '').replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}
const website = (value) => {
  const clean = websiteOf(str(500)(value));
  if (value && (!clean || !new URL(clean).hostname.includes('.'))) return oneOf('a web address such as https://www.example.com')(value);
  return clean;
};
export const country = (value) => {
  const text = str(80)(value);
  const code = countryCode(text);
  return !text || code ? code : oneOf('a known country, for example Germany or DE')(text);
};
const rules = {
  name: str(200, { required: true }), website, industry: str(120), city: str(120), country, address: str(400, { lines: true }),
  phone: str(60), description: str(4000, { lines: true }), stage: oneOf(...COMPANY_STAGES),
};
const like = (text) => `%${fold(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function createCompanies({ db, clock, scoring, audit }) {
  const row = (id) => db.get('SELECT * FROM companies WHERE id = ?', id) ?? (() => { throw notFound('This company'); })();
  const tagsOf = (id) => db.all('SELECT t.name FROM company_tags x JOIN tags t ON t.id = x.tag_id WHERE x.company_id = ? ORDER BY t.name', id).map((t) => t.name);
  const shape = ({ score_reasons, edited_fields, name_key, is_sample, ...c }) => ({ ...c, is_sample: Boolean(is_sample), score_reasons: JSON.parse(score_reasons), tags: tagsOf(c.id) });

  function refuseDuplicate(domain, exceptId = 0) {
    const other = domain && db.get('SELECT id, name FROM companies WHERE domain = ? AND id <> ?', domain, exceptId);
    if (other) throw conflict(`The website ${domain} already belongs to "${other.name}".`, { company_id: other.id });
  }
  function setTags(id, names) {
    db.run('DELETE FROM company_tags WHERE company_id = ?', id);
    for (const name of names) {
      db.run('INSERT INTO tags (name) VALUES (?) ON CONFLICT (name) DO NOTHING', name);
      db.run('INSERT INTO company_tags (company_id, tag_id) SELECT ?, id FROM tags WHERE name = ? ON CONFLICT DO NOTHING', id, name);
    }
    db.run('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM company_tags)');
  }
  const tagRule = list(str(40), 30);

  const api = {
    row,
    byDomain: (domain) => (domain ? db.get('SELECT * FROM companies WHERE domain = ?', domain) : undefined),
    byNameKey: (key) => (key ? db.get('SELECT * FROM companies WHERE name_key = ? ORDER BY id', key) : undefined),

    create(input, { source = 'manual', sample = false, rescore = true } = {}) {
      const { tags = [], ...fields } = input;
      const data = check({ ...rules, stage: optional(rules.stage, 'new') }, fields);
      const names = check({ tags: tagRule }, { tags }).tags;
      const domain = domainOf(data.website);
      return db.tx(() => {
        refuseDuplicate(domain);
        const now = nowIso(clock);
        const { id } = db.run(`INSERT INTO companies (name, domain, website, industry, city, country, address, phone, description, stage, source, name_key, is_sample, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, data.name, domain, data.website, data.industry, data.city, data.country, data.address, data.phone, data.description, data.stage, source, nameKey(data.name), Number(sample), now, now);
        setTags(id, names);
        if (rescore) scoring.rescore(id);
        return shape(row(id));
      });
    },

    /** Changes by a person are remembered, so that research does not overwrite them. */
    update(id, input) {
      const { tags, ...fields } = input;
      const old = row(id);
      const data = check(rules, fields, { partial: true });
      return db.tx(() => {
        const next = { ...old, ...data };
        const domain = domainOf(next.website);
        refuseDuplicate(domain, id);
        const edited = new Set(JSON.parse(old.edited_fields));
        for (const name of Object.keys(data)) if (data[name] !== old[name]) edited.add(name);
        db.run(`UPDATE companies SET name = ?, domain = ?, website = ?, industry = ?, city = ?, country = ?, address = ?, phone = ?, description = ?, stage = ?, name_key = ?, edited_fields = ?, updated_at = ? WHERE id = ?`,
          next.name, domain, next.website, next.industry, next.city, next.country, next.address, next.phone, next.description, next.stage, nameKey(next.name), JSON.stringify([...edited]), nowIso(clock), id);
        if (tags !== undefined) setTags(id, check({ tags: tagRule }, { tags }).tags);
        scoring.rescore(id);
        return shape(row(id));
      });
    },

    /** Fills only empty fields that no person has emptied on purpose. */
    fillEmpty(id, values) {
      const old = row(id);
      const edited = new Set(JSON.parse(old.edited_fields));
      for (const field of ['industry', 'city', 'country', 'address', 'phone', 'description']) {
        const value = values[field];
        if (value && !old[field] && !edited.has(field)) db.run(`UPDATE companies SET ${field} = ?, updated_at = ? WHERE id = ?`, value, nowIso(clock), id);
      }
      if (values.website && !old.website && !edited.has('website') && !db.get('SELECT 1 AS x FROM companies WHERE domain = ?', domainOf(values.website))) {
        db.run('UPDATE companies SET website = ?, domain = ? WHERE id = ?', values.website, domainOf(values.website), id);
      }
    },
    addTags: (id, names) => setTags(id, [...new Set([...tagsOf(id), ...names])]),

    /** Moves the company forward, never backward, and leaves decisions of people alone. */
    advance(id, stage) {
      const order = ['new', 'contacted', 'replied', 'customer'];
      const current = db.get('SELECT stage FROM companies WHERE id = ?', id)?.stage;
      if (order.includes(current) && order.indexOf(stage) > order.indexOf(current)) db.run('UPDATE companies SET stage = ?, updated_at = ? WHERE id = ?', stage, nowIso(clock), id);
    },

    remove(user, id) {
      row(id);
      db.tx(() => {
        db.run('DELETE FROM companies WHERE id = ?', id);
        db.run('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM company_tags)');
        audit.record(user, 'company deleted', { type: 'company', id });
      });
    },

    get(id) {
      const company = shape(row(id));
      return {
        ...company,
        contacts: db.all('SELECT id, kind, first_name, last_name, role, level, email, phone, source, source_url, source_at, legal_basis, legal_note, is_sample FROM contacts WHERE company_id = ? ORDER BY CASE level WHEN \'leader\' THEN 0 WHEN \'manager\' THEN 1 ELSE 2 END, kind DESC, last_name', id),
        facts: db.all('SELECT id, contact_id, kind, value, detail, source_url, found_at, confidence FROM facts WHERE company_id = ? ORDER BY kind, id', id),
        pages: db.all('SELECT url, kind, title, outcome, fetched_at FROM pages WHERE company_id = ? ORDER BY id', id),
        notes: api.notes('company_id', id),
        deals: db.all('SELECT id, title, stage, value_minor, currency, closed_at FROM deals WHERE company_id = ? ORDER BY closed_at IS NOT NULL, id DESC', id),
        tasks: db.all('SELECT id, title, due_on, done_at FROM tasks WHERE company_id = ? ORDER BY done_at IS NOT NULL, due_on IS NULL, due_on', id),
      };
    },

    list(query) {
      const page = pageOf(query);
      const where = [];
      const params = [];
      for (const word of String(query.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
        // Names of countries in other languages lead to the stored code.
        where.push("(fold(concat_ws(char(10), c.name, c.domain, c.city, c.industry, c.country, country_name(c.country))) LIKE ? ESCAPE '\\' OR c.country = ? OR EXISTS (SELECT 1 FROM company_tags x JOIN tags t ON t.id = x.tag_id WHERE x.company_id = c.id AND fold(t.name) LIKE ? ESCAPE '\\'))");
        params.push(like(word), (word.length > 2 && countryCode(word)) || '-', like(word));
      }
      if (query.stage) { where.push('c.stage = ?'); params.push(String(query.stage)); }
      if (query.tag) { where.push('EXISTS (SELECT 1 FROM company_tags x JOIN tags t ON t.id = x.tag_id WHERE x.company_id = c.id AND t.name = ?)'); params.push(String(query.tag)); }
      if (Number(query.min_score) > 0) { where.push('c.score >= ?'); params.push(Number(query.min_score)); }
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const order = Object.hasOwn(SORTS, query.sort ?? '') ? SORTS[query.sort] : SORTS.score;
      const rows = db.all(`SELECT c.id, c.name, c.domain, c.website, c.industry, c.city, c.country, c.stage, c.score, c.score_reasons, c.is_sample, c.researched_at,
          (SELECT count(*) FROM contacts k WHERE k.company_id = c.id) AS contact_count FROM companies c ${filter} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset);
      return {
        items: rows.map(({ score_reasons, is_sample, ...c }) => ({ ...c, is_sample: Boolean(is_sample), score_reasons: JSON.parse(score_reasons), tags: tagsOf(c.id) })),
        total: db.get(`SELECT count(*) AS n FROM companies c ${filter}`, ...params).n, page: page.page, pageSize: page.pageSize,
      };
    },
    tags: () => db.all('SELECT t.name, count(*) AS n FROM tags t JOIN company_tags x ON x.tag_id = t.id GROUP BY t.id ORDER BY t.name'),

    notes(column, id) {
      if (!['company_id', 'contact_id', 'deal_id'].includes(column)) throw new Error('Unknown column');
      return db.all(`SELECT n.id, n.kind, n.text, n.created_at, n.user_id, n.deal_id, n.contact_id, u.name AS user_name FROM notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.${column} = ? ORDER BY n.created_at DESC, n.id DESC LIMIT 300`, id);
    },
    addNote(user, input) {
      const data = check({ text: str(5000, { required: true, lines: true }), kind: optional(oneOf('note', 'call', 'meeting', 'email'), 'note'), company_id: idRule(), contact_id: idRule(), deal_id: idRule() }, input);
      const deal = data.deal_id && (db.get('SELECT company_id FROM deals WHERE id = ?', data.deal_id) ?? (() => { throw notFound('This deal'); })());
      const contact = data.contact_id && (db.get('SELECT company_id FROM contacts WHERE id = ?', data.contact_id) ?? (() => { throw notFound('This contact'); })());
      const company = data.company_id ?? deal?.company_id ?? contact?.company_id ?? null;
      if (!company) throw invalid('A note needs a company, a contact or a deal.');
      row(company);
      if ([deal, contact].some((x) => x && x.company_id !== company)) throw invalid('The contact or the deal belongs to another company.');
      const { id } = db.run('INSERT INTO notes (company_id, contact_id, deal_id, kind, text, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', company, data.contact_id, data.deal_id, data.kind, data.text, user.id, nowIso(clock));
      return db.get('SELECT * FROM notes WHERE id = ?', id);
    },
    /** A line of the history written by the program itself. */
    systemNote(companyId, text, { contactId = null, dealId = null } = {}) {
      db.run("INSERT INTO notes (company_id, contact_id, deal_id, kind, text, created_at) VALUES (?, ?, ?, 'system', ?, ?)", companyId, contactId, dealId, text, nowIso(clock));
    },
    removeNote(user, id) {
      const note = db.get('SELECT * FROM notes WHERE id = ?', id);
      if (!note) throw notFound('This note');
      if (note.kind === 'system') throw forbidden('Entries written by the program cannot be deleted.');
      if (user.role !== 'admin' && note.user_id !== user.id) throw forbidden('You can delete only your own notes.');
      db.run('DELETE FROM notes WHERE id = ?', id);
    },
  };
  return api;
}
