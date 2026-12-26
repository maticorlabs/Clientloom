import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR } from '../../src/core/clock.js';
import { parseCsv } from '../../src/core/csv.js';
import { signedIn } from '../support/helpers.js';

const company = (api, name, more = {}) => api.ok('POST', '/api/companies', { name, ...more });

test('companies: create, refuse the same website, change, find, delete', async (t) => {
  const { sales, admin } = await signedIn(t);
  const first = await company(sales, 'Weber Dental GmbH', { website: 'www.weber-dental.example/start', city: 'Köln', country: 'Deutschland', tags: ['Dentist', 'dentist', 'VIP'] });
  assert.equal(first.domain, 'weber-dental.example');
  assert.equal(first.country, 'DE');
  assert.deepEqual(first.tags, ['Dentist', 'VIP']);
  const again = await sales.post('/api/companies', { name: 'Other', website: 'https://weber-dental.example' });
  assert.equal(again.status, 409);
  assert.equal(again.data.error.details.company_id, first.id);
  assert.equal((await sales.post('/api/companies', { name: 'X', country: 'Atlantis' })).status, 400);
  assert.equal((await sales.post('/api/companies', { name: '' })).status, 400);
  await company(sales, '100% Percent_Ltd');
  for (const [q, n] of [['weber', 1], ['köln', 1], ['vip', 1], ['weber köln', 1], ['weber hamburg', 0], ['%', 1], ['_', 1], ["' OR 1=1 --", 0]]) assert.equal((await sales.ok('GET', `/api/companies?q=${encodeURIComponent(q)}`)).total, n, q);
  const changed = await sales.ok('PATCH', `/api/companies/${first.id}`, { website: '', stage: 'customer', tags: [] });
  assert.equal(changed.domain, null);
  assert.deepEqual((await sales.ok('GET', '/api/tags')).items, []);
  await sales.ok('DELETE', `/api/companies/${first.id}`);
  assert.equal((await sales.get(`/api/companies/${first.id}`)).status, 404);
  assert.ok(!JSON.stringify(await admin.ok('GET', '/api/audit')).includes('Weber'));
});

test('contacts: level from role, own choice stays, legal basis, duplicates', async (t) => {
  const { sales } = await signedIn(t);
  const firm = await company(sales, 'Firm');
  const add = (body) => sales.post('/api/contacts', { company_id: firm.id, ...body });
  const boss = (await add({ first_name: 'Anna', last_name: "O'Neil", role: 'CEO', email: 'Anna@Firm.example' })).data;
  assert.equal(boss.level, 'leader');
  assert.equal(boss.legal_basis, 'undecided');
  assert.equal(boss.source, 'manual');
  assert.equal((await sales.ok('PATCH', `/api/contacts/${boss.id}`, { role: 'Head of Purchasing' })).level, 'manager');
  await sales.ok('PATCH', `/api/contacts/${boss.id}`, { level: 'other' });
  assert.equal((await sales.ok('PATCH', `/api/contacts/${boss.id}`, { role: 'Owner' })).level, 'other');
  assert.equal((await add({ email: 'anna@firm.example' })).status, 409);
  assert.equal((await add({ email: 'broken@' })).status, 400);
  assert.equal((await add({ role: 'CEO' })).status, 400);
  assert.equal((await add({ last_name: 'X', company_id: 999 })).status, 404);
  assert.match((await sales.patch(`/api/contacts/${boss.id}`, { legal_basis: 'consent' })).data.error.message, /when and how/);
  const second = (await add({ last_name: 'Li 李', email: 'li@firm.example' })).data;
  const set = await sales.ok('POST', '/api/contacts/legal', { ids: [boss.id, second.id], legal_basis: 'consent', legal_note: 'Trade fair 2026' });
  assert.equal(set.changed, 2);
  assert.equal((await sales.ok('GET', '/api/contacts?legal_basis=consent')).total, 2);
  assert.equal((await sales.ok('GET', `/api/contacts?q=${encodeURIComponent('李')}`)).total, 1);
});

test('a changed ideal customer renews the scores', async (t) => {
  const { sales, admin } = await signedIn(t);
  const firm = await company(sales, 'Firm', { industry: 'Bakery', city: 'Lyon' });
  assert.equal(firm.score, 0);
  await admin.ok('PUT', '/api/settings/ideal', { industries: ['bakery'], places: ['Lyon'] });
  const after = await sales.ok('GET', `/api/companies/${firm.id}`);
  assert.equal(after.score, 50);
  assert.equal(after.score_reasons.reduce((n, r) => n + r.points, 0), 50);
});

