import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, HOUR, MINUTE } from '../../src/core/clock.js';
import { zonedParts } from '../../src/core/timezone.js';
import { campaignSetUp, headerOf, smtpError, textOf, unsubscribePath } from '../support/mail.js';
import { tempDir, testApp, manualClock } from '../support/helpers.js';

const status = (app) => app.db.all('SELECT status, detail FROM enrollments ORDER BY id').map((e) => e.status);

test('a sequence runs through: one message at a time, gaps, second step, end', async (t) => {
  const { app, clock, smtp, approve } = await campaignSetUp(t);
  assert.deepEqual(await app.sender.sendNext(), { sent: false, reason: 'nothing' }, 'nothing is sent before the approval');
  await approve();
  const [a, b] = await Promise.all([app.sender.sendNext(), app.sender.sendNext()]);
  assert.equal(a.sent, true);
  assert.equal(b.message_id, a.message_id, 'calls at the same time share one transfer');
  assert.equal(smtp.messages.length, 1);
  const { raw, to, from, helo } = smtp.messages[0];
  assert.deepEqual([to, from, helo], ['anna@weber1.example', 'olivia@loom.example', 'loom.example']);
  assert.equal(headerOf(raw, 'Subject'), 'Hello Anna');
  assert.equal(headerOf(raw, 'List-Unsubscribe-Post'), 'List-Unsubscribe=One-Click');
  assert.match(headerOf(raw, 'List-Unsubscribe'), /^<https:\/\/loom\.example\/mail\/u\/[\w-]{43}>$/);
  assert.match(textOf(raw), /Dear Anna,\n\nmore for Weber 1\?/);
  assert.match(textOf(raw), /We found your address on weber1\.example/);
  assert.equal((await app.sender.sendNext()).reason, 'gap');
  clock.advance(5 * MINUTE);
  assert.equal((await app.sender.sendNext()).sent, true);
  clock.advance(5 * MINUTE);
  assert.equal((await app.sender.sendNext()).reason, 'nothing');
  clock.advance(3 * DAY);
  assert.equal((await app.sender.sendNext()).sent, true);
  assert.equal(headerOf(smtp.messages[2].raw, 'In-Reply-To'), headerOf(raw, 'Message-ID'));
  clock.advance(5 * MINUTE);
  await app.sender.sendNext();
  assert.equal(smtp.messages.length, 4);
  assert.deepEqual(status(app), ['finished', 'finished']);
  assert.equal(app.campaigns.get(1).status, 'finished');
  assert.equal(app.db.get("SELECT count(*) AS n FROM companies WHERE stage = 'contacted'").n, 2);
  assert.ok(!app.db.all('SELECT body FROM messages').some((m) => /\/u\//.test(m.body)), 'links are not stored');
});

test('windows and limits hold over days, also when the clocks change', async (t) => {
  const names = Array.from({ length: 24 }, (_, i) => `P${String.fromCharCode(97 + i)} Q${String.fromCharCode(97 + i)}`);
  const { app, clock, admin, smtp } = await campaignSetUp(t, { names, steps: [{ wait_days: 0, subject: 'x', body: 'y' }], mail: { per_hour: 3, per_day: 8, gap_min: 5, gap_max: 5 } });
  await admin.ok('PUT', '/api/settings/general', { time_zone: 'Europe/Berlin' });
  app.schedule.update(null, 'sending', { days: [6, 7, 1], start: '01:30', end: '09:00' });
  clock.set('2026-03-27T12:00:00.000Z');
  // The approval needs a signed-in administrator of that time.
  app.campaigns.approve({ id: 1 }, 1, { version: app.campaigns.review(1).version });
  const times = [];
  while (clock.now() < Date.parse('2026-03-31T00:00:00Z')) {
    if ((await app.sender.sendNext()).sent) times.push(clock.now());
    clock.advance(5 * MINUTE);
  }
  assert.equal(times.length, 24);
  assert.equal(smtp.messages.length, 24);
  const days = new Map();
  for (const at of times) {
    const p = zonedParts(at, 'Europe/Berlin');
    const minutes = Number(p.hour) * 60 + Number(p.minute);
    assert.ok(minutes >= 90 && minutes < 540, new Date(at).toISOString());
    assert.ok(times.filter((x) => x > at - HOUR && x <= at).length <= 3);
    days.set(p.day, (days.get(p.day) ?? 0) + 1);
  }
  assert.deepEqual([...days.values()], [8, 8, 8]);
});

test('a lost connection after the content is unclear and never repeated without a decision', async (t) => {
  const behaviour = { cut: true };
  const { app, clock, smtp, approve, admin, sales } = await campaignSetUp(t, { behaviour, names: ['Anna Weber', 'Tom Kurz', 'Eva Lang'] });
  await approve();
  for (let i = 0; i < 3; i += 1) { assert.equal((await app.sender.sendNext()).reason, 'unclear'); clock.advance(5 * MINUTE); }
  behaviour.cut = false;
  clock.advance(2 * HOUR);
  assert.equal((await app.sender.sendNext()).reason, 'nothing');
  assert.equal(smtp.messages.length, 3);
  const ids = app.db.all("SELECT id FROM messages WHERE status = 'unclear' ORDER BY id").map((m) => m.id);
  assert.equal((await sales.post(`/api/messages/${ids[0]}/resolve`, { decision: 'stop' })).status, 403);
  await admin.ok('POST', `/api/messages/${ids[0]}/resolve`, { decision: 'was_sent' });
  await admin.ok('POST', `/api/messages/${ids[1]}/resolve`, { decision: 'send_again' });
  await admin.ok('POST', `/api/messages/${ids[2]}/resolve`, { decision: 'stop' });
  assert.equal((await admin.post(`/api/messages/${ids[2]}/resolve`, { decision: 'stop' })).status, 409);
  assert.equal((await app.sender.sendNext()).sent, true);
  assert.equal(smtp.messages.at(-1).to, 'tom@kurz2.example');
  assert.deepEqual(app.db.all('SELECT status, next_step FROM enrollments ORDER BY id').map((e) => [e.status, e.next_step]), [['active', 2], ['active', 2], ['stopped', 1]]);
});

test('messages found in transfer after a crash become unclear', async (t) => {
  const dataDir = tempDir();
  const clock = manualClock();
  const first = testApp(t, { dataDir, clock });
  first.db.exec(`INSERT INTO companies (id, name, source, name_key, created_at, updated_at) VALUES (1, 'F', 'manual', 'f', '', '');
    INSERT INTO contacts (id, company_id, last_name, email, email_hash, source, source_at, created_at, updated_at) VALUES (1, 1, 'X', 'x@f.example', 'h', 'manual', '', '', '');
    INSERT INTO campaigns (id, name, status, created_at, updated_at) VALUES (1, 'C', 'running', '', '');
    INSERT INTO enrollments (id, campaign_id, contact_id, status, due_at, updated_at) VALUES (1, 1, 1, 'active', '2026-01-01T00:00:00.000Z', '');
    INSERT INTO messages (enrollment_id, campaign_id, position, message_id, subject, body, status, created_at) VALUES (1, 1, 1, '<a@b>', 's', 'b', 'sending', '')`);
  await first.stop();
  const second = testApp(t, { dataDir, clock });
  assert.equal(second.db.get('SELECT status FROM messages').status, 'unclear');
  assert.equal(second.db.get('SELECT due_at FROM enrollments').due_at, null);
});

test('temporary refusals are repeated at most three times with growing gaps', async (t) => {
  const { app, clock, approve } = await campaignSetUp(t, { names: ['Anna Weber'], behaviour: { rcpt: () => smtpError(451, '4.2.1 try later') } });
  await approve();
  const attempts = [];
  for (let i = 0; i < 300 && status(app)[0] === 'active'; i += 1) {
    if ((await app.sender.sendNext()).reason === 'temporary' || status(app)[0] !== 'active') attempts.push(clock.now());
    clock.advance(10 * MINUTE);
  }
  assert.equal(attempts.length, 4);
  const gaps = attempts.slice(1).map((x, i) => x - attempts[i]);
  assert.ok(gaps[0] < gaps[1] && gaps[1] < gaps[2], gaps.join());
  assert.equal(app.db.get('SELECT status FROM messages').status, 'failed');
  assert.equal(app.db.get('SELECT count(*) AS n FROM suppressions').n, 0);
  assert.equal(app.campaigns.get(1).status, 'finished');
});

test('unknown addresses are blocked, a refused content pauses the campaign', async (t) => {
  const behaviour = { rcpt: (a) => (a.startsWith('anna') ? smtpError(550, '5.1.1 no such user') : null), data: () => smtpError(554, '5.7.1 looks like spam') };
  const { app, clock, approve } = await campaignSetUp(t, { names: ['Anna Weber', 'Tom Kurz', 'Eva Lang'], behaviour });
  await approve();
  await app.sender.sendNext();
  assert.equal(app.suppression.find('Anna@weber1.example'), 'bounced');
  assert.equal(status(app)[0], 'bounced');
  clock.advance(5 * MINUTE);
  assert.equal((await app.sender.sendNext()).reason, 'refused');
  assert.equal(app.campaigns.get(1).status, 'paused');
  assert.equal(app.suppression.find('tom@kurz2.example'), null);
  clock.advance(5 * MINUTE);
  assert.equal((await app.sender.sendNext()).reason, 'nothing');
  assert.equal(status(app)[2], 'active');
});

test('problems of the mail server do not harm recipients and stop further attempts', async (t) => {
  const { app, clock, approve, admin, smtp } = await campaignSetUp(t, { mail: { username: 'u', secrets: { smtp_password: 'wrong' } } });
  assert.match((await admin.post('/api/mail/test')).data.error.message, /user name and password/);
  await approve();
  assert.equal((await app.sender.sendNext()).reason, 'problem');
  clock.advance(DAY);
  assert.equal((await app.sender.sendNext()).reason, 'problem');
  assert.equal(smtp.sessions.length, 2, 'no further sign-in with a refused password');
  assert.equal(app.db.get('SELECT count(*) AS n FROM messages').n, 0);
  app.settings.update({ id: 1 }, 'mail', { secrets: { smtp_password: 'right' } });
  await app.smtp.test();
  assert.equal((await app.sender.sendNext()).sent, true);
});

test('without encryption no password leaves the PC, a missing server is named', async (t) => {
  const { app, smtp, admin } = await campaignSetUp(t, { mail: { security: 'starttls', username: 'u', secrets: { smtp_password: 'right' } } });
  assert.equal((await admin.post('/api/mail/test')).status, 502);
  assert.equal(smtp.sessions.length, 0);
  assert.equal((await admin.put('/api/settings/mail', { host: 'smtp.firm.example', security: 'none', secrets: { smtp_password: 'x' } })).status, 400);
  app.settings.update({ id: 1 }, 'mail', { port: 1, security: 'none' });
  assert.match((await admin.post('/api/mail/test')).data.error.message, /connection|answer/);
});

test('unsubscribing: showing changes nothing, one click is enough, it holds after deletion', async (t) => {
  const { app, smtp, approve, publicUrl, sales, admin, contacts } = await campaignSetUp(t);
  await approve();
  await app.sender.sendNext();
  const link = `${publicUrl()}${unsubscribePath(smtp.messages[0].raw)}`;
  const page = await fetch(link, { redirect: 'manual' });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post">/);
  assert.equal(app.suppression.find('anna@weber1.example'), null);
  for (const [method, path, expected] of [['GET', '/', 404], ['GET', '/api/session', 404], ['GET', '/u/x', 404], ['POST', `/u/${'a'.repeat(43)}`, 404], ['PUT', new URL(link).pathname, 405], ['GET', '/health', 200]]) assert.equal((await fetch(publicUrl() + path, { method })).status, expected, `${method} ${path}`);
  assert.equal((await fetch(link, { method: 'POST', body: 'x'.repeat(20_000) })).status, 413);
  await sales.ok('DELETE', `/api/contacts/${contacts[0].id}`);
  const done = await fetch(link, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(done.status, 200);
  assert.equal(app.suppression.find('ANNA@weber1.example'), 'unsubscribed');
  const again = await sales.ok('POST', '/api/contacts', { company_id: contacts[0].company_id, last_name: 'Weber', email: 'anna@weber1.example', legal_basis: 'consent', legal_note: 'x' });
  await sales.ok('POST', '/api/campaigns/1/recipients', { contact_ids: [again.id] });
  assert.match((await sales.ok('GET', '/api/campaigns/1/review')).items.find((i) => i.contact_id === again.id).reason, /unsubscribed/);
  const [entry] = (await sales.ok('GET', '/api/suppression')).items;
  assert.equal(entry.removable, false);
  assert.equal((await admin.del(`/api/suppression/${entry.id}`, { reason: 'x' })).status, 403);
});

test('the list is checked directly before the transfer', async (t) => {
  const { app, clock, smtp, approve, publicUrl, sales } = await campaignSetUp(t, { names: ['Anna Weber', 'Tom Kurz', 'Eva Lang'] });
  await approve();
  await sales.ok('POST', '/api/suppression', { value: 'WEBER1.example' });
  // Written directly, so that only the check at the moment of sending can notice it.
  app.db.run("INSERT INTO suppressions (kind, key, reason, created_at) VALUES ('address', ?, 'manual', '')", app.identity.hashEmail('tom@kurz2.example'));
  assert.equal((await app.sender.sendNext()).sent, true);
  assert.deepEqual(smtp.messages.map((m) => m.to), ['eva@lang3.example']);
  assert.deepEqual(status(app), ['stopped', 'stopped', 'active']);
  await fetch(`${publicUrl()}${unsubscribePath(smtp.messages[0].raw)}`, { method: 'POST' });
  assert.equal(status(app)[2], 'unsubscribed');
  clock.advance(4 * DAY);
  assert.equal((await app.sender.sendNext()).reason, 'nothing');
  assert.equal(app.campaigns.get(1).status, 'finished');
});

test('pause switch, switched off job and changed texts stop the sending', async (t) => {
  const { app, approve, smtp, sales, admin } = await campaignSetUp(t);
  await approve();
  app.schedule.pause({ id: 1 });
  assert.equal((await app.sender.sendNext()).reason, 'paused');
  app.schedule.resume({ id: 1 });
  app.schedule.update({ id: 1 }, 'sending', { enabled: false });
  assert.equal((await app.sender.sendNext()).reason, 'switched_off');
  app.schedule.update({ id: 1 }, 'sending', { enabled: true });
  await admin.ok('PUT', '/api/settings/profile', { sender_name: 'Somebody Else' });
  assert.equal((await app.sender.sendNext()).reason, 'nothing');
  const c = await sales.ok('GET', '/api/campaigns/1');
  assert.deepEqual([c.status, c.approved], ['paused', false]);
  assert.equal((await admin.post('/api/campaigns/1/resume')).status, 422);
  assert.equal(smtp.messages.length, 0);
});
