// One test for each defect that was found in the code review.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { DAY, HOUR, MINUTE } from '../../src/core/clock.js';
import { normaliseEmail } from '../../src/core/text.js';
import { classifyMail } from '../../src/modules/mail/classify.js';
import { composeMessage } from '../../src/modules/mail/compose.js';
import { extractSite } from '../../src/modules/research/extract.js';
import { readHtml } from '../../src/modules/research/html.js';
import { imapServer } from '../support/imap.js';
import { signedIn, testApp } from '../support/helpers.js';
import { campaignSetUp, headerOf, PROFILE, smtpError } from '../support/mail.js';
import { websites, WEBER } from '../support/standins.js';

test('CR-1: a real answer to a subject about holidays is a reply, not an absence note', () => {
  const kind = (subject, headers = {}) => classifyMail({ subject, headers, text: 'Sounds good, please call me.' }).kind;
  for (const subject of ['Re: Your website while you are on holiday', 'AW: Im Urlaub Kunden gewinnen', 'Antwort: Im Urlaub Kunden gewinnen']) assert.equal(kind(subject), 'reply', subject);
  assert.equal(kind('Automatic reply: Hello'), 'absence');
  assert.equal(kind('Re: Hello', { 'auto-submitted': 'auto-replied' }), 'absence');
  assert.equal(kind('Out of office: Re: Hello'), 'absence');
});

test('CR-2: many attempts at the same moment do not get around the pause after wrong passwords', async (t) => {
  const { app } = await signedIn(t);
  const attempts = await Promise.allSettled(Array.from({ length: 20 }, () => app.auth.login({ email: 'owner@loom.example', password: 'wrong password' })));
  assert.equal(attempts.filter((a) => a.reason.status === 401).length, 5);
  assert.equal(attempts.filter((a) => a.reason.status === 429).length, 15);
});

test('CR-3: a message that was to be tried again ends with the sequence', async (t) => {
  const { app, url, approve, sales, contacts } = await campaignSetUp(t, { names: ['Anna Weber'], behaviour: { rcpt: () => smtpError(451, 'Later') } });
  await approve();
  await app.sender.sendNext();
  assert.equal(app.db.get('SELECT status FROM messages').status, 'retry');
  await sales.ok('POST', '/api/replies', { contact_id: contacts[0].id, kind: 'unsubscribe' });
  assert.equal(app.db.get('SELECT status FROM messages').status, 'skipped');
  assert.equal((await sales.ok('GET', url)).messages.retry, undefined);
});

test('CR-4: a merge keeps the decision that a company is not interested', async (t) => {
  const { admin } = await signedIn(t);
  const keep = await admin.ok('POST', '/api/companies', { name: 'Weber' });
  const drop = await admin.ok('POST', '/api/companies', { name: 'Weber GmbH', stage: 'not_interested' });
  assert.equal((await admin.ok('POST', '/api/duplicates/merge', { keep: keep.id, remove: drop.id })).stage, 'not_interested');
});

test('CR-5: tasks and deals of a user who was switched off can still be edited', async (t) => {
  const { admin } = await signedIn(t);
  const user = (await admin.ok('GET', '/api/users')).items.find((u) => u.role === 'sales');
  const company = await admin.ok('POST', '/api/companies', { name: 'Weber' });
  const task = await admin.ok('POST', '/api/tasks', { title: 'Call', assignee_id: user.id });
  const deal = await admin.ok('POST', '/api/deals', { title: 'Website', company_id: company.id, owner_id: user.id });
  await admin.ok('PATCH', `/api/users/${user.id}`, { active: false });
  assert.ok((await admin.ok('PATCH', `/api/tasks/${task.id}`, { done: true })).done_at);
  assert.equal((await admin.ok('PATCH', `/api/deals/${deal.id}`, { title: 'New website', owner_id: user.id })).title, 'New website');
  assert.equal((await admin.patch(`/api/tasks/${task.id}`, { assignee_id: 999 })).status, 404);
});

test('CR-6: an address of another company with a similar ending is not taken for the own one', () => {
  const page = (domain, address) => extractSite([{ kind: 'home', url: `https://${domain}/`, doc: readHtml(`<title>Schmidt</title><p>Website by ${address}</p><p>info@${domain}</p><p>x@other.example</p>`, `https://${domain}/`) }], domain);
  assert.deepEqual(page('schmidt.example', 'hallo@mueller-schmidt.example').general.map((e) => e.value), ['info@schmidt.example']);
  assert.deepEqual(page('weber.jimdosite.com', 'support@jimdosite.com').general.map((e) => e.value), ['info@weber.jimdosite.com']);
  assert.deepEqual(page('shop.weber.example', 'info@weber.example').general.map((e) => e.value), ['info@weber.example', 'info@shop.weber.example']);
  assert.deepEqual(page('xn--mller-kva.de', 'x@y.example').general.map((e) => e.value), ['info@müller.de']);
});

