import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MINUTE } from '../../src/core/clock.js';
import { imapServer } from '../support/imap.js';
import { campaignSetUp, headerOf } from '../support/mail.js';

/** Campaign with everything sent once and a connected mailbox. */
async function answered(t, names = ['Anna Weber', 'Tom Kurz', 'Eva Lang']) {
  const ctx = await campaignSetUp(t, { names });
  const imap = await imapServer(t);
  await ctx.admin.ok('PUT', '/api/settings/mailbox', { enabled: true, host: '127.0.0.1', port: imap.port, security: 'none', username: 'olivia', secrets: { imap_password: 'right' } });
  await ctx.approve();
  for (let i = 0; i < names.length; i += 1) { await ctx.app.sender.sendNext(); ctx.clock.advance(5 * MINUTE); }
  const idOf = (i) => headerOf(ctx.smtp.messages[i].raw, 'Message-ID');
  const check = () => { ctx.app.scheduler.start('inbox'); return ctx.app.scheduler.waitFor('inbox'); };
  const states = () => ctx.app.db.all('SELECT status FROM enrollments ORDER BY id').map((e) => e.status);
  return { ...ctx, imap, idOf, check, states };
}

test('replies, absence notes, delivery failures and foreign mail', async (t) => {
  const { app, clock, imap, idOf, check, states, contacts, sales } = await answered(t);
  const at = clock.now();
  imap.deliver({ From: 'Bank <info@bank.example>', Subject: 'Your statement' }, 'secret balance', at);
  imap.deliver({ From: 'Anna Weber <private@home.example>', Subject: '=?utf-8?q?Re=3A_Gr=C3=BC=C3=9Fe?=', References: `<other@x.example> ${idOf(0)}`, 'Content-Type': 'text/plain; charset=utf-8' }, 'Sounds good, please call me.\n\n> old text', at);
  imap.deliver({ From: 'tom@kurz2.example', Subject: 'Automatic reply: Hello Tom', 'Auto-Submitted': 'auto-replied' }, 'I am away until Monday.', at);
  imap.deliver({ From: 'MAILER-DAEMON@mx.example', Subject: 'Undelivered', 'Content-Type': 'multipart/report; report-type=delivery-status; boundary=b' }, `--b\nContent-Type: text/plain\n\nfailed\n--b\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx\n\nFinal-Recipient: rfc822; eva@lang3.example\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 no such user\n\n--b\nContent-Type: text/rfc822-headers\n\nMessage-ID: ${idOf(2)}\n\n--b--\n`, at);
  imap.deliver({ From: 'mailer-daemon@evil.example', Subject: 'Undelivered', 'Content-Type': 'multipart/report; boundary=b' }, '--b\n\nAction: failed\nStatus: 5.1.1\nFinal-Recipient: rfc822; tom@kurz2.example\n--b--', at);
  const result = await check();
  assert.deepEqual([result.outcome, result.text], ['ok', '5 new messages looked at: 1 reply, 1 delivery failure, 1 absence note, 0 unsubscriptions']);
  assert.deepEqual(states(), ['replied', 'active', 'bounced']);
  assert.equal(app.suppression.find('eva@lang3.example'), 'bounced');
  assert.equal(app.suppression.find('tom@kurz2.example'), null, 'a report without our Message-ID has no effect');
  const { items, open } = await sales.ok('GET', '/api/replies?open=1');
  assert.deepEqual([open, items[0].subject, items[0].text, items[0].mood, items[0].contact_id, items[0].campaign_name], [1, 'Re: Grüße', 'Sounds good, please call me.', 'interested', contacts[0].id, 'Spring']);
  assert.equal((await sales.ok('GET', `/api/companies/${contacts[0].company_id}`)).stage, 'replied');
  const tasks = await sales.ok('GET', '/api/tasks');
  assert.deepEqual(tasks.items.map((x) => x.title), ['Answer Anna Weber']);
  assert.ok(!JSON.stringify(app.db.all('SELECT * FROM replies')).includes('balance'));
  // The mailbox was only read: read-only opening and peeking.
  assert.ok(imap.state.lines.some((l) => / EXAMINE /.test(l)) && !imap.state.lines.some((l) => / (SELECT|UID STORE|STORE|EXPUNGE|UID COPY|UID MOVE|APPEND) /i.test(l)));
  const fetches = imap.state.lines.filter((l) => /UID FETCH/.test(l));
  assert.ok(fetches.every((l) => /BODY\.PEEK/.test(l) && !/BODY\[/.test(l)));
  assert.ok(!fetches.some((l) => /FETCH 1 .*BODY\.PEEK\[\]/.test(l)), 'of foreign mail only header fields are fetched');
  await sales.ok('PATCH', `/api/replies/${items[0].id}`, { handled: true, mood: 'question' });
  assert.equal((await sales.ok('GET', '/api/tasks')).total, 0);
});

test('nothing is read twice, also after the server renumbers its messages', async (t) => {
  const { app, clock, imap, check, idOf } = await answered(t, ['Anna Weber']);
  imap.deliver({ From: 'anna@weber1.example', Subject: 'Re', 'In-Reply-To': idOf(0) }, 'Which price?', clock.now());
  await check();
  const before = imap.state.lines.length;
  await check();
  assert.ok(!imap.state.lines.slice(before).some((l) => /FETCH/.test(l)));
  imap.state.uidValidity = 8;
  await check();
  assert.equal(app.db.get('SELECT count(*) AS n FROM replies').n, 1);
  assert.equal(app.db.get("SELECT count(*) AS n FROM tasks WHERE auto_key LIKE 'reply:%'").n, 1);
  imap.deliver({ From: 'anna@weber1.example', Subject: 'unsubscribe' }, '', clock.now());
  await check();
  assert.equal(app.suppression.find('anna@weber1.example'), 'unsubscribed');
});

test('a reply stops colleagues of the same company unless this is switched off', async (t) => {
  for (const [stopAll, expected] of [[true, 'stopped'], [false, 'active']]) {
    const { app, sales, contacts, url, approve, states } = await campaignSetUp(t, { names: ['Anna Weber'] }).then((c) => ({ ...c, states: () => c.app.db.all('SELECT status FROM enrollments ORDER BY id').map((e) => e.status) }));
    const colleague = await sales.ok('POST', '/api/contacts', { company_id: contacts[0].company_id, first_name: 'Bob', last_name: 'B', email: 'bob@weber1.example', legal_basis: 'legitimate_interest' });
    await sales.ok('POST', `${url}/recipients`, { contact_ids: [colleague.id] });
    await sales.ok('PATCH', url, { stop_company_on_reply: stopAll });
    await approve();
    const reply = await sales.ok('POST', '/api/replies', { contact_id: contacts[0].id, text: 'By phone: yes', mood: 'interested' });
    assert.equal(reply.kind, 'reply');
    assert.deepEqual(states(), ['replied', expected]);
    assert.equal((await sales.post('/api/replies', { contact_id: contacts[0].id, received_at: '2030-01-01T00:00:00Z' })).status, 400);
    await app.stop();
  }
});

test('wrong password, missing folder and unreachable server are explained', async (t) => {
  const { admin, imap, check, app } = await answered(t, ['Anna Weber']);
  assert.deepEqual(await admin.ok('POST', '/api/mailbox/test'), { folder: 'INBOX', messages: 0 });
  await admin.ok('PUT', '/api/settings/mailbox', { folder: 'Nowhere' });
  assert.match((await admin.post('/api/mailbox/test')).data.error.message, /folder/);
  await admin.ok('PUT', '/api/settings/mailbox', { folder: 'INBOX', secrets: { imap_password: 'wrong' } });
  assert.match((await admin.post('/api/mailbox/test')).data.error.message, /user name and password/);
  const result = await check();
  assert.equal(result.outcome, 'error');
  assert.ok(imap.state.lines.length);
  assert.equal(app.db.get('SELECT outcome FROM job_runs ORDER BY id DESC').outcome, 'error');
});

test('personal data: export has everything, after deletion the address is nowhere in the files', async (t) => {
  const { app, admin, sales, contacts, imap, idOf, clock, check } = await answered(t, ['Anna Weber', 'Tom Kurz']);
  const [anna] = contacts;
  imap.deliver({ From: 'anna@weber1.example', Subject: 'Re', 'In-Reply-To': idOf(0) }, 'My number is 555. Anna', clock.now());
  await check();
  await sales.ok('POST', '/api/notes', { contact_id: anna.id, text: 'Likes tea' });
  await sales.ok('POST', '/api/notes', { company_id: anna.company_id, text: 'Anna Weber (ANNA@weber1.example) decides.' });
  await sales.ok('POST', '/api/tasks', { title: 'Call', contact_id: anna.id });
  app.db.run("INSERT INTO pages (company_id, url, kind, text, outcome, fetched_at) VALUES (?, 'https://weber1.example/', 'team', 'Team: Anna  Weber, anna@weber1.example', 'read', '')", anna.company_id);
  app.db.run("INSERT INTO facts (company_id, contact_id, kind, value, source_url, found_at, confidence) VALUES (?, ?, 'person', 'Anna Weber', 'https://weber1.example/', '', 'high'), (?, NULL, 'email', 'anna@weber1.example', 'https://weber1.example/', '', 'high')", anna.company_id, anna.id, anna.company_id);
  assert.equal((await admin.ok('POST', '/api/privacy/find', { q: 'anna@weber1.example' })).items[0].id, anna.id);
  assert.equal((await sales.post('/api/privacy/export', { contact_id: anna.id })).status, 403);
  const data = await admin.ok('POST', '/api/privacy/export', { contact_id: anna.id });
  assert.deepEqual([data.contacts.length, data.messages.length, data.replies.length, data.notes.length, data.facts.length], [1, 1, 1, 1, 1]);
  assert.ok(data.tasks.length >= 1 && data.mentions.some((m) => m.where === 'pages') && data.mentions.some((m) => m.where === 'notes'));
  assert.equal((await admin.post('/api/privacy/delete', { contact_id: anna.id })).status, 400);
  assert.deepEqual(await admin.ok('POST', '/api/privacy/delete', { contact_id: anna.id, confirm: true }), { contacts: 1, backups: 0 });
  assert.equal(app.suppression.find('anna@weber1.example'), 'request');
  const again = await sales.ok('POST', '/api/contacts', { company_id: anna.company_id, first_name: 'A', last_name: 'W', email: 'anna@weber1.example', legal_basis: 'consent', legal_note: 'x' });
  await sales.ok('POST', '/api/campaigns/1/recipients', { contact_ids: [again.id] });
  assert.match((await sales.ok('GET', '/api/campaigns/1/review')).items.at(-1).reason, /asked for deletion/);
  await admin.ok('POST', '/api/privacy/delete', { email: 'anna@weber1.example', confirm: true });
  const dir = path.dirname(app.db.get('PRAGMA database_list').file);
  await app.stop();
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile());
  assert.ok(files.length > 1);
  for (const file of files) {
    const content = fs.readFileSync(file).toString('latin1');
    assert.ok(!/anna@weber1\.example/i.test(content), path.basename(file));
    assert.ok(!/Anna\s+Weber/.test(content), path.basename(file));
  }
});
