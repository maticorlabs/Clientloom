import test from 'node:test';
import assert from 'node:assert/strict';
import { signedIn } from '../support/helpers.js';

test('5,000 companies and 10,000 contacts: lists, search, figures and review stay fast', async (t) => {
  const { app, sales, admin } = await signedIn(t);
  const { db } = app;
  await admin.ok('POST', '/api/sample');
  const columnsOf = (table) => db.all(`SELECT name FROM pragma_table_info('${table}')`).map((c) => c.name).filter((c) => c !== 'id');
  /** Copies one sample record many times, with its own name, address and time. */
  const multiply = (table, from, count, changes) => {
    const columns = columnsOf(table);
    db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count}) INSERT INTO ${table} (${columns.join(', ')}) SELECT ${columns.map((c) => changes[c] ?? `x.${c}`).join(', ')} FROM n, ${table} x WHERE x.id = ${from}`);
  };
  const first = db.get('SELECT max(id) AS id FROM companies').id;
  const cities = "CASE i % 4 WHEN 0 THEN 'Leeds' WHEN 1 THEN 'York' WHEN 2 THEN 'Hull' ELSE 'Bath' END";
  const has = (table, map) => Object.fromEntries(Object.entries(map).filter(([c]) => columnsOf(table).includes(c)));
  db.tx(() => {
    multiply('companies', 1, 5000, has('companies', { name: "'Firm ' || i", name_key: "'firm ' || i", website: "'https://firm' || i || '.example'", domain: "'firm' || i || '.example'", city: cities, score: 'i % 100', is_sample: '0' }));
    multiply('contacts', 1, 10_000, has('contacts', { company_id: `${first} + 1 + (i % 5000)`, first_name: "'Person'", last_name: "'Number' || i", name_key: "'person number' || i", email: "'p' || i || '@firm' || (i % 5000 + 1) || '.example'", email_key: "'p' || i || '@firm' || (i % 5000 + 1) || '.example'", source_url: "'https://firm.example/'", legal_basis: "'legitimate_interest'", is_sample: '0' }));
  });
  assert.ok(db.get('SELECT count(*) AS n FROM companies').n > 5000 && db.get('SELECT count(*) AS n FROM contacts').n > 10_000);
  const campaign = await sales.ok('POST', '/api/campaigns', { name: 'Many' });
  const slow = [];
  const timed = async (name, limit, method, path, body) => {
    const start = performance.now();
    const answer = await sales.ok(method, path, body);
    const took = performance.now() - start;
    if (took > limit) slow.push(`${name}: ${Math.round(took)} ms`);
    return answer;
  };
  const list = await timed('companies', 500, 'GET', '/api/companies');
  assert.ok(list.total > 5000 && list.items.length <= 50);
  assert.equal((await timed('search', 500, 'GET', '/api/companies?q=firm%204999')).items[0].name, 'Firm 4999');
  await timed('last page', 500, 'GET', '/api/companies?page=100&min_score=10');
  assert.ok((await timed('contacts', 500, 'GET', '/api/contacts')).total > 10_000);
  assert.equal((await timed('search contacts', 500, 'GET', '/api/contacts?q=number9876')).items.length, 1);
  await timed('today', 500, 'GET', '/api/today');
  await timed('figures', 500, 'GET', '/api/figures?from=2026-01-01&to=2026-12-31');
  await timed('state', 500, 'GET', '/api/state');
  await timed('duplicates', 2000, 'GET', '/api/duplicates');
  const added = await timed('add 1,000 recipients', 5000, 'POST', `/api/campaigns/${campaign.id}/recipients`, { filter: { q: 'number1', with_email: '1' } });
  assert.ok(added.added > 1000);
  assert.ok((await timed('review', 5000, 'GET', `/api/campaigns/${campaign.id}/review`)).items.length > 1000);
  assert.deepEqual(slow, []);
});