test('CR-7: facts that a page no longer shows disappear with the next visit; pages that failed keep theirs', async (t) => {
  const site = { ...WEBER };
  const web = await websites(t, { 'weber.example': site });
  const ctx = await signedIn(t, { app: { testHosts: web.testHosts, sleep: async () => {} } });
  const visit = async () => { while (await ctx.app.research.runNext()); };
  site['/leistungen'] = '<h1>Leistungen</h1><h2>Implantate</h2><h2>Bleaching</h2><h2>Prophylaxe</h2>';
  await ctx.sales.ok('POST', '/api/research/targets', { text: 'weber.example' });
  await visit();
  assert.equal(ctx.app.db.get('SELECT status FROM research_targets').status, 'done', ctx.app.db.get('SELECT detail FROM research_targets').detail);
  const services = () => ctx.app.db.all("SELECT value FROM facts WHERE kind = 'service' ORDER BY value").map((f) => f.value);
  assert.ok(services().includes('Bleaching'), services().join());
  site['/leistungen'] = '<h1>Leistungen</h1><h2>Implantate</h2><h2>Prophylaxe</h2><h2>Kronen</h2>';
  const again = async () => { ctx.clock.advance(HOUR); await ctx.sales.ok('POST', `/api/research/targets/${ctx.app.db.get('SELECT id FROM research_targets').id}/again`); await visit(); };
  await again();
  assert.ok(!services().includes('Bleaching') && services().includes('Kronen'));
  site['/leistungen'] = (entry, res) => res.writeHead(503).end();
  await again();
  assert.ok(services().includes('Kronen'));
});

test('CR-8: a website without encryption is read, but a broken certificate is not avoided', async (t) => {
  const asked = [];
  let code = 'ECONNREFUSED';
  const fetchOnce = async (address) => {
    asked.push(address);
    if (address.startsWith('https:')) throw Object.assign(new Error('no connection'), { code });
    return address.endsWith('/robots.txt') ? { status: 404, headers: {}, type: '', text: '' } : { status: 200, headers: {}, type: 'text/html', text: '<title>Weber</title><h1>Weber</h1>' };
  };
  const app = testApp(t, { app: { sleep: async () => {}, fetchOnce } });
  app.research.add(null, { text: 'weber.example' });
  await app.research.runNext();
  assert.equal(app.db.get('SELECT status FROM research_targets').status, 'done');
  asked.length = 0;
  code = 'CERT_HAS_EXPIRED';
  app.research.add(null, { text: 'kurz.example' });
  await app.research.runNext();
  assert.ok(asked.length > 0 && asked.every((address) => address.startsWith('https:')), asked.join(' '));
  assert.match(app.db.get("SELECT detail FROM research_targets WHERE domain = 'kurz.example'").detail, /certificate .* expired/);
  asked.length = 0;
  code = 'ENOTFOUND';
  app.research.add(null, { text: 'lang.example' });
  await app.research.runNext();
  assert.deepEqual([...new Set(asked.map((address) => new URL(address).origin))], ['https://lang.example', 'https://www.lang.example']);
});

test('CR-9: names of countries and letters such as Ö are found in any spelling', async (t) => {
  const { sales, admin } = await signedIn(t);
  const { id } = await sales.ok('POST', '/api/companies', { name: 'Österreichische Bäckerei', country: 'AT', city: 'Graz' });
  await sales.ok('POST', '/api/contacts', { company_id: id, first_name: 'Şule', last_name: 'Özdemir', role: 'Owner' });
  for (const q of ['österreichische', 'BÄCKEREI', 'Austria', 'graz']) assert.equal((await sales.ok('GET', `/api/companies?q=${encodeURIComponent(q)}`)).total, 1, q);
  assert.equal((await sales.ok('GET', `/api/contacts?q=${encodeURIComponent('özdemir')}`)).total, 1);
  assert.equal((await admin.ok('POST', '/api/privacy/find', { q: 'özdemir' })).items.length, 1);
});

