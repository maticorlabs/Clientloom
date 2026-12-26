import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { DAY } from '../../core/clock.js';
import { AppError } from '../../core/errors.js';
import { normaliseEmail, sha256 } from '../../core/text.js';
import { classifyMail, readReport } from './classify.js';

const HEADERS = ['message-id', 'from', 'subject', 'date', 'in-reply-to', 'references', 'content-type', 'auto-submitted', 'x-autoreply', 'x-autorespond', 'x-auto-response-suppress', 'precedence', 'x-failed-recipients', 'return-path'];
const MAX_SOURCE = 1024 * 1024;
const MAX_PER_RUN = 300;

const idsIn = (text) => [...String(text ?? '').matchAll(/<[^<>\s]{3,300}>/g)].map((m) => m[0]);

/**
 * Reads the normal mailbox of the owner. The folder is opened read-only, so nothing changes there.
 * First only header fields are looked at; content is fetched only from mail that belongs to a campaign.
 */
export function createInbox({ db, clock, settings, secrets, replies, log, version }) {
  let active = null;

  function connect() {
    const box = settings.get('mailbox');
    if (!box.host || !box.username) throw new AppError(422, 'not_ready', 'Enter server and user name of the mailbox first.');
    const client = new ImapFlow({
      host: box.host, port: box.port, secure: box.security === 'tls', doSTARTTLS: box.security === 'starttls', auth: { user: box.username, pass: secrets.get('imap_password') ?? '' }, logger: false, disableAutoIdle: true,
      clientInfo: { name: 'Clientloom', version, vendor: '', 'support-url': '', os: '' }, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true }, maxLiteralSize: 4 * 1024 * 1024,
    });
    client.on('error', () => {});
    return { client, folder: box.folder, key: sha256(`${box.host}|${box.username}|${box.folder}`) };
  }
  const explain = (error) => {
    if (error instanceof AppError) return error;
    const text = error.authenticationFailed ? 'The mailbox does not accept user name and password.'
      : error.mailboxMissing || /NONEXISTENT|doesn't exist|not exist|unknown mailbox/i.test(error.responseText ?? '') ? 'The folder of the mailbox was not found.'
        : 'The mailbox cannot be reached. Check server name, port and encryption.';
    return new AppError(502, 'service', text);
  };

  async function handle(client, header, uid, size) {
    const mail = await simpleParser(header, { skipHtmlToText: true, skipTextToHtml: true });
    const from = normaliseEmail(mail.from?.value?.[0]?.address ?? '');
    const type = String(mail.headers.get('content-type')?.value ?? '');
    const isReport = type === 'multipart/report' || /^(mailer-daemon|postmaster)@/i.test(from ?? '') || mail.headers.has('x-failed-recipients');
    const ids = [...idsIn(mail.inReplyTo), ...[].concat(mail.references ?? []).flatMap((r) => idsIn(r.startsWith('<') ? r : `<${r}>`)).reverse()];
    const found = replies.match({ ids, from: isReport ? null : from });
    if (!found && !isReport) return null;
    if (size > 25 * 1024 * 1024) return null;
    const { source } = await client.fetchOne(String(uid), { uid: true, source: { maxLength: MAX_SOURCE } }, { uid: true });
    const date = mail.date?.getTime() ?? NaN;
    const receivedAt = replies.received(date, found?.messageRef);
    // The number within the mailbox protects against a message without or with a repeated Message-ID.
    const externalId = sha256(`${mail.messageId ?? `${uid}|${from}|${receivedAt}`}|${mail.subject ?? ''}`);
    if (isReport) {
      const report = readReport(source.toString('latin1'));
      const target = replies.match({ ids: [...ids, ...report.ids], from: null });
      if (!target?.contact) return null;
      if (report.permanent) return { ...target, kind: 'bounce', gone: report.gone, subject: mail.subject ?? '', text: report.detail, externalId, receivedAt: replies.received(date, target.messageRef) };
      if (type === 'multipart/report') return null;
    }
    if (!found?.contact) return null;
    const full = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true });
    const result = classifyMail({ headers: full.headers, subject: full.subject ?? '', text: full.text ?? '' });
    return { ...found, ...result, subject: full.subject ?? '', externalId, receivedAt };
  }

  async function run(isPaused) {
    const box = settings.get('mailbox');
    if (!box.enabled) return null;
    const { client, folder, key } = connect();
    active = client;
    const counts = { read: 0, reply: 0, absence: 0, bounce: 0, unsubscribe: 0, failed: 0 };
    try {
      await client.connect();
      const opened = await client.mailboxOpen(folder, { readOnly: true });
      const validity = String(opened.uidValidity);
      let state = db.get('SELECT uid_validity, last_uid FROM inbox_state WHERE mailbox = ?', key);
      const save = (uid) => db.run('INSERT INTO inbox_state (mailbox, uid_validity, last_uid) VALUES (?, ?, ?) ON CONFLICT (mailbox) DO UPDATE SET uid_validity = excluded.uid_validity, last_uid = excluded.last_uid', key, validity, uid);
      let uids;
      if (!state || state.uid_validity !== validity) {
        // First visit, or the server has renumbered: look back to the first message of the last weeks.
        const first = db.get("SELECT min(handed_over_at) AS at FROM messages WHERE status = 'sent' AND handed_over_at > ?", new Date(clock.now() - 60 * DAY).toISOString()).at;
        uids = first ? await client.search({ since: new Date(Date.parse(first) - DAY) }, { uid: true }) || [] : [];
        if (!uids.length) { save(Math.max(0, Number(opened.uidNext ?? 1) - 1)); return { ...counts }; }
      } else {
        uids = Number(opened.uidNext) - 1 > state.last_uid || !opened.uidNext ? (await client.search({ uid: `${state.last_uid + 1}:*` }, { uid: true }) || []).filter((u) => u > state.last_uid) : [];
      }
      uids = uids.map(Number).sort((a, b) => a - b).slice(0, MAX_PER_RUN);
      for (const uid of uids) {
        if (isPaused()) break;
        counts.read += 1;
        const message = await client.fetchOne(String(uid), { uid: true, size: true, headers: HEADERS }, { uid: true });
        let item = null;
        if (message) {
          try {
            item = await handle(client, message.headers, uid, message.size ?? 0);
          } catch (error) {
            if (!client.usable) throw error;
            counts.failed += 1;
            log.warn('A message in the mailbox could not be read', { uid, error: error.code ?? error.name });
          }
        }
        // Effects and position are stored together, so nothing is lost or counted twice.
        db.tx(() => {
          if (item && replies.receive(item)) counts[item.kind] += 1;
          save(uid);
        });
      }
      return counts;
    } catch (error) {
      throw explain(error);
    } finally {
      active = null;
      if (client.usable) await Promise.race([client.logout().catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 2000).unref(); })]);
      client.close();
    }
  }

  return {
    run,
    async test() {
      const { client, folder } = connect();
      try {
        await client.connect();
        const opened = await client.mailboxOpen(folder, { readOnly: true });
        return { folder, messages: opened.exists };
      } catch (error) {
        throw explain(error);
      } finally {
        client.close();
      }
    },
    stop() { active?.close(); },
  };
}
