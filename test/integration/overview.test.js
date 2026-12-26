import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DAY, MINUTE } from '../../src/core/clock.js';
import { signedIn, tempDir, testApp } from '../support/helpers.js';
import { campaignSetUp } from '../support/mail.js';

const dump = (app, sample = '') => Object.fromEntries(['companies', 'contacts', 'deals', 'tasks', 'campaigns', 'posts', 'replies'].map((x) => [x, app.db.all(`SELECT * FROM ${x} ${sample} ORDER BY id`)]));

test('sample data: marked, never sent, not counted, removed without a trace', async (t) => {
  const { app, admin, sales, clock } = await signedIn(t);
  const own = await sales.ok('POST', '/api/companies', { name: 'Own', tags: ['VIP'] });
  await sales.ok('POST', '/api/deals', { title: 'Own deal', company_id: own.id });
  const before = dump(app);
  assert.equal((await sales.post('/api/sample')).status, 403);
  await admin.ok('POST', '/api/sample');
  assert.equal((await admin.post('/api/sample')).status, 409);
  const rows = dump(app, 'WHERE is_sample = 1');
  for (const [table, list] of Object.entries(rows)) assert.ok(list.length > 0, table);
  assert.ok(rows.contacts.every((c) => c.email.endsWith('.example')));
  const campaign = rows.campaigns[0].id;
  assert.ok((await admin.ok('GET', `/api/campaigns/${campaign}/review`)).items.every((i) => i.reason === 'This is sample data.'));
  const figures = await sales.ok('GET', '/api/figures');
  assert.equal(figures.path[0].count, 1);
  const withSample = await sales.ok('GET', '/api/figures?sample=1');
  assert.deepEqual(withSample.path.map((p) => p.count), [7, 4, 2, 2, 1, 1]);
  assert.deepEqual([withSample.reply_rate, withSample.win_rate], [{ part: 2, of: 4 }, { part: 1, of: 2 }]);
  const post = rows.posts[0];
  assert.equal((await admin.post(`/api/posts/${post.id}/approve`, { version: post.updated_at })).status, 422);
  clock.advance(DAY * 0.4);
  const kept = rows.companies[2];
  await admin.ok('POST', '/api/notes', { company_id: kept.id, text: 'My own note' });
  assert.deepEqual(await admin.ok('DELETE', '/api/sample'), { loaded: false, kept: 1 });
  const after = dump(app);
  assert.deepEqual(after.companies.filter((c) => c.id !== kept.id), before.companies);
  for (const table of ['contacts', 'deals', 'tasks', 'campaigns', 'posts', 'replies']) assert.deepEqual(after[table], before[table], table);
  assert.equal(app.db.get('SELECT count(*) AS n FROM messages').n, 0);
  assert.equal(app.db.all('PRAGMA foreign_key_check').length, 0);
  assert.equal((await admin.del('/api/sample')).status, 404);
});

