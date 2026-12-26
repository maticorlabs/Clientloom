import { SMTPServer } from 'smtp-server';
import { signedIn } from './helpers.js';

const unfold = (raw) => raw.replace(/\r\n[ \t]+/g, ' ');
export function headerOf(raw, name) {
  const head = unfold(raw.slice(0, raw.indexOf('\r\n\r\n')));
  return new RegExp(`^${name}: (.*)$`, 'im').exec(head)?.[1] ?? null;
}
const decodeQp = (text) => Buffer.from(text.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
export function textOf(raw) {
  const part = /Content-Type: text\/plain[\s\S]*?\r\n\r\n([\s\S]*?)(?:\r\n--[^ \r]|$)/.exec(raw);
  const base64 = /Content-Transfer-Encoding: base64/i.test(part?.[0].split('\r\n\r\n')[0] ?? '');
  return part ? (base64 ? Buffer.from(part[1], 'base64').toString('utf8') : decodeQp(part[1])).replace(/\r\n/g, '\n') : '';
}
export const unsubscribePath = (raw) => new URL(/<(https:[^>]+)>/.exec(headerOf(raw, 'List-Unsubscribe'))[1]).pathname;

/** Mail server on 127.0.0.1. behaviour: {rcpt(address), data(), cut} may return errors. */
export async function mailServer(t, behaviour = {}, options = {}) {
  const messages = [];
  const sessions = [];
  const server = new SMTPServer({
    authOptional: true, disabledCommands: ['STARTTLS'], allowInsecureAuth: true, logger: false, disableReverseLookup: true,
    onAuth: (auth, session, done) => { sessions.push(auth); return auth.password === 'right' ? done(null, { user: auth.username }) : done(new Error('Wrong password')); },
    onMailFrom: (address, session, done) => done(behaviour.from?.(address.address)),
    onRcptTo: (address, session, done) => done(behaviour.rcpt?.(address.address)),
    onData(stream, session, done) {
      const parts = [];
      stream.on('data', (p) => parts.push(p));
      stream.on('end', () => {
        const raw = Buffer.concat(parts).toString('latin1');
        if (behaviour.cut) { messages.push({ to: session.envelope.rcptTo[0].address, raw, cut: true }); server.connections.forEach((c) => c._socket.destroy()); return; }
        const error = behaviour.data?.(raw);
        if (!error) messages.push({ to: session.envelope.rcptTo[0].address, from: session.envelope.mailFrom.address, raw: Buffer.from(raw, 'latin1').toString('utf8'), helo: session.hostNameAppearsAs });
        done(error);
      });
    },
    ...options,
  });
  server.on('error', () => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { port: server.server.address().port, messages, sessions, server };
}
export const smtpError = (code, text) => Object.assign(new Error(text), { responseCode: code });

export const PROFILE = { company_name: 'Loom Ltd', postal_address: 'Mill Lane 1\nLeeds', sender_name: 'Olivia Owner', sender_email: 'olivia@loom.example', website: 'https://loom.example', offer: 'websites', value_proposition: 'more patients' };

/** A signed-in app with mail server, a campaign and one company with one contact for each name. */
export async function campaignSetUp(t, { names = ['Anna Weber', 'Tom Kurz'], steps, behaviour = {}, mail = {}, app = {}, server: serverOptions } = {}) {
  const smtp = await mailServer(t, behaviour, serverOptions);
  const ctx = await signedIn(t, { app: { allowReservedAddresses: true, random: () => 0, ...app } });
  const { admin, sales } = ctx;
  await admin.ok('PUT', '/api/settings/profile', PROFILE);
  await admin.ok('PUT', '/api/settings/general', { time_zone: 'Europe/London' });
  await admin.ok('PUT', '/api/settings/mail', { host: '127.0.0.1', port: smtp.port, security: 'none', public_url: 'https://loom.example/mail/', gap_min: 5, gap_max: 10, ...mail });
  const contacts = [];
  for (const [i, name] of names.entries()) {
    const [first, last] = name.split(' ');
    const company = await sales.ok('POST', '/api/companies', { name: `${last} ${i + 1}`, website: `https://${last.toLowerCase()}${i + 1}.example`, country: 'GB', city: 'York' });
    contacts.push(await sales.ok('POST', '/api/contacts', { company_id: company.id, first_name: first, last_name: last, role: 'CEO', email: `${first.toLowerCase()}@${last.toLowerCase()}${i + 1}.example`, legal_basis: 'legitimate_interest', source_url: `https://${last.toLowerCase()}${i + 1}.example/team` }));
  }
  const campaign = await sales.ok('POST', '/api/campaigns', { name: 'Spring' });
  await sales.ok('PUT', `/api/campaigns/${campaign.id}/steps`, { steps: steps ?? [{ wait_days: 0, subject: 'Hello {{first_name|there}}', body: 'Dear {{first_name}},\n\nmore for {{company}}?' }, { wait_days: 3, subject: 'Once more', body: 'Hi again, {{first_name}}.' }] });
  await sales.ok('POST', `/api/campaigns/${campaign.id}/recipients`, { contact_ids: contacts.map((c) => c.id) });
  const url = `/api/campaigns/${campaign.id}`;
  const approve = async () => admin.ok('POST', `${url}/approve`, { version: (await admin.ok('GET', `${url}/review`)).version });
  /** Administrators and sales users stay signed in while the clock jumps. */
  const jump = async (to) => { ctx.clock.set(to); for (const [who, email] of [[admin, 'owner'], [sales, 'sales']]) { await who.ok('POST', '/api/login', { email: `${email}@loom.example`, password: 'correct horse 7' }); await who.refresh(); } };
  return { ...ctx, home: ctx.url, smtp, contacts, campaign, url, approve, jump, publicUrl: () => `http://127.0.0.1:${ctx.app.publicPage.port}` };
}
