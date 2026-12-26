import { Readable } from 'node:stream';
import { domainToASCII } from 'node:url';
import MailComposer from 'nodemailer/lib/mail-composer';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import { AppError } from '../../core/errors.js';
import { emailDomain, shorten } from '../../core/text.js';

/** Addresses of well-known services. Every other SMTP server works as well. */
export const PRESETS = [
  { id: 'mailgun-us', name: 'Mailgun (USA)', host: 'smtp.mailgun.org', port: 587, security: 'starttls', hint: 'User name and password of the sending domain, from "Domain settings, SMTP credentials".' },
  { id: 'mailgun-eu', name: 'Mailgun (EU)', host: 'smtp.eu.mailgun.org', port: 587, security: 'starttls', hint: 'For domains that were created in the EU region.' },
  { id: 'brevo', name: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, security: 'starttls', hint: 'Use the SMTP key as password, not the password of your account.' },
  { id: 'sendgrid', name: 'SendGrid', host: 'smtp.sendgrid.net', port: 587, security: 'starttls', username: 'apikey', hint: 'The user name is always "apikey", the password is the API key.' },
  { id: 'ses', name: 'Amazon SES', host: 'email-smtp.eu-central-1.amazonaws.com', port: 587, security: 'starttls', hint: 'Change the region in the server name to yours. SES has its own SMTP user names.' },
  { id: 'postmark', name: 'Postmark', host: 'smtp-broadcasts.postmarkapp.com', port: 587, security: 'starttls', hint: 'Token of a broadcast stream as user name and password. Postmark allows only recipients who have agreed.' },
  { id: 'microsoft365', name: 'Microsoft 365', host: 'smtp.office365.com', port: 587, security: 'starttls', hint: 'Sign-in by SMTP must be permitted for the mailbox by your administrator.' },
  { id: 'gmail', name: 'Gmail and Google Workspace', host: 'smtp.gmail.com', port: 465, security: 'tls', hint: 'Needs an app password, which requires two-step verification.' },
];

const ascii = (address) => `${address.slice(0, address.lastIndexOf('@'))}@${domainToASCII(emailDomain(address)) || emailDomain(address)}`;
const answer = (error) => shorten(String(error.response || error.message || '').replace(/\s+/g, ' '), 200);

/**
 * Says what a failed transfer means. `started` is true as soon as the server has asked for the
 * content; from then on a lost connection leaves open whether the message was accepted.
 */
export function classify(error, started) {
  const code = Number(error.responseCode) || 0;
  const detail = answer(error);
  if (started && !code) return { kind: 'unclear', detail: 'The connection ended before the server confirmed the message.' };
  if (code === 421) return { kind: 'server', detail: `The mail server is not available at the moment: ${detail}` };
  if (error.command === 'RCPT TO') {
    if (code >= 400 && code < 500) return { kind: 'temporary', detail };
    const status = /\b5\.(\d{1,3})\.\d{1,3}\b/.exec(detail)?.[1];
    return { kind: 'permanent', detail, unknownAddress: status ? status === '1' : [550, 551, 553].includes(code) };
  }
  if (error.command === 'DATA' && code) return code < 500 ? { kind: 'temporary', detail } : { kind: 'refused', detail };
  if (error.code === 'EENVELOPE' && /recipient/i.test(error.message)) return { kind: 'permanent', detail, unknownAddress: true };
  return { kind: 'server', detail: explain(error), signIn: error.code === 'EAUTH' };
}

function explain(error) {
  const text = {
    EAUTH: 'The mail server does not accept user name and password.', EDNS: 'The mail server was not found. Check its name.', ETLS: 'The encrypted connection to the mail server failed.',
    ETIMEDOUT: 'The mail server does not answer. Check server name, port and encryption.', ECONNECTION: 'The connection to the mail server failed. Check server name, port and encryption.', ESOCKET: 'The connection to the mail server failed. Check server name, port and encryption.',
  }[error.code] ?? 'The mail server refuses the message.';
  return `${text}${error.response ? ` Answer: ${answer(error)}` : ''}`;
}

/** Opens signed-in connections to the configured SMTP server. */
export function createSmtp({ settings, secrets }) {
  return {
    async open() {
      const mail = settings.get('mail');
      const { sender_email: from } = settings.get('profile');
      const connection = new SMTPConnection({
        host: mail.host, port: mail.port, secure: mail.security === 'tls', requireTLS: mail.security === 'starttls', ignoreTLS: mail.security === 'none',
        // The name of this PC stays private.
        name: from ? domainToASCII(emailDomain(from)) : 'localhost',
        connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000, dnsTimeout: 15_000, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      });
      let fail;
      const broken = new Promise((resolve, reject) => { fail = reject; });
      broken.catch(() => {});
      connection.on('error', (error) => fail(error));
      connection.on('end', () => fail(Object.assign(new Error('Connection closed'), { code: 'ECONNECTION' })));
      const step = (action) => Promise.race([broken, new Promise((resolve, reject) => action((error, info) => (error ? reject(error) : resolve(info))))]);
      try {
        await step((done) => connection.connect(done));
        const pass = secrets.get('smtp_password');
        if (mail.username) await step((done) => connection.login({ user: mail.username, pass: pass ?? '' }, done));
      } catch (error) {
        connection.close();
        throw error;
      }
      return {
        /** Returns {ok: true} or the classified failure; never throws. */
        async send({ from: sender, to, raw }) {
          let started = false;
          const stream = Readable.from([raw], { objectMode: false });
          const pipe = stream.pipe.bind(stream);
          stream.pipe = (target, options) => { started = true; return pipe(target, options); };
          try {
            const info = await step((done) => connection.send({ from: ascii(sender), to: [ascii(to)], size: raw.length }, stream, done));
            return { ok: true, detail: shorten(String(info?.response ?? ''), 200) };
          } catch (error) {
            return { ok: false, ...classify(error, started) };
          }
        },
        close() { connection.quit(); setTimeout(() => connection.close(), 500).unref(); },
        destroy() { connection.close(); },
      };
    },
    failure: (error) => ({ ok: false, ...classify(error, false) }),
    /** Signs in and leaves again. */
    async test() {
      if (!settings.get('mail').host) throw new AppError(422, 'not_ready', 'Enter the mail server first.');
      try {
        (await this.open()).close();
      } catch (error) {
        throw new AppError(502, 'service', explain(error));
      }
    },
  };
}

/** Builds the bytes of a message. Header fields go only through the library. */
export function buildRaw({ from, fromName, to, replyTo, subject, text, html, messageId, inReplyTo, unsubscribe, date }) {
  const mail = new MailComposer({
    from: { name: fromName ?? '', address: from }, to: { name: '', address: to }, ...(replyTo && { replyTo: { name: '', address: replyTo } }), subject, text, html, messageId, date,
    ...(inReplyTo && { inReplyTo, references: inReplyTo }), disableFileAccess: true, disableUrlAccess: true, newline: 'windows',
    ...(unsubscribe && { headers: { 'List-Unsubscribe': { prepared: true, value: unsubscribe.map((u) => `<${u}>`).join(', ') }, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }),
  }).compile();
  return mail.build();
}
