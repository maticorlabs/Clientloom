import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR } from '../../src/core/clock.js';
import { signedIn } from '../support/helpers.js';

async function withDeal(t, more = {}) {
  const ctx = await signedIn(t);
  const firm = await ctx.sales.ok('POST', '/api/companies', { name: 'Weber & Co', address: 'Domstraße 5, 50667 Köln', country: 'DE' });
  const deal = await ctx.sales.ok('POST', '/api/deals', { title: 'Website', company_id: firm.id, value_minor: 250000, ...more });
  return { ...ctx, firm, deal };
}

test('a deal moves through the stages with history, reason and date', async (t) => {
  const { sales, firm, deal, clock } = await withDeal(t);
  assert.deepEqual([deal.stage, deal.currency, deal.owner_name], ['new', 'EUR', 'Sam Sales']);
  const move = (body) => sales.post(`/api/deals/${deal.id}/stage`, body);
  assert.equal((await move({ stage: 'meeting' })).status, 200);
  assert.equal((await move({ stage: 'gone' })).status, 400);
  const lost = await move({ stage: 'lost' });
  assert.equal(lost.status, 400);
  assert.ok(lost.data.error.fields.reason);
  clock.advance(5 * HOUR);
  const closed = (await move({ stage: 'lost', reason: 'Too expensive' })).data;
  assert.deepEqual([closed.closed_reason, closed.closed_at], ['Too expensive', '2026-03-02T14:00:00.000Z']);
  const open = (await move({ stage: 'negotiation' })).data;
  assert.deepEqual([open.closed_reason, open.closed_at], ['', null]);
  await move({ stage: 'negotiation' });
  const won = (await move({ stage: 'won' })).data;
  assert.deepEqual(won.history.map((h) => h.to_stage), ['won', 'negotiation', 'lost', 'meeting', 'new']);
  assert.equal((await sales.ok('GET', `/api/companies/${firm.id}`)).stage, 'customer');
  const board = await sales.ok('GET', '/api/deals');
  assert.deepEqual(board.stages.find((s) => s.stage === 'won').sums, [{ currency: 'EUR', value_minor: 250000 }]);
  assert.equal(board.stages.find((s) => s.stage === 'new').count, 0);
});

test('a deal keeps its references right', async (t) => {
  const { sales, deal } = await withDeal(t);
  const other = await sales.ok('POST', '/api/companies', { name: 'Other' });
  const stranger = await sales.ok('POST', '/api/contacts', { company_id: other.id, last_name: 'X' });
  assert.equal((await sales.patch(`/api/deals/${deal.id}`, { contact_id: stranger.id })).status, 400);
  assert.equal((await sales.post('/api/deals', { title: 'X', company_id: 99 })).status, 404);
  assert.equal((await sales.post('/api/deals', { title: 'X', company_id: other.id, stage: 'won' })).status, 400);
  assert.equal((await sales.patch(`/api/deals/${deal.id}`, { value_minor: 1.5 })).status, 400);
  assert.equal((await sales.patch(`/api/deals/${deal.id}`, { stage: 'won' })).status, 400, 'the stage has its own way');
  assert.equal((await sales.ok('PATCH', `/api/deals/${deal.id}`, { next_step: 'Call', next_step_on: '2026-03-05' })).next_step_on, '2026-03-05');
  await sales.ok('DELETE', `/api/deals/${deal.id}`);
  assert.equal((await sales.get(`/api/deals/${deal.id}`)).status, 404);
});

test('proposals: numbers, dates, exact amounts, fixed after sending', async (t) => {
  const { sales, admin, deal, clock } = await withDeal(t);
  await admin.ok('PUT', '/api/settings/general', { tax_bp: 1900, proposal_days: 14, time_zone: 'Europe/Berlin' });
  const first = await sales.ok('POST', `/api/deals/${deal.id}/proposals`);
  assert.deepEqual([first.number, first.issued_on, first.valid_until, first.net, first.tax, first.total], ['2026-0001', '2026-03-02', '2026-03-16', 250000, 47500, 297500]);
  assert.equal(first.recipient, 'Weber & Co\nDomstraße 5\n50667 Köln\nGermany');
  const changed = await sales.ok('PATCH', `/api/proposals/${first.id}`, { items: [{ text: 'Work', quantity_milli: 2500, price_minor: 8999, tax_bp: 1900 }, { text: 'Discount', quantity_milli: 1000, price_minor: -1000, tax_bp: 1900 }] });
  assert.deepEqual([changed.items[0].total_minor, changed.net, changed.tax, changed.total], [22498, 21498, 4085, 25583]);
  for (const bad of [{ items: [] }, { items: [{ text: 'x', quantity_milli: 0, price_minor: 1, tax_bp: 0 }] }, { items: [{ text: 'x', quantity_milli: 1000, price_minor: -1, tax_bp: 0 }] }, { valid_until: '2026-03-01' }, { number: '1' }]) assert.equal((await sales.patch(`/api/proposals/${first.id}`, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await sales.post(`/api/proposals/${first.id}/status`, { status: 'accepted' })).status, 409);
  await sales.ok('POST', `/api/proposals/${first.id}/status`, { status: 'sent' });
  assert.equal((await sales.ok('GET', `/api/deals/${deal.id}`)).stage, 'proposal');
  assert.equal((await sales.patch(`/api/proposals/${first.id}`, { intro: 'x' })).status, 409);
  const copy = await sales.ok('POST', `/api/proposals/${first.id}/copy`);
  assert.deepEqual([copy.number, copy.status, copy.total], ['2026-0002', 'draft', 25583]);
  assert.equal((await sales.del(`/api/deals/${deal.id}`)).status, 409);
  assert.equal((await sales.patch(`/api/deals/${deal.id}`, { currency: 'USD' })).status, 409);
  clock.set('2026-12-31T23:30:00.000Z');
  await sales.ok('POST', '/api/login', { email: 'sales@loom.example', password: 'correct horse 7' });
  await sales.refresh();
  assert.equal((await sales.ok('GET', `/api/proposals/${first.id}`)).expired, true);
  assert.equal((await sales.ok('POST', `/api/deals/${deal.id}/proposals`)).number, '2027-0001', 'already the new year in Berlin');
});

test('the print view contains everything and escapes it', async (t) => {
  const { sales, admin, deal, url } = await withDeal(t);
  await admin.ok('PUT', '/api/settings/profile', { company_name: 'Loom <b>Ltd</b>', postal_address: 'Mill Lane 1\nLeeds' });
  const p = await sales.ok('POST', `/api/deals/${deal.id}/proposals`, { recipient: '<img src=x onerror=alert(1)>', intro: 'Line 1\nLine 2' });
  const { data, headers } = await sales.get(`/print/proposals/${p.id}`);
  assert.match(headers.get('content-security-policy'), /script-src 'self'/);
  assert.ok(!data.includes('<img') && !data.includes('<b>Ltd'));
  for (const part of ['Loom &lt;b&gt;Ltd', 'Mill Lane 1<br>Leeds', '&lt;img src=x', p.number, '2 March 2026', '1 April 2026', 'Line 1<br>Line 2', '€2,500.00', 'Website']) assert.ok(data.includes(part), part);
  assert.equal((await fetch(`${url}/print/proposals/${p.id}`)).status, 401);
});
