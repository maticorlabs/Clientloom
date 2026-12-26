import test from 'node:test';
import assert from 'node:assert/strict';
import { signedIn } from '../support/helpers.js';
import { campaignSetUp, headerOf } from '../support/mail.js';

test('texts are checked when saving, the preview shows the finished message', async (t) => {
  const { sales, url, contacts } = await campaignSetUp(t);
  const save = (steps) => sales.put(`${url}/steps`, { steps });
  assert.match((await save([{ wait_days: 0, subject: 'x', body: '{{frist_name}}' }])).data.error.message, /Unknown placeholder: \{\{frist_name\}\}/);
  assert.equal((await save([{ wait_days: 0, subject: '', body: 'x' }])).status, 400);
  assert.equal((await save([{ wait_days: 61, subject: 'x', body: 'x' }])).status, 400);
  assert.equal((await save(Array(7).fill({ wait_days: 0, subject: 'x', body: 'x' }))).status, 400);
  assert.equal((await sales.ok('GET', url)).steps.length, 2, 'nothing was saved');
  const p = await sales.ok('POST', `${url}/preview`, { contact_id: contacts[0].id, position: 1 });
  assert.deepEqual([p.to, p.subject, p.missing], ['anna@weber1.example', 'Hello Anna', []]);
  assert.match(p.text, /Mill Lane 1\nLeeds[\s\S]+https:\/\/loom\.example\/mail\/u\//);
});

test('a test message goes only to the signed-in person', async (t) => {
  const { sales, smtp, url, contacts, app } = await campaignSetUp(t);
  assert.deepEqual(await sales.ok('POST', `${url}/test`, { contact_id: contacts[0].id, position: 1 }), { to: 'sales@loom.example' });
  assert.deepEqual(smtp.messages.map((m) => m.to), ['sales@loom.example']);
  assert.equal(headerOf(smtp.messages[0].raw, 'Subject'), '[Test] Hello Anna');
  assert.equal((await sales.post(`${url}/test`, { contact_id: contacts[0].id, position: 1, to: 'x@y.example' })).status, 400);
  assert.equal(app.db.get('SELECT count(*) AS n FROM messages').n, 0);
});

test('the review names everybody who is left out and why', async (t) => {
  const { sales, admin, url, contacts } = await campaignSetUp(t);
  const add = async (company, contact) => {
    const c = await sales.ok('POST', '/api/companies', { country: 'GB', ...company });
    return (await sales.ok('POST', '/api/contacts', { company_id: c.id, first_name: 'X', last_name: 'Y', legal_basis: 'legitimate_interest', ...contact })).id;
  };
  const cases = [
    [await add({ name: 'A' }, {}), /No e-mail/], [await add({ name: 'B' }, { email: 'b@b.example', legal_basis: 'undecided' }), /No legal basis/], [await add({ name: 'C' }, { email: 'c@c.example', legal_basis: 'none' }), /must not be written/],
    [await add({ name: 'D', country: 'DE' }, { email: 'd@d.example' }), /In Germany advertising by e-mail needs consent/], [await add({ name: 'E', country: '' }, { email: 'e@e.example' }), /country of the company is not known/],
    [await add({ name: 'F' }, { email: 'f@f.example', first_name: '' }), /Nothing is known for first name/], [await add({ name: 'G' }, { email: 'anna@weber1.example' }), /same address/], [await add({ name: 'H', stage: 'not_interested' }, { email: 'h@h.example' }), /not interested/],
    [await add({ name: 'I' }, { email: 'i@blocked.example' }), /domain is on/], [await add({ name: 'J', country: 'DE' }, { email: 'j@j.example', legal_basis: 'consent', legal_note: 'Fair' }), null], [await add({ name: 'K', country: 'DE' }, { email: 'k@k.example', legal_basis: 'existing_customer' }), null],
  ];
  await sales.ok('POST', '/api/suppression', { value: 'blocked.example' });
  await sales.ok('POST', `${url}/recipients`, { contact_ids: cases.map(([id]) => id) });
  const review = await sales.ok('GET', `${url}/review`);
  for (const [id, reason] of cases) {
    const found = review.items.find((i) => i.contact_id === id).reason;
    if (reason) assert.match(found, reason); else assert.equal(found, null);
  }
  assert.deepEqual([review.ready, review.excluded, review.missing], [4, 9, []]);
  await admin.ok('POST', `${url}/approve`, { version: review.version });
  assert.equal((await sales.ok('GET', url)).recipients.excluded, 9);
  // In a second campaign the active recipients of the first one are left out.
  const second = await sales.ok('POST', `${url}/copy`);
  await sales.ok('POST', `/api/campaigns/${second.id}/recipients`, { contact_ids: [contacts[0].id] });
  assert.match((await sales.ok('GET', `/api/campaigns/${second.id}/review`)).items[0].reason, /already in the campaign "Spring"/);
});

test('nobody approves something else than what was shown; changes end the approval', async (t) => {
  const { sales, admin, url, contacts, approve } = await campaignSetUp(t);
  const { version } = await admin.ok('GET', `${url}/review`);
  assert.equal((await sales.post(`${url}/approve`, { version })).status, 403);
  await sales.ok('PATCH', `/api/contacts/${contacts[0].id}`, { email: 'other@weber1.example' });
  assert.equal((await admin.post(`${url}/approve`, { version })).status, 409);
  await approve();
  assert.equal((await sales.ok('GET', url)).approved, true);
  await sales.ok('PUT', `${url}/steps`, { steps: [{ wait_days: 0, subject: 'New', body: 'Text' }] });
  let c = await sales.ok('GET', url);
  assert.deepEqual([c.status, c.approved], ['paused', false]);
  await approve();
  const firm = await sales.ok('POST', '/api/companies', { name: 'New', country: 'GB' });
  const k = await sales.ok('POST', '/api/contacts', { company_id: firm.id, last_name: 'N', email: 'n@n.example', legal_basis: 'consent', legal_note: 'x' });
  await sales.ok('POST', `${url}/recipients`, { contact_ids: [k.id] });
  c = await sales.ok('GET', url);
  assert.deepEqual([c.status, c.approved], ['paused', false]);
  await approve();
  await sales.ok('PATCH', `/api/contacts/${k.id}`, { email: 'm@n.example' });
  assert.equal((await sales.ok('GET', `${url}/recipients`)).items.find((i) => i.contact_id === k.id).status, 'stopped');
  await sales.ok('POST', `${url}/pause`);
  assert.equal((await sales.post(`${url}/resume`)).status, 403);
  assert.equal((await admin.ok('POST', `${url}/resume`)).status, 'running');
});

test('missing settings are named and prevent the start', async (t) => {
  const { sales, admin } = await signedIn(t, { app: { allowReservedAddresses: true } });
  const c = await sales.ok('POST', '/api/campaigns', { name: 'X' });
  const review = await admin.ok('GET', `/api/campaigns/${c.id}/review`);
  assert.deepEqual(review.missing.map((m) => m.text), ['at least one message', 'the mail server', 'the sender address', 'the name of the sender', 'the name of your company', 'your postal address', 'the public https address for unsubscribing']);
  const answer = await admin.post(`/api/campaigns/${c.id}/approve`, { version: review.version });
  assert.equal(answer.status, 422);
  assert.match(answer.data.error.message, /postal address/);
  assert.equal((await admin.put('/api/settings/mail', { public_url: 'http://x.example' })).status, 400);
});

test('recipients by filter, taking out, deleting a campaign', async (t) => {
  const { app, sales, url, approve } = await campaignSetUp(t);
  const c = await sales.ok('POST', '/api/campaigns', { name: 'Second' });
  assert.deepEqual(await sales.ok('POST', `/api/campaigns/${c.id}/recipients`, { filter: { q: 'kurz', with_email: '1' } }), { added: 1, known: 0 });
  await sales.ok('DELETE', `/api/campaigns/${c.id}`);
  await approve();
  await app.sender.sendNext();
  assert.equal((await sales.del(url)).status, 409);
  const { items } = await sales.ok('GET', `${url}/recipients`);
  await sales.ok('POST', `${url}/recipients/remove`, { contact_ids: items.map((i) => i.contact_id) });
  const after = await sales.ok('GET', `${url}/recipients`);
  assert.deepEqual(after.items.map((i) => i.status), ['stopped']);
  assert.equal((await sales.ok('GET', `${url}/messages`)).items[0].status, 'sent');
});

test('do-not-contact list: adding, checking, removing with a reason', async (t) => {
  const { sales, admin, app } = await signedIn(t);
  await sales.ok('POST', '/api/suppression', { value: ' Some.One@Firm.example ', note: 'asked by phone' });
  await sales.ok('POST', '/api/suppression', { value: '@bad.example' });
  assert.equal((await sales.post('/api/suppression', { value: 'nonsense' })).status, 400);
  assert.equal((await sales.ok('GET', '/api/suppression?check=some.one@firm.example')).checked.reason, 'manual');
  assert.equal((await sales.ok('GET', '/api/suppression?check=x@mail.bad.example')).checked.reason, 'domain');
  assert.equal((await sales.ok('GET', '/api/suppression?check=x@notbad.example')).checked.reason, null);
  const { items } = await sales.ok('GET', '/api/suppression');
  assert.ok(!JSON.stringify(app.db.all('SELECT * FROM suppressions')).includes('some.one'));
  const entry = items.find((i) => i.kind === 'address');
  assert.equal((await sales.del(`/api/suppression/${entry.id}`, { reason: 'x' })).status, 403);
  assert.equal((await admin.del(`/api/suppression/${entry.id}`, { reason: '' })).status, 400);
  await admin.ok('DELETE', `/api/suppression/${entry.id}`, { reason: 'Typing mistake' });
  assert.equal(app.suppression.find('some.one@firm.example'), null);
});
