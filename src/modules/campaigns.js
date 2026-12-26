import { DAY, iso, nowIso } from '../core/clock.js';
import { conflict, invalid, notFound, notReady } from '../core/errors.js';
import { emailDomain, isReservedDomain, randomToken, sha256 } from '../core/text.js';
import { countryName } from '../core/countries.js';
import { bool, check, id as idRule, int, list, object, oneOf, optional, pageOf, str } from '../core/validate.js';
import { displayName } from './contacts.js';
import { composeMessage, verifyTemplate } from './mail/compose.js';
import { buildRaw } from './mail/smtp.js';

const MAX_RECIPIENTS = 5000;

/** Running campaigns without an active recipient are finished. Without a number all are checked. */
export function settleCampaigns(db, clock, id = null) {
  // A message that waits for another attempt ends together with its sequence.
  db.run("UPDATE messages SET status = 'skipped', detail = 'The sequence ended before the message was sent.' WHERE status = 'retry' AND (? IS NULL OR campaign_id = ?) AND enrollment_id IN (SELECT id FROM enrollments WHERE status NOT IN ('active', 'selected'))", id, id);
  db.run("UPDATE campaigns SET status = 'finished', updated_at = ? WHERE status = 'running' AND (? IS NULL OR id = ?) AND NOT EXISTS (SELECT 1 FROM enrollments WHERE campaign_id = campaigns.id AND status = 'active')", nowIso(clock), id, id);
}

