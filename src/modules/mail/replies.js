import { iso, nowIso } from '../../core/clock.js';
import { invalid, notFound } from '../../core/errors.js';
import { shorten } from '../../core/text.js';
import { bool, check, id as idRule, instant, oneOf, optional, pageOf, str } from '../../core/validate.js';
import { settleCampaigns } from '../campaigns.js';
import { displayName } from '../contacts.js';

const MOODS = ['interested', 'question', 'not_interested', 'unknown'];

/** Answers of recipients and what follows from them. */
export function createReplies({ db, clock, identity, suppression, companies, tasks, audit }) {
  const row = (id) => db.get('SELECT * FROM replies WHERE id = ?', id) ?? (() => { throw notFound('This reply'); })();

  /** Ends the sequences of the person and, where chosen, of colleagues in the same campaign. */
  function endSequences(contact) {
    const now = nowIso(clock);
    for (const e of db.all("SELECT e.id, e.campaign_id, c.stop_company_on_reply AS all_stop FROM enrollments e JOIN campaigns c ON c.id = e.campaign_id JOIN contacts k ON k.id = e.contact_id WHERE (e.contact_id = ? OR (k.email_hash IS NOT NULL AND k.email_hash = ?)) AND e.status IN ('active', 'selected', 'finished')", contact.id, contact.email_hash)) {
      db.run("UPDATE enrollments SET status = 'replied', detail = '', due_at = NULL, updated_at = ? WHERE id = ?", now, e.id);
      if (e.all_stop) db.run("UPDATE enrollments SET status = 'stopped', detail = 'A colleague has replied.', due_at = NULL, updated_at = ? WHERE campaign_id = ? AND status IN ('active', 'selected') AND contact_id IN (SELECT id FROM contacts WHERE company_id = ?)", now, e.campaign_id, contact.company_id);
    }
    settleCampaigns(db, clock);
  }

  const api = {
    /** Stores one incoming message and draws the consequences, all in one step. */
    receive({ contact, kind, mood = 'unknown', subject = '', text = '', externalId = null, messageRef = null, campaignId = null, receivedAt, gone = false, sample = false }) {
      return db.tx(() => {
        const { id, changes } = db.run('INSERT INTO replies (contact_id, campaign_id, message_ref, kind, mood, subject, text, external_id, handled_at, received_at, is_sample) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (external_id) DO NOTHING',
          contact.id, campaignId, messageRef, kind, mood, shorten(subject, 500), text.slice(0, 20_000), externalId, ['absence', 'bounce', 'unsubscribe'].includes(kind) ? nowIso(clock) : null, receivedAt, Number(sample));
        if (!changes) return null;
        if (kind === 'reply') {
          endSequences(contact);
          companies.advance(contact.company_id, 'replied');
          tasks.create({ title: `Answer ${displayName(contact)}`.slice(0, 300), due_on: tasks.today(), company_id: contact.company_id, contact_id: contact.id }, { autoKey: `reply:${id}`, sample });
        } else if (kind === 'unsubscribe') {
          if (contact.email) suppression.addAddress(contact.email, 'unsubscribed', 'By message.');
          else endSequences(contact);
        } else if (kind === 'bounce') {
          if (gone && contact.email) suppression.addAddress(contact.email, 'bounced', 'Delivery report.');
          else {
            db.run("UPDATE enrollments SET status = 'stopped', detail = ?, due_at = NULL, updated_at = ? WHERE contact_id = ? AND status = 'active'", shorten(`Not delivered: ${text}`, 300), nowIso(clock), contact.id);
            settleCampaigns(db, clock);
          }
        }
        return id;
      });
    },
    /** For people without a connected mailbox: a reply is entered by hand. */
    record(user, input) {
      const data = check({ contact_id: idRule({ required: true }), kind: optional(oneOf('reply', 'absence', 'unsubscribe'), 'reply'), mood: optional(oneOf(...MOODS), 'unknown'), subject: optional(str(500), ''), text: optional(str(20_000, { lines: true }), ''), received_at: optional(instant(), null) }, input);
      const contact = db.get('SELECT * FROM contacts WHERE id = ?', data.contact_id) ?? (() => { throw notFound('This contact'); })();
      const receivedAt = data.received_at ?? nowIso(clock);
      if (Date.parse(receivedAt) > clock.now() + 60_000) throw invalid('The time of the reply is in the future.', { received_at: 'is in the future' });
      const sent = db.get("SELECT m.id, m.campaign_id FROM messages m JOIN enrollments e ON e.id = m.enrollment_id WHERE e.contact_id = ? AND m.status = 'sent' ORDER BY m.id DESC LIMIT 1", contact.id);
      const id = api.receive({ contact, kind: data.kind, mood: data.mood, subject: data.subject, text: data.text, messageRef: sent?.id ?? null, campaignId: sent?.campaign_id ?? null, receivedAt });
      audit.record(user, 'reply recorded by hand', { type: 'reply', id });
      return api.get(id);
    },
    get(id) {
      row(id);
      return api.query('r.id = ?', [id], { pageSize: 1, offset: 0 })[0];
    },
    query: (where, params, page) => db.all(`SELECT r.id, r.contact_id, r.campaign_id, r.kind, r.mood, r.subject, r.text, r.handled_at, r.received_at, r.is_sample, k.first_name, k.last_name, k.email, k.kind AS contact_kind, k.company_id, c.name AS company_name, g.name AS campaign_name,
      m.subject AS sent_subject, m.body AS sent_body FROM replies r JOIN contacts k ON k.id = r.contact_id JOIN companies c ON c.id = k.company_id LEFT JOIN campaigns g ON g.id = r.campaign_id LEFT JOIN messages m ON m.id = r.message_ref
      WHERE ${where} ORDER BY r.received_at DESC, r.id DESC LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset).map((r) => ({ ...r, is_sample: Boolean(r.is_sample), display_name: displayName({ ...r, kind: r.contact_kind }) })),
    list(query) {
      const page = pageOf(query);
      const where = ['1 = 1'];
      const params = [];
      if (query.open === '1') where.push("r.handled_at IS NULL AND r.kind = 'reply'");
      if (['reply', 'absence', 'bounce', 'unsubscribe'].includes(query.kind)) { where.push('r.kind = ?'); params.push(query.kind); }
      if (Number(query.contact_id) > 0) { where.push('r.contact_id = ?'); params.push(Number(query.contact_id)); }
      const filter = where.join(' AND ');
      return { items: api.query(filter, params, page), total: db.get(`SELECT count(*) AS n FROM replies r WHERE ${filter}`, ...params).n, open: db.get("SELECT count(*) AS n FROM replies WHERE handled_at IS NULL AND kind = 'reply'").n, page: page.page, pageSize: page.pageSize };
    },
    update(id, input) {
      const old = row(id);
      const data = check({ mood: oneOf(...MOODS), handled: bool() }, input, { partial: true });
      db.tx(() => {
        db.run('UPDATE replies SET mood = ?, handled_at = ? WHERE id = ?', data.mood ?? old.mood, data.handled === undefined ? old.handled_at : data.handled ? old.handled_at ?? nowIso(clock) : null, id);
        // The task that belongs to the reply follows it.
        if (data.handled) db.run('UPDATE tasks SET done_at = COALESCE(done_at, ?) WHERE auto_key = ?', nowIso(clock), `reply:${id}`);
      });
      return api.get(id);
    },
    /** The contact to whom a sent message or a sender address belongs, or null. */
    match({ ids, from }) {
      for (const id of ids) {
        const m = db.get('SELECT m.id, m.campaign_id, e.contact_id FROM messages m JOIN enrollments e ON e.id = m.enrollment_id WHERE m.message_id = ?', id);
        if (m) return { contact: db.get('SELECT * FROM contacts WHERE id = ?', m.contact_id), messageRef: m.id, campaignId: m.campaign_id, byReference: true };
      }
      if (!from) return null;
      const m = db.get("SELECT m.id, m.campaign_id, e.contact_id FROM messages m JOIN enrollments e ON e.id = m.enrollment_id JOIN contacts k ON k.id = e.contact_id WHERE k.email_hash = ? AND m.status IN ('sent', 'unclear') ORDER BY m.id DESC LIMIT 1", identity.hashEmail(from));
      return m ? { contact: db.get('SELECT * FROM contacts WHERE id = ?', m.contact_id), messageRef: m.id, campaignId: m.campaign_id, byReference: false } : null;
    },
    /** The time of a mail comes from the sender: never in the future, never before the message it answers. */
    received(at, messageRef = null) {
      const sent = messageRef && db.get('SELECT handed_over_at AS at FROM messages WHERE id = ?', messageRef)?.at;
      return iso(Math.max(Math.min(Number.isNaN(at) ? clock.now() : at, clock.now()), sent ? Date.parse(sent) : 0));
    },
  };
  return api;
}
