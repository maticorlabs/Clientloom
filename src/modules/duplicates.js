import { nowIso } from '../core/clock.js';
import { invalid } from '../core/errors.js';

/** True if two texts differ by exactly one inserted, removed or changed letter (not a digit). */
export function almostEqual(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 8 || long.length - short.length > 1) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i += 1;
  let j = 0;
  while (j < short.length - i && short[short.length - 1 - j] === long[long.length - 1 - j]) j += 1;
  const rest = [short.slice(i, short.length - j), long.slice(i, long.length - j)];
  return rest[0].length <= 1 && rest[1].length === 1 && !rest.some((x) => /[\d\s]/.test(x));
}

const digits = (phone) => phone.replace(/\D/g, '').replace(/^0+/, '');

export function createDuplicates({ db, clock, companies, scoring, audit }) {
  const pairKey = (a, b) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  function mergeContact(keep, drop) {
    db.run('UPDATE notes SET contact_id = ? WHERE contact_id = ?', keep.id, drop.id);
    db.run('UPDATE tasks SET contact_id = ? WHERE contact_id = ?', keep.id, drop.id);
    db.run('UPDATE deals SET contact_id = ? WHERE contact_id = ?', keep.id, drop.id);
    db.run('UPDATE facts SET contact_id = ? WHERE contact_id = ?', keep.id, drop.id);
    db.run('UPDATE replies SET contact_id = ? WHERE contact_id = ?', keep.id, drop.id);
    const ended = ['unsubscribed', 'replied', 'bounced', 'stopped'];
    for (const mine of db.all('SELECT * FROM enrollments WHERE contact_id = ?', drop.id)) {
      const other = db.get('SELECT * FROM enrollments WHERE contact_id = ? AND campaign_id = ?', keep.id, mine.campaign_id);
      // Whoever answered or was stopped in one of the two entries gets nothing more.
      const end = [mine, other].find((e) => e && ended.includes(e.status))?.status ?? (mine.status === 'active' && drop.email !== keep.email ? 'stopped' : null);
      if (end) for (const e of [mine, other].filter(Boolean)) { db.run('UPDATE enrollments SET status = ?, due_at = NULL WHERE id = ?', end, e.id); e.status = end; }
      // In one campaign only the entry that has got further remains, so nobody starts again.
      if (other && other.next_step >= mine.next_step && other.status !== 'selected') continue;
      if (other) db.run('DELETE FROM enrollments WHERE id = ?', other.id);
      db.run('UPDATE enrollments SET contact_id = ? WHERE id = ?', keep.id, mine.id);
    }
    // An objection always wins; otherwise a decision wins over "undecided".
    const basis = [keep, drop].find((c) => c.legal_basis === 'none') ?? (keep.legal_basis === 'undecided' ? drop : keep);
    db.run('UPDATE contacts SET first_name = ?, last_name = ?, role = ?, level = ?, phone = ?, legal_basis = ?, legal_note = ?, updated_at = ? WHERE id = ?',
      keep.first_name || drop.first_name, keep.last_name || drop.last_name, keep.role || drop.role, keep.role ? keep.level : drop.level, keep.phone || drop.phone, basis.legal_basis, basis.legal_note, nowIso(clock), keep.id);
    db.run('DELETE FROM contacts WHERE id = ?', drop.id);
  }

  let counted = { key: '', total: 0 };
  const api = {
    /** For the page Today; counted again only after a change. */
    count() {
      const { a, b, c, d } = db.get('SELECT (SELECT count(*) FROM companies) AS a, (SELECT max(updated_at) FROM companies) AS b, (SELECT count(*) FROM distinct_pairs) AS c, (SELECT max(updated_at) FROM contacts) AS d');
      const key = [a, b, c, d].join('|');
      if (counted.key !== key) counted = { key, total: api.list({ limit: 0 }).total };
      return counted.total;
    },
    list({ limit = 100 } = {}) {
      const all = db.all('SELECT id, name, name_key, domain, city, phone, score FROM companies ORDER BY id');
      const byId = new Map(all.map((c) => [c.id, c]));
      const separate = new Set(db.all('SELECT low_id, high_id FROM distinct_pairs').map((p) => `${p.low_id}:${p.high_id}`));
      const pairs = new Map();
      const add = (a, b, reason) => {
        const key = pairKey(a, b);
        if (a === b || separate.has(key) || pairs.has(key)) return;
        pairs.set(key, reason);
      };
      const group = (keyOf, reason, similar) => {
        const groups = new Map();
        for (const c of all) {
          const key = keyOf(c);
          if (key) groups.set(key, [...(groups.get(key) ?? []), c]);
        }
        for (const members of groups.values()) {
          // Very large groups would mean a meaningless characteristic.
          for (let i = 0; i < members.length && members.length <= 60; i += 1) for (let j = i + 1; j < members.length; j += 1) if (!similar || similar(members[i], members[j])) add(members[i].id, members[j].id, reason);
        }
      };
      group((c) => c.name_key.replace(/ /g, ''), 'Same name');
      for (const p of db.all('SELECT a.company_id AS a, b.company_id AS b FROM contacts a JOIN contacts b ON a.email = b.email AND a.company_id < b.company_id GROUP BY 1, 2 LIMIT 500')) add(p.a, p.b, 'Same e-mail address of a contact');
      group((c) => { const d = digits(c.phone); return d.length >= 7 ? d : ''; }, 'Same telephone number');
      group((c) => (c.name_key.length >= 8 ? c.name_key.slice(0, 4) : ''), 'Similar name', (a, b) => almostEqual(a.name_key, b.name_key));
      group((c) => (c.name_key.length >= 8 ? c.name_key.slice(-4) : ''), 'Similar name', (a, b) => almostEqual(a.name_key, b.name_key));
      return { total: pairs.size, items: [...pairs].slice(0, limit).map(([key, reason]) => ({ reason, companies: key.split(':').map((id) => { const { name_key, ...c } = byId.get(Number(id)); return c; }) })) };
    },
    markDistinct(a, b) {
      if (a === b) throw invalid('These are the same company.');
      companies.row(a);
      companies.row(b);
      db.run('INSERT INTO distinct_pairs (low_id, high_id) VALUES (?, ?) ON CONFLICT DO NOTHING', Math.min(a, b), Math.max(a, b));
    },
    /** Everything of the second company moves to the first one; nothing is lost. */
    merge(user, keepId, dropId) {
      if (keepId === dropId) throw invalid('A company cannot be merged with itself.');
      return db.tx(() => {
        const keep = companies.row(keepId);
        const drop = companies.row(dropId);
        for (const contact of db.all('SELECT * FROM contacts WHERE company_id = ?', dropId)) {
          const same = contact.email
            ? db.get('SELECT * FROM contacts WHERE company_id = ? AND email = ?', keepId, contact.email)
            : db.get('SELECT * FROM contacts WHERE company_id = ? AND first_name = ? AND last_name = ? AND last_name <> ?', keepId, contact.first_name, contact.last_name, '');
          if (same) mergeContact(same, contact);
          else db.run('UPDATE contacts SET company_id = ? WHERE id = ?', keepId, contact.id);
        }
        for (const table of ['notes', 'deals', 'tasks', 'research_targets']) db.run(`UPDATE ${table} SET company_id = ? WHERE company_id = ?`, keepId, dropId);
        for (const table of ['facts', 'pages', 'company_tags']) db.run(`UPDATE OR IGNORE ${table} SET company_id = ? WHERE company_id = ?`, keepId, dropId);
        // Facts that both companies had stay with the first one, but may belong to a contact that has moved.
        db.run('DELETE FROM companies WHERE id = ?', dropId);
        companies.fillEmpty(keepId, drop);
        const order = ['new', 'contacted', 'replied', 'customer'];
        // The decision that a company is not interested must not get lost.
        const further = drop.stage === 'not_interested' || order.indexOf(drop.stage) > order.indexOf(keep.stage);
        if (further && keep.stage !== 'not_interested') db.run('UPDATE companies SET stage = ? WHERE id = ?', drop.stage, keepId);
        companies.systemNote(keepId, `Merged with "${drop.name}"${drop.domain ? ` (${drop.domain})` : ''}.`);
        scoring.rescore(keepId);
        audit.record(user, 'companies merged', { type: 'company', id: keepId, detail: { removed: dropId } });
        return companies.get(keepId);
      });
    },
  };
  return api;
}
