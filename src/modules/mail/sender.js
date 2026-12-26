import { DAY, HOUR, MINUTE, iso, nowIso } from '../../core/clock.js';
import { emailDomain, randomToken, sha256 } from '../../core/text.js';
import { startOfLocalDay } from '../../core/timezone.js';
import { settleCampaigns } from '../campaigns.js';
import { buildRaw, classify } from './smtp.js';

const RETRY_AFTER = [15 * MINUTE, 2 * HOUR, 8 * HOUR];
const PROBLEM_PAUSE = [5 * MINUTE, 15 * MINUTE, HOUR];

/**
 * Hands over one campaign message at a time. The intention is stored before the transfer and the
 * result after it. If the program ends in between, the message is "unclear" and a person decides.
 */
export function createSender({ db, clock, settings, schedule, campaigns, companies, suppression, smtp, log, random = Math.random }) {
  let current = null;
  let connection = null;
  let stopped = false;

  db.tx(() => {
    db.run("UPDATE enrollments SET due_at = NULL WHERE id IN (SELECT enrollment_id FROM messages WHERE status = 'sending')");
    db.run("UPDATE messages SET status = 'unclear', detail = 'The program ended during the transfer. It is not known whether the message was sent.' WHERE status = 'sending'");
  });

  const read = (name) => { const r = db.get('SELECT value FROM internal WHERE name = ?', name); return r ? JSON.parse(r.value) : null; };
  const write = (name, value) => (value === null ? db.run('DELETE FROM internal WHERE name = ?', name) : db.run('INSERT INTO internal (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value', name, JSON.stringify(value)));
  settings.onChange((area) => { if (area === 'mail' || area === 'profile') write('mail problem', null); });

  function noteProblem(result) {
    const count = Math.min((read('mail problem')?.count ?? 0) + 1, PROBLEM_PAUSE.length);
    // After a refused sign-in every further attempt could lock the account.
    write('mail problem', { detail: result.detail, at: nowIso(clock), count, until: result.signIn ? null : iso(clock.now() + PROBLEM_PAUSE[count - 1]) });
    log.warn('Sending is interrupted', { detail: result.detail });
  }

  /** Why nothing may be sent at this moment: {reason, until} or null. */
  function hindrance() {
    const now = clock.now();
    if (stopped) return { reason: 'stopped' };
    if (schedule.paused()) return { reason: 'paused' };
    const job = schedule.get('sending');
    if (!job.enabled) return { reason: 'switched_off' };
    if (campaigns.missingSettings().length) return { reason: 'settings' };
    const problem = read('mail problem');
    if (problem && (!problem.until || Date.parse(problem.until) > now)) return { reason: 'problem', detail: problem.detail, until: problem.until };
    if (!schedule.isOpen('sending')) { const next = schedule.nextOpen('sending'); return { reason: 'window', until: next && iso(next) }; }
    const mail = settings.get('mail');
    const dayStart = startOfLocalDay(now, schedule.zone());
    if (db.get('SELECT count(*) AS n FROM send_log WHERE at >= ?', iso(dayStart)).n >= mail.per_day) return { reason: 'day_limit', until: iso(schedule.nextOpen('sending', startOfLocalDay(dayStart + 36 * HOUR, schedule.zone())) ?? now + DAY) };
    const hour = db.all('SELECT at FROM send_log WHERE at > ? ORDER BY at', iso(now - HOUR));
    if (hour.length >= mail.per_hour) return { reason: 'hour_limit', until: iso(Date.parse(hour[hour.length - mail.per_hour].at) + HOUR) };
    const gap = read('next message at');
    // A gap longer than the settings allow comes from a clock that was set back.
    if (gap && Date.parse(gap) > now && Date.parse(gap) <= now + mail.gap_max * MINUTE) return { reason: 'gap', until: gap };
    return null;
  }

  const NEXT = "SELECT e.*, c.content_hash FROM enrollments e JOIN campaigns c ON c.id = e.campaign_id WHERE e.status = 'active' AND c.status = 'running' AND e.due_at <= ? ORDER BY e.due_at, e.id LIMIT 1";

  /** Chooses the next message, checks everything again and stores it as "sending", in one step. */
  function claim() {
    return db.tx(() => {
      for (;;) {
        if (hindrance()) return null;
        const e = db.get(NEXT, nowIso(clock));
        if (!e) return null;
        const now = nowIso(clock);
        if (!e.content_hash || e.content_hash !== campaigns.hashOf(e.campaign_id)) {
          db.run("UPDATE campaigns SET status = 'paused', updated_at = ? WHERE id = ?", now, e.campaign_id);
          continue;
        }
        const steps = campaigns.stepsOf(e.campaign_id);
        const step = steps.find((s) => s.position === e.next_step);
        const contact = campaigns.contactRow(e.contact_id);
        const obstacle = step ? campaigns.obstacle(contact, e.campaign_id, [step]) : 'The campaign has no further message.';
        const old = db.get('SELECT * FROM messages WHERE enrollment_id = ? AND position = ?', e.id, e.next_step);
        if (obstacle || (old && old.status !== 'retry')) {
          db.run("UPDATE enrollments SET status = ?, detail = ?, due_at = NULL, updated_at = ? WHERE id = ?", step ? 'stopped' : 'finished', obstacle ?? 'This message was already handled.', now, e.id);
          if (old?.status === 'retry') db.run("UPDATE messages SET status = 'skipped', detail = ? WHERE id = ?", obstacle, old.id);
          campaigns.settle(e.campaign_id);
          continue;
        }
        const token = randomToken(32);
        const composed = campaigns.compose(contact, step, campaigns.unsubscribeUrl(token));
        db.run('INSERT INTO unsubscribe_tokens (token_hash, email_hash, enrollment_id, created_at) VALUES (?, ?, ?, ?)', sha256(token), contact.email_hash, e.id, now);
        let id = old?.id;
        let messageId = old?.message_id;
        if (old) db.run("UPDATE messages SET status = 'sending', attempts = attempts + 1, subject = ?, body = ?, detail = '' WHERE id = ?", composed.subject, composed.body, id);
        else {
          messageId = `<${randomToken(18)}@${emailDomain(settings.get('profile').sender_email)}>`;
          ({ id } = db.run("INSERT INTO messages (enrollment_id, campaign_id, position, message_id, subject, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'sending', ?)", e.id, e.campaign_id, e.next_step, messageId, composed.subject, composed.body, now));
        }
        db.run('INSERT INTO send_log (at) VALUES (?)', now);
        const { gap_min: min, gap_max: max } = settings.get('mail');
        write('next message at', iso(clock.now() + Math.round((min + random() * (max - min)) * MINUTE)));
        const previous = db.get("SELECT message_id FROM messages WHERE enrollment_id = ? AND position < ? AND status = 'sent' ORDER BY position DESC LIMIT 1", e.id, e.next_step)?.message_id;
        return { id, enrollment: e, attempts: (old?.attempts ?? 0) + 1, contact, composed, messageId, previous, token };
      }
    });
  }

  function finish(job, result) {
    const now = nowIso(clock);
    const { enrollment: e } = job;
    db.tx(() => {
      const set = (status, detail) => db.run('UPDATE messages SET status = ?, detail = ?, handed_over_at = ? WHERE id = ?', status, detail, status === 'sent' ? now : null, job.id);
      const stop = (status, detail) => db.run("UPDATE enrollments SET status = ?, detail = ?, due_at = NULL, updated_at = ? WHERE id = ? AND status = 'active'", status, detail, now, e.id);
      if (!db.get('SELECT 1 AS x FROM messages WHERE id = ?', job.id)) return;
      if (result.ok) {
        set('sent', result.detail);
        write('mail problem', null);
        companies.advance(job.contact.company_id, 'contacted');
        campaigns.advance(e.id, e.next_step, clock.now());
      } else if (result.kind === 'unclear') {
        set('unclear', result.detail);
        db.run('UPDATE enrollments SET due_at = NULL WHERE id = ?', e.id);
      } else if (result.kind === 'temporary' && job.attempts <= RETRY_AFTER.length) {
        set('retry', result.detail);
        db.run("UPDATE enrollments SET due_at = ?, updated_at = ? WHERE id = ? AND status = 'active'", iso(clock.now() + RETRY_AFTER[job.attempts - 1]), now, e.id);
      } else if (result.kind === 'server') {
        // The recipient is not to blame; the message waits until the server works again.
        if (job.attempts === 1) db.run('DELETE FROM messages WHERE id = ?', job.id);
        else db.run("UPDATE messages SET status = 'retry', attempts = attempts - 1, detail = ? WHERE id = ?", result.detail, job.id);
        noteProblem(result);
      } else {
        set('failed', result.detail);
        if (result.kind === 'permanent' && result.unknownAddress) suppression.addAddress(job.contact.email, 'bounced', 'Refused by the mail server.');
        stop('stopped', `Not delivered: ${result.detail}`);
        if (result.kind === 'refused') {
          // The content was refused; the next recipients would fail in the same way.
          db.run("UPDATE campaigns SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'running'", now, e.campaign_id);
          log.warn('A campaign was paused, because the server refused a message', { campaign: e.campaign_id });
        }
        campaigns.settle(e.campaign_id);
      }
    });
  }

  async function sendOne() {
    settleCampaigns(db, clock);
    const waiting = hindrance();
    if (waiting) return { sent: false, ...waiting };
    if (!db.get(NEXT, nowIso(clock))) return { sent: false, reason: 'nothing' };
    try {
      connection = await smtp.open();
    } catch (error) {
      if (!stopped) noteProblem(classify(error, false));
      return { sent: false, reason: 'problem' };
    }
    try {
      const job = claim();
      if (!job) return { sent: false, ...(hindrance() ?? { reason: 'nothing' }) };
      const profile = settings.get('profile');
      const mailbox = settings.get('mailbox');
      const reply = profile.reply_to ?? profile.sender_email;
      let result;
      try {
        const raw = await buildRaw({
          from: profile.sender_email, fromName: profile.sender_name, to: job.contact.email, replyTo: profile.reply_to, subject: job.composed.subject, text: job.composed.text, html: job.composed.html,
          messageId: job.messageId, inReplyTo: job.previous, date: new Date(clock.now()),
          // The way by mail is only offered if the program really reads the mailbox.
          unsubscribe: [campaigns.unsubscribeUrl(job.token), ...(mailbox.enabled ? [`mailto:${encodeURIComponent(reply).replace('%40', '@')}?subject=unsubscribe`] : [])],
        });
        result = await connection.send({ from: profile.sender_email, to: job.contact.email, raw });
      } catch (error) {
        log.error('A message could not be built', { error });
        result = { ok: false, kind: 'refused', detail: 'The message could not be built.' };
      }
      finish(job, result);
      return { sent: result.ok, reason: result.ok ? undefined : result.kind, message_id: job.id };
    } finally {
      connection.close();
      connection = null;
    }
  }

  return {
    /** Sends at most one message; a second call waits for the first one. */
    sendNext() {
      current ??= sendOne().finally(() => { current = null; });
      return current;
    },
    status() {
      const now = clock.now();
      const mail = settings.get('mail');
      return {
        ...(hindrance() ?? { reason: null }), problem: read('mail problem'), missing: campaigns.missingSettings(),
        due: db.get("SELECT count(*) AS n FROM enrollments e JOIN campaigns c ON c.id = e.campaign_id WHERE e.status = 'active' AND c.status = 'running' AND e.due_at <= ?", iso(now)).n,
        unclear: db.get("SELECT count(*) AS n FROM messages WHERE status = 'unclear'").n,
        today: db.get('SELECT count(*) AS n FROM send_log WHERE at >= ?', iso(startOfLocalDay(now, schedule.zone()))).n, per_day: mail.per_day,
        last_hour: db.get('SELECT count(*) AS n FROM send_log WHERE at > ?', iso(now - HOUR)).n, per_hour: mail.per_hour,
      };
    },
    /** After a problem a person can try again at once. */
    clearProblem() { write('mail problem', null); },
    async stop() {
      stopped = true;
      const timer = setTimeout(() => connection?.destroy(), 8000);
      await current?.catch(() => {});
      clearTimeout(timer);
    },
  };
}