test('CR-10: a damaged address in a request is refused without an entry about an internal error', async (t) => {
  const { url } = await signedIn(t);
  const { port } = new URL(url);
  const answer = await new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), '127.0.0.1', () => socket.write(`GET // HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
    let text = '';
    socket.on('data', (d) => { text += d; });
    socket.on('end', () => resolve(text));
    socket.on('error', reject);
  });
  assert.match(answer, /^HTTP\/1\.1 400 /);
});

test('CR-11: after a reply also chosen colleagues that have not started are stopped', async (t) => {
  const { app, url, sales, contacts, approve } = await campaignSetUp(t, { names: ['Anna Weber'] });
  await approve();
  await app.sender.sendNext();
  const colleague = await sales.ok('POST', '/api/contacts', { company_id: contacts[0].company_id, first_name: 'Tom', last_name: 'Weber', email: 'tom@weber1.example', legal_basis: 'legitimate_interest' });
  await sales.ok('POST', `${url}/recipients`, { contact_ids: [colleague.id] });
  await sales.ok('POST', '/api/replies', { contact_id: contacts[0].id, kind: 'reply' });
  assert.equal(app.db.get('SELECT status FROM enrollments WHERE contact_id = ?', colleague.id).status, 'stopped');
});

test('CR-12: a wrong date in a mail does not move a reply before our message', async (t) => {
  const ctx = await campaignSetUp(t, { names: ['Anna Weber'] });
  const imap = await imapServer(t);
  await ctx.admin.ok('PUT', '/api/settings/mailbox', { enabled: true, host: '127.0.0.1', port: imap.port, security: 'none', username: 'olivia', secrets: { imap_password: 'right' } });
  await ctx.approve();
  await ctx.app.sender.sendNext();
  const sentAt = ctx.app.db.get('SELECT handed_over_at AS at FROM messages').at;
  ctx.clock.advance(5 * MINUTE);
  imap.deliver({ From: 'anna@weber1.example', Subject: 'Re: Hello', 'In-Reply-To': headerOf(ctx.smtp.messages[0].raw, 'Message-ID') }, 'Which price?', ctx.clock.now());
  // The sender's clock is wrong by a year; the mailbox itself knows better.
  imap.state.mails[0].raw = imap.state.mails[0].raw.replace(/^Date: .*$/m, `Date: ${new Date(ctx.clock.now() - 400 * DAY).toUTCString()}`);
  ctx.app.scheduler.start('inbox');
  await ctx.app.scheduler.waitFor('inbox');
  assert.ok(ctx.app.db.get('SELECT received_at AS at FROM replies').at >= sentAt);
});

test('CR-13: the message also names a source that is not a web page', () => {
  const compose = (contact) => composeMessage({ step: { subject: 'Hello', body: 'Text' }, contact: { first_name: 'Anna', last_name: 'Weber', role: '', legal_basis: 'legitimate_interest', source_url: '', ...contact }, company: { name: 'Weber', city: '', country: '', industry: '' }, profile: PROFILE, language: 'en', unsubscribeUrl: 'https://loom.example/u/x' }).text;
  assert.match(compose({ source: 'import: Trade fair list 2026' }), /Trade fair list 2026/);
  assert.match(compose({ source: 'research', source_url: 'https://weber.example/team' }), /weber\.example/);
  assert.doesNotMatch(compose({ source: 'manual' }), /manual/);
});

test('CR-14: both spellings of a domain with umlauts are the same address', async (t) => {
  assert.equal(normaliseEmail('info@xn--mller-kva.example'), normaliseEmail('info@müller.example'));
  const { app, admin } = await signedIn(t);
  await admin.ok('POST', '/api/suppression', { value: 'xn--mller-kva.example', note: '' });
  assert.equal(app.suppression.find('info@müller.example'), 'domain');
});

test('CR-15: reminders of a deal are done when it is closed, own tasks stay', async (t) => {
  const { app, sales } = await signedIn(t);
  const company = await sales.ok('POST', '/api/companies', { name: 'Weber' });
  const deal = await sales.ok('POST', '/api/deals', { title: 'Website', company_id: company.id, next_step: 'Call', next_step_on: '2026-03-02' });
  await sales.ok('POST', '/api/tasks', { title: 'Write the bill', deal_id: deal.id });
  app.reminders.run();
  assert.equal((await sales.ok('GET', '/api/tasks')).total, 2);
  await sales.ok('POST', `/api/deals/${deal.id}/stage`, { stage: 'won', reason: '' });
  assert.deepEqual((await sales.ok('GET', '/api/tasks')).items.map((x) => x.title), ['Write the bill']);
});

test('SEC-1: very long subjects and lines do not block the program', () => {
  const started = performance.now();
  for (const text of [`stop${'!'.repeat(300_000)}a`, `${'!'.repeat(300_000)}a`, `stop${' '.repeat(300_000)}please${' '.repeat(300_000)}a`]) {
    classifyMail({ subject: text, headers: {}, text });
    assert.equal(classifyMail({ subject: 'Hello', headers: {}, text: 'STOP, please!!' }).kind, 'unsubscribe');
  }
  assert.ok(performance.now() - started < 5000);
});

test('SEC-2: the first administrator cannot be created through a proxy', async (t) => {
  const app = testApp(t, { config: { extraHosts: ['crm.loom.example'] } });
  const port = Number(new URL(await app.start()).port);
  const setUp = (headers) => new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port, path: '/api/setup', method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (answer) => { answer.resume(); resolve(answer.statusCode); });
    request.on('error', reject);
    request.end(JSON.stringify({ name: 'Eve', email: 'eve@evil.example', password: 'long enough 1' }));
  });
  assert.equal(await setUp({ Host: 'crm.loom.example' }), 403);
  assert.equal(await setUp({ 'X-Forwarded-For': '192.0.2.1' }), 403);
  assert.equal(await setUp({}), 200);
});
