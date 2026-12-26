import { nowIso } from '../core/clock.js';
import { invalid, notFound } from '../core/errors.js';
import { fold, normaliseEmail, spellingsOf } from '../core/text.js';
import { check, email as emailRule, id as idRule, oneOf } from '../core/validate.js';
import { displayName } from './contacts.js';

/** Texts in which an address or a name could stand besides the contact itself. */
const TEXTS = {
  companies: ['description', 'address', 'phone'], pages: ['title', 'text', 'url'], facts: ['value', 'detail'], notes: ['text'], tasks: ['title'], deals: ['title', 'next_step', 'closed_reason'], replies: ['subject', 'text'], messages: ['subject', 'body', 'detail'],
  proposals: ['recipient', 'intro', 'closing'], proposal_items: ['text'], enrollments: ['detail'], suppressions: ['label', 'note'], research_targets: ['url', 'detail'], posts: ['topic', 'text'], campaign_steps: ['subject', 'body'], contacts: ['legal_note', 'source'],
};
const REMOVED = '[removed]';
const quote = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const like = (text) => `%${fold(text).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const addressPattern = (address) => new RegExp(spellingsOf(address).map(quote).join('|'), 'giu');

/** Information about and deletion of everything stored about one person. */
export function createPrivacy({ db, clock, identity, audit, scoring, campaigns, backup }) {
  /** All contacts of the same person: the chosen one and those with the same address. */
  function subject(input) {
    const { contact_id: id, email } = check({ contact_id: idRule(), email: emailRule() }, input);
    if (!id && !email) throw invalid('Choose a contact or enter an e-mail address.');
    const chosen = id ? db.get('SELECT * FROM contacts WHERE id = ?', id) ?? (() => { throw notFound('This contact'); })() : null;
    const address = email ?? chosen?.email ?? null;
    const contacts = address ? db.all('SELECT * FROM contacts WHERE email_hash = ?', identity.hashEmail(address)) : [];
    if (chosen && !contacts.some((c) => c.id === chosen.id)) contacts.push(chosen);
    return { address, contacts };
  }
  function mentionsOf(address) {
    if (!address) return [];
    const found = [];
    for (const [table, columns] of Object.entries(TEXTS)) {
      for (const column of columns) {
        for (const spelling of spellingsOf(address)) {
          for (const r of db.all(`SELECT rowid AS id, ${column} AS text FROM ${table} WHERE fold(${column}) LIKE ? ESCAPE '\\'`, like(spelling))) {
            if (addressPattern(address).test(r.text) && !found.some((f) => f.table === table && f.column === column && f.id === r.id)) found.push({ table, column, id: r.id, text: r.text });
          }
        }
      }
    }
    return found;
  }

  const api = {
    find(input) {
      const { q } = check({ q: (v) => (typeof v === 'string' && v.trim().length >= 2 && v.length <= 254 ? v.trim() : oneOf('a name or an e-mail address')(v)) }, input);
      const address = normaliseEmail(q);
      const items = db.all(`SELECT k.id, k.kind, k.first_name, k.last_name, k.email, k.role, c.name AS company_name FROM contacts k JOIN companies c ON c.id = k.company_id
        WHERE fold(k.first_name || ' ' || k.last_name) LIKE ? ESCAPE '\\' OR fold(k.email) LIKE ? ESCAPE '\\' ORDER BY k.last_name, k.id LIMIT 50`, like(q), like(address ?? q));
      const other = address && !items.length ? mentionsOf(address).length : 0;
      return { items: items.map((k) => ({ ...k, display_name: displayName(k) })), email: address, mentions: other };
    },
    export(user, input) {
      const { address, contacts } = subject(input);
      const ids = contacts.map((c) => c.id);
      const marks = ids.map(() => '?').join(',') || 'NULL';
      const of = (sql) => db.all(sql.replace('$ids', marks), ...ids);
      audit.record(user, 'personal data exported', { type: 'contact', id: ids[0] ?? null });
      return {
        created_at: nowIso(clock), about: address ?? displayName(contacts[0]),
        contacts: of(`SELECT k.id, c.name AS company, k.kind, k.first_name, k.last_name, k.role, k.level, k.email, k.phone, k.source, k.source_url, k.source_at, k.legal_basis, k.legal_note, k.created_at, k.updated_at FROM contacts k JOIN companies c ON c.id = k.company_id WHERE k.id IN ($ids)`),
        facts: of('SELECT kind, value, detail, source_url, found_at FROM facts WHERE contact_id IN ($ids)'),
        campaigns: of('SELECT c.name, e.status, e.detail, e.updated_at FROM enrollments e JOIN campaigns c ON c.id = e.campaign_id WHERE e.contact_id IN ($ids)'),
        messages: of('SELECT m.subject, m.body, m.status, m.handed_over_at FROM messages m JOIN enrollments e ON e.id = m.enrollment_id WHERE e.contact_id IN ($ids) ORDER BY m.id'),
        replies: of('SELECT kind, mood, subject, text, received_at FROM replies WHERE contact_id IN ($ids) ORDER BY id'),
        notes: of('SELECT kind, text, created_at FROM notes WHERE contact_id IN ($ids) ORDER BY id'),
        tasks: of('SELECT title, due_on, done_at FROM tasks WHERE contact_id IN ($ids) ORDER BY id'),
        deals: of('SELECT title, stage, value_minor, currency, next_step, created_at, closed_at FROM deals WHERE contact_id IN ($ids) ORDER BY id'),
        mentions: mentionsOf(address).filter((m) => m.table !== 'contacts').map(({ table, text }) => ({ where: table, text })),
        do_not_contact: address ? db.all("SELECT reason, note, created_at FROM suppressions WHERE kind = 'address' AND key = ?", identity.hashEmail(address)) : [],
      };
    },
    /**
     * Deletes everything and keeps only hashes, so that the person is neither written to nor
     * collected again. Names in proposals stay, because business documents must often be kept.
     */
    delete(user, input) {
      const { confirm, ...who } = input;
      if (confirm !== true) throw invalid('Please confirm the deletion.');
      const { address, contacts } = subject(who);
      const result = db.tx(() => {
        const now = nowIso(clock);
        const remember = (key) => db.run("INSERT INTO suppressions (kind, key, label, reason, note, created_at) VALUES ('address', ?, '', 'request', '', ?) ON CONFLICT (kind, key) DO UPDATE SET reason = 'request', label = '', note = ''", key, now);
        if (address) remember(identity.hashEmail(address));
        for (const c of contacts) {
          const name = [c.first_name, c.last_name].filter(Boolean).join(' ');
          const { domain } = db.get('SELECT domain FROM companies WHERE id = ?', c.company_id);
          if (c.first_name && c.last_name) {
            remember(identity.hashPerson(name, domain));
            const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${quote(name).replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
            for (const [table, columns] of Object.entries({ pages: ['title', 'text'], facts: ['value', 'detail'], notes: ['text'], tasks: ['title'], companies: ['description'] })) {
              for (const column of columns) {
                for (const r of db.all(`SELECT rowid AS id, ${column} AS text FROM ${table} WHERE ${table === 'companies' ? 'id' : 'company_id'} = ?`, c.company_id)) {
                  const next = r.text.replace(pattern, REMOVED);
                  if (next === r.text) continue;
                  // Two removed facts of the same kind would be equal, which the table refuses.
                  if (table === 'facts' && column === 'value') db.run('DELETE FROM facts WHERE id = ?', r.id);
                  else db.run(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`, next, r.id);
                }
              }
            }
          }
          db.run('DELETE FROM facts WHERE contact_id = ?', c.id);
          db.run('DELETE FROM notes WHERE contact_id = ?', c.id);
          db.run('DELETE FROM tasks WHERE contact_id = ? AND deal_id IS NULL', c.id);
          db.run('DELETE FROM contacts WHERE id = ?', c.id);
        }
        if (address) {
          const pattern = addressPattern(address);
          for (const m of mentionsOf(address)) {
            if (m.table === 'facts' && m.column === 'value') db.run('DELETE FROM facts WHERE id = ?', m.id);
            else db.run(`UPDATE OR REPLACE ${m.table} SET ${m.column} = ? WHERE rowid = ?`, m.text.replace(pattern, REMOVED), m.id);
          }
        }
        for (const id of new Set(contacts.map((c) => c.company_id))) scoring.rescore(id);
        for (const { id } of db.all("SELECT id FROM campaigns WHERE status = 'running'")) campaigns.settle(id);
        audit.record(user, 'personal data deleted', { type: 'contact', detail: { contacts: contacts.length } });
        return { contacts: contacts.length };
      });
      // Deleted content also disappears from the write-ahead file.
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      // The older copies still contain the person until they are replaced.
      return { ...result, backups: backup.list().items.length };
    },
  };
  return api;
}