/** Sequences of up to six messages, their recipients, review and approval. */
export function createCampaigns({ db, clock, settings, contacts, suppression, audit, smtp, allowReservedAddresses, publicPage }) {
  const row = (id) => db.get('SELECT * FROM campaigns WHERE id = ?', id) ?? (() => { throw notFound('This campaign'); })();
  const stepsOf = (id) => db.all('SELECT position, wait_days, subject, body FROM campaign_steps WHERE campaign_id = ? ORDER BY position', id);
  const contactRow = (id) => db.get('SELECT k.*, c.name AS company_name, c.city, c.country, c.industry, c.stage AS company_stage, c.is_sample AS company_sample FROM contacts k JOIN companies c ON c.id = k.company_id WHERE k.id = ?', id);
  const companyOf = (k) => ({ name: k.company_name, city: k.city, country: k.country, industry: k.industry });

  /** Everything the approving person has seen and that is the same for all recipients. */
  function hashOf(id) {
    const { company_name, postal_address, website, offer, value_proposition, sender_name, sender_email, reply_to } = settings.get('profile');
    const { public_url, footer_language } = settings.get('mail');
    return sha256(JSON.stringify([stepsOf(id), row(id).stop_company_on_reply, company_name, postal_address, website, offer, value_proposition, sender_name, sender_email, reply_to, public_url, footer_language]));
  }
  function endApproval(id) {
    db.run("UPDATE campaigns SET content_hash = '', approved_by = NULL, approved_at = NULL, status = CASE WHEN status IN ('running', 'finished') THEN 'paused' ELSE status END, updated_at = ? WHERE id = ?", nowIso(clock), id);
  }
  /** What must be entered under Settings before anything can be sent. */
  function missingSettings() {
    const mail = settings.get('mail');
    const profile = settings.get('profile');
    return [
      !mail.host && { area: 'mail', text: 'the mail server' }, !profile.sender_email && { area: 'profile', text: 'the sender address' }, !profile.sender_name && { area: 'profile', text: 'the name of the sender' },
      !profile.company_name && { area: 'profile', text: 'the name of your company' }, !profile.postal_address && { area: 'profile', text: 'your postal address' }, !mail.public_url && { area: 'mail', text: 'the public https address for unsubscribing' },
      publicPage.error && { area: 'system', text: `a free port for the unsubscribe page (${publicPage.error})` },
    ].filter(Boolean);
  }

  /** The reason why this contact must not receive this campaign, or null. */
  function obstacle(k, campaignId, steps) {
    if (!k.email) return 'No e-mail address is known.';
    if (k.is_sample || k.company_sample) return 'This is sample data.';
    if (!allowReservedAddresses && isReservedDomain(emailDomain(k.email))) return 'The address is an example and does not exist.';
    if (k.legal_basis === 'undecided') return 'No legal basis has been chosen for this contact.';
    if (k.legal_basis === 'none') return 'This contact must not be written to.';
    const reason = suppression.find(k.email);
    if (reason) return { unsubscribed: 'The person has unsubscribed.', bounced: 'The address does not exist.', request: 'The person asked for deletion.', manual: 'The address is on the do-not-contact list.', domain: 'The domain is on the do-not-contact list.' }[reason];
    if (k.company_stage === 'not_interested') return 'The company is not interested.';
    if (!['consent', 'existing_customer'].includes(k.legal_basis)) {
      const countries = settings.get('general').consent_countries;
      if (countries.length && !k.country) return 'The country of the company is not known. Some countries require consent.';
      if (countries.includes(k.country)) return `In ${countryName(k.country)} advertising by e-mail needs consent.`;
    }
    const other = db.get("SELECT c.name FROM enrollments e JOIN campaigns c ON c.id = e.campaign_id JOIN contacts k ON k.id = e.contact_id WHERE k.email_hash = ? AND e.status = 'active' AND c.status IN ('running', 'paused') AND c.content_hash <> '' AND c.id <> ?", k.email_hash, campaignId);
    if (other) return `The person is already in the campaign "${other.name}".`;
    const missing = new Set(steps.flatMap((step) => compose(k, step, 'x').missing));
    if (missing.size) return `Nothing is known for ${[...missing].map((m) => m.replace(/_/g, ' ')).join(', ')}.`;
    return null;
  }

  function compose(k, step, unsubscribeUrl) {
    return composeMessage({ step, contact: k, company: companyOf(k), profile: settings.get('profile'), language: settings.get('mail').footer_language, unsubscribeUrl });
  }
  const unsubscribeUrl = (token) => `${settings.get('mail').public_url.replace(/\/+$/, '')}/u/${token}`;

  const settle = (id) => settleCampaigns(db, clock, id);
  const counts = (id) => Object.fromEntries(db.all('SELECT status, count(*) AS n FROM enrollments WHERE campaign_id = ? GROUP BY status', id).map((r) => [r.status, r.n]));
  const messageCounts = (id) => Object.fromEntries(db.all('SELECT status, count(*) AS n FROM messages WHERE campaign_id = ? GROUP BY status', id).map((r) => [r.status, r.n]));
  const shape = (c) => {
    const { content_hash: hash, is_sample, stop_company_on_reply, approved_by, created_by, ...rest } = c;
    return { ...rest, is_sample: Boolean(is_sample), stop_company_on_reply: Boolean(stop_company_on_reply), approved: Boolean(hash) && hash === hashOf(c.id), recipients: counts(c.id), messages: messageCounts(c.id) };
  };

  const rules = { name: str(150, { required: true }), stop_company_on_reply: bool() };
  const stepRule = object({ wait_days: int(0, 60), subject: str(200, { required: true }), body: str(10_000, { required: true, lines: true }) });

  const api = {
    row, stepsOf, hashOf, obstacle, compose, contactRow, unsubscribeUrl, settle, missingSettings,
    create(user, input, { sample = false } = {}) {
      const data = check({ name: rules.name, stop_company_on_reply: optional(rules.stop_company_on_reply, true) }, input);
      const now = nowIso(clock);
      const { id } = db.run('INSERT INTO campaigns (name, stop_company_on_reply, is_sample, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', data.name, Number(data.stop_company_on_reply), Number(sample), user?.id ?? null, now, now);
      return api.get(id);
    },
    update(id, input) {
      const old = row(id);
      const data = check(rules, input, { partial: true });
      const next = { ...old, ...data };
      db.tx(() => {
        db.run('UPDATE campaigns SET name = ?, stop_company_on_reply = ?, updated_at = ? WHERE id = ?', next.name, Number(next.stop_company_on_reply), nowIso(clock), id);
        if (Boolean(old.stop_company_on_reply) !== Boolean(next.stop_company_on_reply)) endApproval(id);
      });
      return api.get(id);
    },
    copy(user, id) {
      const old = row(id);
      return db.tx(() => {
        const { id: copy } = api.create(user, { name: `${old.name.slice(0, 140)} (copy)`, stop_company_on_reply: Boolean(old.stop_company_on_reply) });
        return api.setSteps(copy, { steps: stepsOf(id).map(({ wait_days, subject, body }) => ({ wait_days, subject, body })) });
      });
    },
    remove(user, id) {
      row(id);
      if (db.get('SELECT 1 AS x FROM messages WHERE campaign_id = ?', id)) throw conflict('Messages of this campaign were already sent, so it is kept as a record. You can pause it.');
      db.tx(() => {
        db.run('DELETE FROM campaigns WHERE id = ?', id);
        audit.record(user, 'campaign deleted', { type: 'campaign', id });
      });
    },
    list: () => ({ items: db.all('SELECT * FROM campaigns ORDER BY id DESC LIMIT 200').map(shape) }),
    get: (id) => ({ ...shape(row(id)), steps: stepsOf(id), approved_by_name: db.get('SELECT u.name FROM campaigns c JOIN users u ON u.id = c.approved_by WHERE c.id = ?', id)?.name ?? '' }),

    setSteps(id, input) {
      row(id);
      const { steps } = check({ steps: list(stepRule, 6, { min: 0, unique: false }) }, input);
      steps.forEach((s, i) => { verifyTemplate(s.subject, `steps.${i}.subject`); verifyTemplate(s.body, `steps.${i}.body`); });
      const same = JSON.stringify(steps.map((s, i) => ({ position: i + 1, ...s }))) === JSON.stringify(stepsOf(id).map(({ position, wait_days, subject, body }) => ({ position, wait_days, subject, body })));
      if (!same) {
        db.tx(() => {
          db.run('DELETE FROM campaign_steps WHERE campaign_id = ?', id);
          steps.forEach((s, i) => db.run('INSERT INTO campaign_steps (campaign_id, position, wait_days, subject, body) VALUES (?, ?, ?, ?, ?)', id, i + 1, s.wait_days, s.subject, s.body));
          endApproval(id);
        });
      }
      return api.get(id);
    },

    /** Adds contacts by number or all contacts of a filter of the contact list. */
    addRecipients(id, input) {
      row(id);
      const { contact_ids: ids, filter } = check({ contact_ids: optional(list(idRule({ required: true }), MAX_RECIPIENTS), []), filter: optional((v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null), null) }, input);
      const all = [...new Set([...ids, ...(filter ? contacts.idsFor(filter, MAX_RECIPIENTS) : [])])];
      return db.tx(() => {
        const before = db.get('SELECT count(*) AS n FROM enrollments WHERE campaign_id = ?', id).n;
        let added = 0;
        for (const contactId of all) {
          if (before + added >= MAX_RECIPIENTS) throw invalid(`A campaign can have at most ${MAX_RECIPIENTS} recipients.`);
          if (!db.get('SELECT 1 AS x FROM contacts WHERE id = ?', contactId)) continue;
          added += db.run('INSERT INTO enrollments (campaign_id, contact_id, updated_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', id, contactId, nowIso(clock)).changes;
        }
        if (added) endApproval(id);
        return { added, known: all.length - added };
      });
    },
    /** Recipients who already got a message stay as a record, but receive nothing more. */
    removeRecipients(id, input) {
      row(id);
      const { contact_ids: ids } = check({ contact_ids: list(idRule({ required: true }), MAX_RECIPIENTS, { min: 1 }) }, input);
      return db.tx(() => {
        let removed = 0;
        for (const contactId of ids) {
          const e = db.get('SELECT id, status FROM enrollments WHERE campaign_id = ? AND contact_id = ?', id, contactId);
          if (!e) continue;
          if (db.get('SELECT 1 AS x FROM messages WHERE enrollment_id = ?', e.id)) {
            if (e.status === 'active') db.run("UPDATE enrollments SET status = 'stopped', detail = 'Taken out by a person.', due_at = NULL, updated_at = ? WHERE id = ?", nowIso(clock), e.id);
          } else db.run('DELETE FROM enrollments WHERE id = ?', e.id);
          removed += 1;
        }
        if (removed) settle(id);
        return { removed };
      });
    },
    recipients(id, query) {
      row(id);
      const page = pageOf(query);
      const items = db.all(`SELECT e.id, e.contact_id, e.status, e.detail, e.next_step, e.due_at, k.first_name, k.last_name, k.email, k.kind, k.role, k.legal_basis, c.id AS company_id, c.name AS company_name, c.country,
        (SELECT count(*) FROM messages m WHERE m.enrollment_id = e.id AND m.status = 'sent') AS sent FROM enrollments e JOIN contacts k ON k.id = e.contact_id JOIN companies c ON c.id = k.company_id
        WHERE e.campaign_id = ? ORDER BY c.name, e.id LIMIT ? OFFSET ?`, id, page.pageSize, page.offset);
      return { items: items.map((e) => ({ ...e, display_name: displayName(e) })), total: db.get('SELECT count(*) AS n FROM enrollments WHERE campaign_id = ?', id).n, page: page.page, pageSize: page.pageSize };
    },
    messages(id, query) {
      row(id);
      const page = pageOf(query);
      const status = ['unclear', 'failed', 'sent', 'retry', 'skipped'].includes(query.status) ? query.status : null;
      const filter = status ? 'AND m.status = ?' : '';
      const params = status ? [id, status] : [id];
      const items = db.all(`SELECT m.id, m.position, m.subject, m.body, m.status, m.attempts, m.detail, m.created_at, m.handed_over_at, e.contact_id, k.first_name, k.last_name, k.email, k.kind, c.name AS company_name
        FROM messages m JOIN enrollments e ON e.id = m.enrollment_id JOIN contacts k ON k.id = e.contact_id JOIN companies c ON c.id = k.company_id WHERE m.campaign_id = ? ${filter} ORDER BY m.id DESC LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset);
      return { items: items.map((m) => ({ ...m, display_name: displayName(m) })), total: db.get(`SELECT count(*) AS n FROM messages m WHERE m.campaign_id = ? ${filter}`, ...params).n, page: page.page, pageSize: page.pageSize };
    },

    /** What will happen if an administrator approves now: who receives it, who does not and why. */
    review(id) {
      row(id);
      const steps = stepsOf(id);
      const rows = db.all("SELECT id, contact_id, status FROM enrollments WHERE campaign_id = ? AND status IN ('selected', 'excluded', 'active') ORDER BY status = 'active' DESC, id", id);
      const used = new Set();
      const items = rows.map((e) => {
        const k = contactRow(e.contact_id);
        let reason = obstacle(k, id, steps);
        if (!reason && used.has(k.email_hash)) reason = 'Another contact with the same address is already in this campaign.';
        if (!reason) used.add(k.email_hash);
        return { enrollment_id: e.id, contact_id: k.id, display_name: displayName(k), company_name: k.company_name, email: k.email, legal_basis: k.legal_basis, status: e.status, reason };
      });
      const missing = [...(steps.length ? [] : [{ area: 'steps', text: 'at least one message' }]), ...missingSettings()];
      const ready = items.filter((i) => !i.reason);
      return { missing, ready: ready.length, excluded: items.length - ready.length, items, version: sha256(JSON.stringify([hashOf(id), ready.map((i) => [i.contact_id, i.email])])) };
    },
    /** `version` comes from the review, so nobody approves something other than what was shown. */
    approve(user, id, input) {
      const { version } = check({ version: str(100, { required: true }) }, input);
      return db.tx(() => {
        const review = api.review(id);
        if (review.missing.length) throw notReady(`Before the campaign can start, ${review.missing.map((m) => m.text).join(', ')} must be entered.`);
        if (review.version !== version) throw conflict('Something has changed since you looked at the campaign. Please check it again.');
        if (!review.ready) throw notReady('Nobody can receive this campaign. The review shows the reason for each contact.');
        const steps = stepsOf(id);
        const now = clock.now();
        for (const item of review.items) {
          if (item.reason) db.run("UPDATE enrollments SET status = 'excluded', detail = ?, due_at = NULL, updated_at = ? WHERE id = ?", item.reason, iso(now), item.enrollment_id);
          else if (item.status !== 'active') db.run("UPDATE enrollments SET status = 'active', detail = '', due_at = ?, updated_at = ? WHERE id = ?", iso(now + steps[0].wait_days * DAY), iso(now), item.enrollment_id);
        }
        // Whoever has already received all messages that still exist is finished.
        db.run("UPDATE enrollments SET status = 'finished', due_at = NULL, updated_at = ? WHERE campaign_id = ? AND status = 'active' AND next_step > ?", iso(now), id, steps.length);
        db.run("UPDATE campaigns SET status = 'running', content_hash = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?", hashOf(id), user.id, iso(now), iso(now), id);
        audit.record(user, 'campaign approved', { type: 'campaign', id, detail: { recipients: review.ready, excluded: review.excluded } });
        settle(id);
        return api.get(id);
      });
    },
    pause(user, id) {
      if (row(id).status !== 'running') throw conflict('This campaign is not running.');
      db.run("UPDATE campaigns SET status = 'paused', updated_at = ? WHERE id = ?", nowIso(clock), id);
      audit.record(user, 'campaign paused', { type: 'campaign', id });
      return api.get(id);
    },
    resume(user, id) {
      const c = row(id);
      if (c.status !== 'paused') throw conflict('Only a paused campaign can continue.');
      if (!c.content_hash || c.content_hash !== hashOf(id)) throw notReady('Texts, recipients or sender have changed. Please review and approve the campaign again.');
      db.run("UPDATE campaigns SET status = 'running', updated_at = ? WHERE id = ?", nowIso(clock), id);
      settle(id);
      audit.record(user, 'campaign continued', { type: 'campaign', id });
      return api.get(id);
    },

    preview(id, input) {
      const { contact_id: contactId, position } = check({ contact_id: idRule({ required: true }), position: int(1, 6) }, input);
      const step = stepsOf(id).find((s) => s.position === position) ?? (() => { throw notFound('This message'); })();
      const k = contactRow(contactId) ?? (() => { throw notFound('This contact'); })();
      const message = compose(k, step, settings.get('mail').public_url ? unsubscribeUrl('personal-link') : 'https://…/u/personal-link');
      return { to: k.email, subject: message.subject, text: message.text, missing: message.missing };
    },
    /** Sends one message to the signed-in person, never to anybody else. */
    async test(user, id, input) {
      const { contact_id: contactId, position } = check({ contact_id: idRule({ required: true }), position: int(1, 6) }, input);
      const profile = settings.get('profile');
      if (!settings.get('mail').host || !profile.sender_email) throw notReady('Enter the mail server and the sender address under Settings first.');
      const { subject, text } = api.preview(id, { contact_id: contactId, position });
      const raw = await buildRaw({ from: profile.sender_email, fromName: profile.sender_name, to: user.email, subject: `[Test] ${subject}`, text, messageId: `<${randomToken(18)}@${emailDomain(profile.sender_email)}>`, date: new Date(clock.now()) });
      let result;
      try {
        const connection = await smtp.open();
        result = await connection.send({ from: profile.sender_email, to: user.email, raw });
        connection.close();
      } catch (error) {
        result = smtp.failure(error);
      }
      if (!result.ok) throw notReady(`The test message was not sent. ${result.detail}`);
      return { to: user.email };
    },
    /** A person decides about a message whose transfer is not certain. */
    resolve(user, messageId, input) {
      const { decision } = check({ decision: oneOf('was_sent', 'send_again', 'stop') }, input);
      return db.tx(() => {
        const m = db.get('SELECT * FROM messages WHERE id = ?', messageId) ?? (() => { throw notFound('This message'); })();
        if (m.status !== 'unclear') throw conflict('This message is not unclear.');
        const now = nowIso(clock);
        if (decision === 'was_sent') {
          db.run("UPDATE messages SET status = 'sent', handed_over_at = COALESCE(handed_over_at, created_at), detail = 'Confirmed by a person.' WHERE id = ?", messageId);
          api.advance(m.enrollment_id, m.position, clock.now());
        } else if (decision === 'send_again') {
          db.run("UPDATE messages SET status = 'retry', detail = 'A person decided to send it again.' WHERE id = ?", messageId);
          db.run("UPDATE enrollments SET due_at = ?, updated_at = ? WHERE id = ? AND status = 'active'", now, now, m.enrollment_id);
          settle(m.campaign_id);
        } else {
          db.run("UPDATE messages SET status = 'skipped', detail = 'A person decided to stop here.' WHERE id = ?", messageId);
          db.run("UPDATE enrollments SET status = 'stopped', detail = 'A person decided to stop here.', due_at = NULL, updated_at = ? WHERE id = ? AND status = 'active'", now, m.enrollment_id);
          settle(m.campaign_id);
        }
        audit.record(user, 'unclear message decided', { type: 'message', id: messageId, detail: { decision } });
        return { ok: true };
      });
    },
    /** Moves a recipient to the next message after a successful transfer. */
    advance(enrollmentId, position, at) {
      const e = db.get('SELECT campaign_id, status FROM enrollments WHERE id = ?', enrollmentId);
      if (!e) return;
      const next = stepsOf(e.campaign_id).find((s) => s.position === position + 1);
      db.run('UPDATE enrollments SET next_step = ?, updated_at = ? WHERE id = ?', position + 1, iso(at), enrollmentId);
      if (next) db.run("UPDATE enrollments SET due_at = ? WHERE id = ? AND status = 'active'", iso(at + next.wait_days * DAY), enrollmentId);
      else db.run("UPDATE enrollments SET status = 'finished', due_at = NULL WHERE id = ? AND status = 'active'", enrollmentId);
      settle(e.campaign_id);
    },
  };
  return api;
}
