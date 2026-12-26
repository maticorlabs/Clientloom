import { nowIso } from '../core/clock.js';
import { forbidden, invalid, notFound } from '../core/errors.js';
import { emailDomain, normaliseEmail, readableDomain } from '../core/text.js';
import { check, pageOf, str } from '../core/validate.js';
import { settleCampaigns } from './campaigns.js';
import { displayName } from './contacts.js';

const LOCKED = ['unsubscribed', 'request'];
const DOMAIN = /^(?=.{4,253}$)([\p{L}\p{N}]([\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}][\p{L}\p{N}-]*$/u;
const mask = (address) => `${address[0]}…@${emailDomain(address)}`;

/** Addresses and domains that never receive a campaign message. Addresses are kept as hashes only. */
export function createSuppression({ db, clock, identity, companies, audit }) {
  function insert(kind, key, label, reason, note) {
    // A stronger reason replaces a weaker one, never the other way round.
    db.run(`INSERT INTO suppressions (kind, key, label, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (kind, key) DO UPDATE SET reason = excluded.reason, note = excluded.note
      WHERE (excluded.reason = 'request' AND reason <> 'request') OR (excluded.reason = 'unsubscribed' AND reason NOT IN ('unsubscribed', 'request'))`, kind, key, label, reason, note, nowIso(clock));
  }
  /** Ends all sequences to this address. */
  function stopAll(hash, status, detail) {
    db.run("UPDATE enrollments SET status = ?, detail = ?, due_at = NULL, updated_at = ? WHERE status IN ('active', 'selected') AND contact_id IN (SELECT id FROM contacts WHERE email_hash = ?)", status, detail, nowIso(clock), hash);
    // The answer may come after the last message: then it belongs to the campaign that wrote last.
    if (status !== 'stopped') db.run(`UPDATE enrollments SET status = ?, detail = ?, updated_at = ? WHERE status = 'finished' AND id = (SELECT m.enrollment_id FROM messages m JOIN enrollments e ON e.id = m.enrollment_id
      JOIN contacts k ON k.id = e.contact_id WHERE k.email_hash = ? AND m.status = 'sent' ORDER BY m.id DESC LIMIT 1)`, status, detail, nowIso(clock), hash);
    settleCampaigns(db, clock);
  }

  const api = {
    /** The reason why this address must not receive anything, or null. */
    find(address) {
      const hash = identity.hashEmail(address);
      const own = db.get("SELECT reason FROM suppressions WHERE kind = 'address' AND key = ?", hash);
      if (own) return own.reason;
      const parts = readableDomain(emailDomain(address)).split('.');
      for (let i = 0; i < parts.length - 1; i += 1) {
        const row = db.get("SELECT reason FROM suppressions WHERE kind = 'domain' AND key = ?", parts.slice(i).join('.'));
        if (row) return 'domain';
      }
      return null;
    },
    addByHash(hash, reason, { label = '', note = '' } = {}) {
      db.tx(() => {
        insert('address', hash, label, reason, note);
        const text = { unsubscribed: 'Unsubscribed.', bounced: 'The address does not exist.', request: 'The person asked for deletion.', manual: 'The address is on the do-not-contact list.' }[reason];
        stopAll(hash, reason === 'unsubscribed' ? 'unsubscribed' : reason === 'bounced' ? 'bounced' : 'stopped', text);
        const words = { unsubscribed: 'has unsubscribed', bounced: 'cannot be reached under this address' }[reason];
        if (words) for (const c of db.all('SELECT id, company_id, first_name, last_name, email, kind FROM contacts WHERE email_hash = ?', hash)) companies.systemNote(c.company_id, `${displayName(c)} ${words}.`, { contactId: c.id });
      });
    },
    addAddress: (address, reason, note = '') => api.addByHash(identity.hashEmail(address), reason, { label: mask(address), note }),
    add(user, input) {
      const { value, note } = check({ value: str(254, { required: true }), note: str(300) }, input);
      const address = normaliseEmail(value);
      const domain = readableDomain(value.toLowerCase().replace(/^@/, ''));
      if (!address && !DOMAIN.test(domain)) throw invalid('Enter an e-mail address or a domain such as firm.example.', { value: 'is neither an address nor a domain' });
      db.tx(() => {
        if (address) api.addAddress(address, 'manual', note);
        else {
          insert('domain', domain, domain, 'manual', note);
          for (const c of db.all("SELECT DISTINCT k.email, k.email_hash FROM contacts k JOIN enrollments e ON e.contact_id = k.id WHERE e.status IN ('active', 'selected') AND k.email IS NOT NULL")) {
            if (api.find(c.email)) stopAll(c.email_hash, 'stopped', 'The domain is on the do-not-contact list.');
          }
        }
        audit.record(user, 'do-not-contact entry added', { type: 'suppression', detail: { kind: address ? 'address' : 'domain' } });
      });
    },
    list(query) {
      const page = pageOf(query);
      const address = query.check ? normaliseEmail(query.check) : null;
      return {
        items: db.all('SELECT id, kind, label, reason, note, created_at FROM suppressions ORDER BY id DESC LIMIT ? OFFSET ?', page.pageSize, page.offset).map((s) => ({ ...s, removable: !LOCKED.includes(s.reason) })),
        total: db.get('SELECT count(*) AS n FROM suppressions').n, page: page.page, pageSize: page.pageSize,
        ...(query.check ? { checked: address ? { valid: true, reason: api.find(address) } : { valid: false } } : {}),
      };
    },
    remove(user, id, input) {
      const { reason } = check({ reason: str(300, { required: true }) }, input);
      const row = db.get('SELECT * FROM suppressions WHERE id = ?', id);
      if (!row) throw notFound('This entry');
      if (LOCKED.includes(row.reason)) throw forbidden('This entry comes from the person concerned and cannot be removed.');
      db.tx(() => {
        db.run('DELETE FROM suppressions WHERE id = ?', id);
        audit.record(user, 'do-not-contact entry removed', { type: 'suppression', id, detail: { was: row.reason, reason } });
      });
    },
  };
  return api;
}