test('duplicates are listed, can be kept apart, and merging loses nothing', async (t) => {
  const { app, sales } = await signedIn(t);
  const a = await company(sales, 'Müller & Söhne GmbH', { website: 'mueller.example', tags: ['one'] });
  const b = await company(sales, 'Muller & Sohne', { city: 'Bonn', phone: '+49 228 1234567', tags: ['two'], stage: 'replied' });
  const c = await company(sales, 'Quite Different', { phone: '0049 (228) 123 45 67' });
  const pairs = (await sales.ok('GET', '/api/duplicates')).items;
  assert.ok(pairs.some((p) => p.reason === 'Same name' && p.companies.map((x) => x.id).join() === `${a.id},${b.id}`));
  assert.ok(pairs.every((p) => !p.companies.some((x) => x.id === c.id)) || pairs.length === 2);
  const keep = await sales.ok('POST', '/api/contacts', { company_id: a.id, last_name: 'Weber', email: 'w@mueller.example' });
  const drop = await sales.ok('POST', '/api/contacts', { company_id: b.id, first_name: 'Eva', last_name: 'Weber', email: 'w@mueller.example', role: 'CEO', legal_basis: 'none' });
  await sales.ok('POST', '/api/contacts', { company_id: b.id, last_name: 'Other' });
  await sales.ok('POST', '/api/notes', { contact_id: drop.id, text: 'Met <b>her</b>' });
  await sales.ok('POST', '/api/tasks', { title: 'Call', company_id: b.id });
  app.db.run("INSERT INTO facts (company_id, contact_id, kind, value, source_url, found_at, confidence) VALUES (?, ?, 'email', 'w@mueller.example', 'https://x.example', '', 'high')", b.id, drop.id);
  app.db.run("INSERT INTO deals (company_id, title, currency, created_at, updated_at) VALUES (?, 'Deal', 'EUR', '', '')", b.id);
  const merged = await sales.ok('POST', '/api/duplicates/merge', { keep: a.id, remove: b.id });
  assert.deepEqual(merged.tags, ['one', 'two']);
  assert.equal(merged.city, 'Bonn');
  assert.equal(merged.stage, 'replied');
  assert.equal(merged.contacts.length, 2);
  const weber = merged.contacts.find((x) => x.id === keep.id);
  assert.equal(weber.first_name, 'Eva');
  assert.equal(weber.legal_basis, 'none', 'an objection must survive');
  assert.equal(merged.facts[0].contact_id, keep.id);
  assert.equal(merged.tasks.length, 1);
  assert.ok(merged.notes.some((n) => n.text === 'Met <b>her</b>' && n.contact_id === keep.id));
  assert.equal(app.db.get('SELECT count(*) AS n FROM deals WHERE company_id = ?', a.id).n, 1);
  assert.equal((await sales.get(`/api/companies/${b.id}`)).status, 404);
  const d = await company(sales, 'Mueller Sohne');
  const e = await company(sales, 'Mueller Sohne Ltd');
  await sales.ok('POST', '/api/duplicates/distinct', { a: e.id, b: d.id });
  assert.ok(!(await sales.ok('GET', '/api/duplicates')).items.some((p) => p.companies.every((x) => [d.id, e.id].includes(x.id))));
  assert.equal((await sales.post('/api/duplicates/merge', { keep: a.id, remove: a.id })).status, 400);
});

test('tasks: due today, overdue tomorrow, references must match', async (t) => {
  const { sales, admin, clock } = await signedIn(t);
  await admin.ok('PUT', '/api/settings/general', { time_zone: 'Europe/Berlin' });
  const firm = await company(sales, 'Firm');
  const other = await company(sales, 'Other');
  const person = await sales.ok('POST', '/api/contacts', { company_id: other.id, last_name: 'P' });
  const task = await sales.ok('POST', '/api/tasks', { title: 'Call', due_on: '2026-03-02', company_id: firm.id });
  assert.equal((await sales.ok('GET', '/api/tasks?view=today')).total, 1);
  clock.advance(11 * HOUR);
  await sales.get('/api/tasks');
  clock.advance(5 * HOUR);
  assert.equal((await sales.ok('GET', '/api/tasks?view=overdue')).items[0].overdue, true);
  assert.ok((await sales.ok('PATCH', `/api/tasks/${task.id}`, { done: true })).done_at);
  assert.equal((await sales.ok('GET', '/api/tasks?view=due')).total, 0);
  assert.equal((await sales.ok('GET', '/api/tasks?view=done')).total, 1);
  assert.equal((await sales.post('/api/tasks', { title: 'X', company_id: firm.id, contact_id: person.id })).status, 400);
  assert.equal((await sales.post('/api/tasks', { title: 'X', due_on: '2026-02-30' })).status, 400);
  assert.equal((await sales.ok('POST', '/api/tasks', { title: 'X', contact_id: person.id })).company_id, other.id);
});

