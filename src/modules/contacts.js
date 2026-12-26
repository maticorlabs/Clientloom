import { nowIso } from '../core/clock.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { check, email, id as idRule, list, oneOf, optional, pageOf, str, url } from '../core/validate.js';
import { fold } from '../core/text.js';
import { levelOf } from './roles.js';

export const LEGAL_BASES = ['undecided', 'consent', 'existing_customer', 'legitimate_interest', 'none'];
export const LEVELS = ['leader', 'manager', 'other'];
const rules = {
  kind: oneOf('person', 'general'), first_name: str(100), last_name: str(100), role: str(150), level: oneOf(...LEVELS), email: email(), phone: str(60),
  legal_basis: oneOf(...LEGAL_BASES), legal_note: str(500),
};
const like = (text) => `%${fold(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const displayName = (c) => [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || (c.kind === 'general' ? 'General address' : 'Without name');

export function checkLegal(basis, note) {
  if (basis === 'consent' && !note) throw invalid('Consent needs a note: when and how was it given?', { legal_note: 'is required for consent' });
}

export function createContacts({ db, clock, scoring, identity, audit }) {
  const row = (id) => db.get('SELECT * FROM contacts WHERE id = ?', id) ?? (() => { throw notFound('This contact'); })();
  const shape = ({ email_hash, edited_fields, is_sample, ...c }) => ({ ...c, is_sample: Boolean(is_sample), display_name: displayName(c) });
  const hash = (address) => (address ? identity.hashEmail(address) : null);

  function refuseDuplicate(companyId, address, exceptId = 0) {
    const other = address && db.get('SELECT id FROM contacts WHERE company_id = ? AND email = ? AND id <> ?', companyId, address, exceptId);
    if (other) throw conflict('This company already has a contact with this e-mail address.', { contact_id: other.id });
  }

  /** The filter of the contact list, also used to add recipients. */
  function filterOf(query) {
    const where = [];
    const params = [];
    for (const word of String(query.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
      where.push("fold(concat_ws(char(10), k.first_name, k.last_name, k.email, k.role, c.name)) LIKE ? ESCAPE '\\'");
      params.push(like(word));
    }
    for (const [name, options] of [['level', LEVELS], ['legal_basis', LEGAL_BASES]]) {
      if (query[name] && options.includes(query[name])) { where.push(`k.${name} = ?`); params.push(query[name]); }
    }
    if (query.with_email === '1') where.push('k.email IS NOT NULL');
    if (query.tag) { where.push('EXISTS (SELECT 1 FROM company_tags x JOIN tags t ON t.id = x.tag_id WHERE x.company_id = c.id AND t.name = ?)'); params.push(String(query.tag)); }
    if (Number(query.min_score) > 0) { where.push('c.score >= ?'); params.push(Number(query.min_score)); }
    return { filter: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
  }

  return {
    row,
    idsFor(query, limit) {
      const { filter, params } = filterOf(query);
      return db.all(`SELECT k.id FROM contacts k JOIN companies c ON c.id = k.company_id ${filter} ORDER BY c.score DESC, k.id LIMIT ?`, ...params, limit).map((r) => r.id);
    },
    create(input, { source = 'manual', sourceUrl = '', sample = false, rescore = true } = {}) {
      const data = check({
        ...rules, company_id: idRule({ required: true }), kind: optional(rules.kind, 'person'), level: optional(rules.level, null),
        legal_basis: optional(rules.legal_basis, 'undecided'), source: optional(str(300), ''), source_url: optional(url(), ''),
      }, input);
      if (!data.first_name && !data.last_name && !data.email) throw invalid('A contact needs a name or an e-mail address.', { last_name: 'or an e-mail address is required' });
      checkLegal(data.legal_basis, data.legal_note);
      return db.tx(() => {
        if (!db.get('SELECT 1 AS x FROM companies WHERE id = ?', data.company_id)) throw notFound('This company');
        refuseDuplicate(data.company_id, data.email);
        const now = nowIso(clock);
        const { id } = db.run(`INSERT INTO contacts (company_id, kind, first_name, last_name, role, level, email, email_hash, phone, source, source_url, source_at, legal_basis, legal_note, is_sample, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, data.company_id, data.kind, data.first_name, data.last_name, data.role, data.level ?? levelOf(data.role), data.email, hash(data.email), data.phone,
        data.source || source, data.source_url || sourceUrl, now, data.legal_basis, data.legal_note, Number(sample), now, now);
        if (rescore) scoring.rescore(data.company_id);
        return shape(row(id));
      });
    },
    update(id, input) {
      const old = row(id);
      const data = check(rules, input, { partial: true });
      // A new role proposes a new level unless a person has chosen one.
      const edited = new Set(JSON.parse(old.edited_fields));
      if (data.role !== undefined && data.role !== old.role && data.level === undefined && !edited.has('level')) data.level = levelOf(data.role);
      else if (data.level !== undefined && data.level !== old.level) edited.add('level');
      const next = { ...old, ...data };
      if (!next.first_name && !next.last_name && !next.email) throw invalid('A contact needs a name or an e-mail address.', { last_name: 'or an e-mail address is required' });
      if (data.legal_basis !== undefined || data.legal_note !== undefined) checkLegal(next.legal_basis, next.legal_note);
      for (const name of ['first_name', 'last_name', 'role', 'email', 'phone']) if (data[name] !== undefined && data[name] !== old[name]) edited.add(name);
      return db.tx(() => {
        refuseDuplicate(next.company_id, next.email, id);
        db.run('UPDATE contacts SET kind = ?, first_name = ?, last_name = ?, role = ?, level = ?, email = ?, email_hash = ?, phone = ?, legal_basis = ?, legal_note = ?, edited_fields = ?, updated_at = ? WHERE id = ?',
          next.kind, next.first_name, next.last_name, next.role, next.level, next.email, hash(next.email), next.phone, next.legal_basis, next.legal_note, JSON.stringify([...edited]), nowIso(clock), id);
        // The approval of a campaign was given for the old address.
        if (next.email !== old.email) db.run("UPDATE enrollments SET status = 'stopped', detail = 'The address was changed after the approval.', due_at = NULL WHERE contact_id = ? AND status = 'active'", id);
        scoring.rescore(next.company_id);
        return shape(row(id));
      });
    },
    setLegalBasis(user, input) {
      const { ids, legal_basis: basis, legal_note: note } = check({ ids: list(idRule({ required: true }), 1000, { min: 1 }), legal_basis: rules.legal_basis, legal_note: rules.legal_note }, input);
      checkLegal(basis, note);
      return db.tx(() => {
        let changed = 0;
        const companies = new Set();
        for (const id of ids) {
          changed += db.run('UPDATE contacts SET legal_basis = ?, legal_note = ?, updated_at = ? WHERE id = ?', basis, note, nowIso(clock), id).changes;
          const company = db.get('SELECT company_id FROM contacts WHERE id = ?', id)?.company_id;
          if (company) companies.add(company);
        }
        for (const id of companies) scoring.rescore(id);
        audit.record(user, 'legal basis set', { type: 'contact', detail: { basis, contacts: changed } });
        return { changed };
      });
    },
    remove(user, id) {
      const contact = row(id);
      db.tx(() => {
        db.run('DELETE FROM contacts WHERE id = ?', id);
        scoring.rescore(contact.company_id);
        audit.record(user, 'contact deleted', { type: 'contact', id });
      });
    },
    get(id) {
      const contact = shape(row(id));
      return {
        ...contact,
        company: db.get('SELECT id, name, website, city, country FROM companies WHERE id = ?', contact.company_id),
        facts: db.all('SELECT id, kind, value, detail, source_url, found_at, confidence FROM facts WHERE contact_id = ? ORDER BY id', id),
      };
    },
    list(query) {
      const page = pageOf(query);
      const { filter, params } = filterOf(query);
      const items = db.all(`SELECT k.id, k.company_id, k.kind, k.first_name, k.last_name, k.role, k.level, k.email, k.phone, k.source, k.source_url, k.source_at, k.legal_basis, k.legal_note, k.is_sample,
        c.name AS company_name, c.score AS company_score, c.country AS company_country FROM contacts k JOIN companies c ON c.id = k.company_id ${filter}
        ORDER BY c.score DESC, c.id, CASE k.level WHEN 'leader' THEN 0 WHEN 'manager' THEN 1 ELSE 2 END, k.id LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset);
      return { items: items.map((k) => ({ ...k, is_sample: Boolean(k.is_sample), display_name: displayName(k) })), total: db.get(`SELECT count(*) AS n FROM contacts k JOIN companies c ON c.id = k.company_id ${filter}`, ...params).n, page: page.page, pageSize: page.pageSize };
    },
  };
}