test('figures equal the stored records of the period', async (t) => {
  const { app, clock, sales, admin, approve, contacts } = await campaignSetUp(t, { names: ['Anna Weber', 'Tom Kurz', 'Eva Lang'], steps: [{ wait_days: 0, subject: 'x', body: 'y' }] });
  await approve();
  for (let i = 0; i < 3; i += 1) { await app.sender.sendNext(); clock.advance(5 * MINUTE); }
  await sales.ok('POST', '/api/replies', { contact_id: contacts[0].id, mood: 'interested', text: 'yes' });
  await sales.ok('POST', '/api/replies', { contact_id: contacts[1].id, kind: 'absence' });
  await sales.ok('POST', '/api/replies', { contact_id: contacts[2].id, kind: 'unsubscribe' });
  const deal = await sales.ok('POST', '/api/deals', { title: 'D', company_id: contacts[0].company_id, value_minor: 1000 });
  for (const body of [{ stage: 'meeting' }, { stage: 'proposal' }, { stage: 'won' }]) await sales.ok('POST', `/api/deals/${deal.id}/stage`, body);
  const other = await sales.ok('POST', '/api/deals', { title: 'E', company_id: contacts[1].company_id, value_minor: 500 });
  await sales.ok('POST', `/api/deals/${other.id}/stage`, { stage: 'lost', reason: 'Price' });
  const f = await sales.ok('GET', '/api/figures?from=2026-03-01&to=2026-03-08');
  assert.deepEqual(f.path.map((p) => p.count), [3, 3, 1, 1, 1, 1]);
  assert.deepEqual([f.reply_rate, f.win_rate, f.won_value, f.lost_reasons], [{ part: 1, of: 3 }, { part: 1, of: 2 }, [{ currency: 'EUR', value_minor: 1000 }], [{ reason: 'Price', count: 1 }]]);
  assert.deepEqual(f.messages, { sent: 3, bounced: 0, unsubscribed: 1 });
  assert.deepEqual(f.campaigns.map(({ id, name, ...c }) => c), [{ sent: 3, written: 3, replied: 1, unsubscribed: 1, interested: 1 }]);
  assert.deepEqual(f.weeks, [{ from: '2026-02-23', sent: 0, replies: 0 }, { from: '2026-03-02', sent: 3, replies: 1 }]);
  const earlier = await sales.ok('GET', '/api/figures?from=2026-02-01&to=2026-03-01');
  assert.ok(earlier.path.every((p) => p.count === 0) && earlier.win_rate.of === 0);
  assert.equal((await sales.get('/api/figures?from=2026-03-02&to=2026-03-01')).status, 400);
  const today = await admin.ok('GET', '/api/today');
  assert.ok(today.decisions.some((d) => d.text === 'One reply waits for an answer' && d.href === '#/replies'));
  assert.deepEqual([today.week.messages, today.week.replies, today.week.open_deals], [3, 1, 0]);
  assert.equal(today.checklist.find((c) => c.key === 'mail').done, true);
  assert.equal(today.checklist.find((c) => c.key === 'profile').done, true);
  assert.equal(today.checklist.find((c) => c.key === 'ideal').done, false);
});

test('a new program shows every open step with its place', async (t) => {
  const { sales } = await signedIn(t);
  const today = await sales.ok('GET', '/api/today');
  assert.ok(today.checklist.length >= 7 && today.checklist.every((c) => !c.done && c.href.startsWith('#/') && c.text));
  assert.deepEqual(today.decisions, []);
});

test('backups are complete, daily, limited in number and can be restored', async (t) => {
  const { app, admin, sales, clock } = await signedIn(t);
  await sales.ok('POST', '/api/companies', { name: 'In the backup' });
  assert.equal((await sales.get('/api/backups')).status, 403);
  const { name, folder } = await admin.ok('POST', '/api/backups');
  const file = path.join(folder, name);
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare('SELECT name FROM companies').get().name, 'In the backup');
  copy.close();
  assert.equal(app.backup.daily(), false);
  for (let i = 0; i < 12; i += 1) { clock.advance(DAY); await app.maintenance.run(); }
  assert.equal(app.backup.list().items.length, 10);
  assert.ok(!fs.existsSync(file));
  for (const bad of ['..%2Fclientloom.sqlite', '..%5Csecret.key', 'x']) assert.ok([401, 404].includes((await admin.get(`/api/backups/${bad}`)).status));
  const latest = app.backup.list().items[0];
  assert.equal(app.backup.read(null, latest.name).subarray(0, 15).toString(), 'SQLite format 3');
  assert.throws(() => app.backup.read(null, '../clientloom.sqlite'), { status: 404 });
  assert.equal(app.backup.renew(null).items.length, 1);
  // Restoring as described: the copy becomes the database of a data folder.
  const dataDir = tempDir();
  fs.copyFileSync(path.join(folder, app.backup.list().items[0].name), path.join(dataDir, 'clientloom.db'));
  const restored = testApp(t, { dataDir, clock });
  assert.equal(restored.companies.list({}).total, 1);
});