test('import: preview stores nothing, good lines are stored, bad ones listed', async (t) => {
  const { app, sales } = await signedIn(t);
  await company(sales, 'Known', { website: 'known.example' });
  const text = '\uFEFFFirma;Webseite;Ansprechpartner;E-Mail;Position;Land\r\n'
    + 'Neu GmbH;neu.example;Eva Maria Weber;eva@neu.example;Geschäftsführerin;Deutschland\r\n'
    + 'Known again;www.known.example;"Li, Wei";li@known.example;Buyer;\r\n'
    + 'Broken;;Someone;not-an-address;;\r\n'
    + ';;;only@firma.example;;\r\n'
    + ';;;private@gmail.com;;\r\n'
    + 'Neu GmbH;neu.example;Tom Kurz;tom@neu.example;;Atlantis\r\n'
    + "'=Formula Ltd;;;;;\r\n";
  const preview = await sales.ok('POST', '/api/import/preview', { text });
  assert.deepEqual(preview.mapping, { company_name: 0, website: 1, full_name: 2, email: 3, role: 4, country: 5 });
  assert.equal(preview.valid, 4);
  assert.deepEqual(preview.errors.map((e) => e.line), [4, 6, 7]);
  assert.equal(app.db.get('SELECT count(*) AS n FROM companies').n, 1);
  assert.equal((await sales.post('/api/import', { text, mapping: preview.mapping })).status, 400, 'origin of the list is required');
  const result = await sales.ok('POST', '/api/import', { text, mapping: preview.mapping, source: 'Trade fair list', legal_basis: 'legitimate_interest' });
  assert.deepEqual([result.companies_created, result.companies_known, result.contacts_created, result.error_count], [3, 1, 3, 3]);
  const eva = (await sales.ok('GET', '/api/contacts?q=eva')).items[0];
  assert.deepEqual([eva.first_name, eva.last_name, eva.level, eva.source, eva.legal_basis], ['Eva Maria', 'Weber', 'leader', 'import: Trade fair list', 'legitimate_interest']);
  assert.equal((await sales.ok('GET', '/api/contacts?q=wei')).items[0].last_name, 'Li');
  assert.equal(app.db.get("SELECT count(*) AS n FROM companies WHERE name = '=Formula Ltd'").n, 1);
  const second = await sales.ok('POST', '/api/import', { text, mapping: preview.mapping, source: 'again' });
  assert.deepEqual([second.companies_created, second.contacts_created], [0, 0]);
  assert.equal((await sales.post('/api/import/preview', { text: 'only one line' })).status, 400);
  assert.equal((await sales.post('/api/import', { text, mapping: { company_name: 99 }, source: 'x' })).status, 400);
});

test('export: formulas are neutralised and the file can be imported again', async (t) => {
  const { sales } = await signedIn(t);
  const firm = await company(sales, '=cmd|calc', { phone: '+49 30 123', city: 'München', website: 'x.example' });
  await sales.ok('POST', '/api/contacts', { company_id: firm.id, last_name: '@SUM(A1)', email: 'a@x.example' });
  const { data, headers } = await sales.get('/api/export/contacts');
  assert.match(headers.get('content-disposition'), /attachment/);
  const cells = parseCsv(data)[1].cells;
  assert.equal(cells[0], "'=cmd|calc");
  assert.equal(cells[4], "'@SUM(A1)");
  const preview = await sales.ok('POST', '/api/import/preview', { text: data });
  assert.equal(preview.sample[0].company.name, '=cmd|calc');
  assert.equal(preview.sample[0].contact.last_name, '@SUM(A1)');
  assert.ok((await sales.get('/api/export/companies')).data.includes("'+49 30 123"));
  assert.equal((await sales.get('/api/export/users')).status, 404);
});

test('notes: only own ones can be deleted by sales, system entries by nobody', async (t) => {
  const { app, sales, admin } = await signedIn(t);
  const firm = await company(sales, 'Firm');
  const mine = await admin.ok('POST', '/api/notes', { company_id: firm.id, text: 'x', kind: 'call' });
  assert.equal((await sales.del(`/api/notes/${mine.id}`)).status, 403);
  assert.equal((await admin.del(`/api/notes/${mine.id}`)).status, 200);
  app.companies.systemNote(firm.id, 'y');
  const system = app.db.get("SELECT id FROM notes WHERE kind = 'system'");
  assert.equal((await admin.del(`/api/notes/${system.id}`)).status, 403);
  assert.equal((await sales.post('/api/notes', { text: 'nowhere' })).status, 400);
});
