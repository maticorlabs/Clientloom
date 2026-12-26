import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, visitor } from '../support/browser.js';
import { signedIn, until } from '../support/helpers.js';
import { json, standIn } from '../support/standins.js';

after(closeBrowser);

test('sample data, pause, import and a company file by hand', async (t) => {
  const { app, url } = await signedIn(t);
  const { page, problems, go, signIn, says } = await visitor(t, url);
  const dialog = page.getByRole('dialog');
  await signIn('owner@loom.example');
  await page.getByRole('button', { name: 'Load sample data' }).click();
  await dialog.getByRole('button', { name: 'Load sample data' }).click();
  await page.getByRole('button', { name: 'Remove sample data' }).waitFor();
  await go('#/companies');
  await page.getByRole('link', { name: 'Hansen Joinery' }).waitFor();
  await go('#/today');
  await page.getByRole('button', { name: 'Remove sample data' }).click();
  await dialog.getByRole('button', { name: 'Remove sample data' }).click();
  await page.getByRole('button', { name: 'Load sample data' }).waitFor();
  assert.equal(app.db.get('SELECT count(*) AS n FROM companies').n, 0);

  await page.getByRole('button', { name: 'Pause all automatic work' }).click();
  await page.locator('.top').getByText('Paused').waitFor();
  assert.deepEqual(app.scheduler.tick(), []);
  await page.getByRole('button', { name: 'Continue the automatic work' }).click();
  await page.locator('.top').getByText('Working').waitFor();

  await go('#/import');
  await page.locator('input[type=file]').setInputFiles({ name: 'list.csv', mimeType: 'text/csv', buffer: Buffer.from('Company;Website;First name;Last name;E-mail\nMill & Sons;https://mill.example;Mia;Mill;mia@mill.example\n;;;;broken\n', 'utf8') });
  await page.getByLabel('Where does this list come from?').fill('Trade fair list');
  await page.getByRole('button', { name: 'Import 1 line' }).click();
  await go('#/contacts');
  await page.getByRole('link', { name: 'Mia Mill' }).waitFor();
  assert.deepEqual(problems, []);
});

test('chosen contacts go into a new campaign, a reply is recorded by hand', async (t) => {
  const { app, url, sales } = await signedIn(t);
  const company = await sales.ok('POST', '/api/companies', { name: 'Weber', website: 'https://weber.example' });
  for (const name of ['Anna', 'Tom']) await sales.ok('POST', '/api/contacts', { company_id: company.id, first_name: name, last_name: 'Weber', email: `${name.toLowerCase()}@weber.example`, legal_basis: 'consent', legal_note: 'Card', source_url: 'https://weber.example/team' });
  const { page, problems, go, signIn, says } = await visitor(t, url, { width: 360, height: 740 });
  const dialog = page.getByRole('dialog');
  await signIn('sales@loom.example');
  await go('#/contacts');
  await page.getByLabel('Choose Anna Weber').check();
  await page.getByLabel('Choose Tom Weber').check();
  await page.getByRole('button', { name: 'Add to a campaign' }).click();
  await dialog.getByLabel('Name of the new campaign').fill('Summer');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await page.waitForURL(/campaigns\/\d+\/recipients$/);
  await says('Summer');
  await page.getByText('tom@weber.example').waitFor();
  await page.getByLabel('Choose Tom Weber').check();
  await page.getByRole('button', { name: 'Take out the chosen people' }).click();
  await says('1 person taken out.');

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.locator('#nav').getByRole('link', { name: /^Replies/ }).click();
  await page.getByRole('button', { name: 'Record a reply' }).click();
  await dialog.getByLabel('Contact').fill('tom');
  await dialog.getByRole('button', { name: /Tom Weber/ }).click();
  await dialog.getByLabel('Kind').selectOption('unsubscribe');
  await dialog.getByLabel('Text').fill('Please stop.');
  await dialog.getByRole('button', { name: 'Record', exact: true }).click();
  await says('The reply is recorded.');
  assert.equal(app.db.get("SELECT reason FROM suppressions WHERE kind = 'address'").reason, 'unsubscribed');
  assert.deepEqual(problems, []);
});

test('a deal is moved with the mouse, and Claude only writes drafts', async (t) => {
  const answers = [{ subject: 'A thought', body: 'Hello {{first_name|there}},\n\nshall we talk?' }];
  const claude = await standIn(t, (e, res) => json(res, 200, { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(answers.shift()) }] }));
  const { app, url, admin, sales } = await signedIn(t, { app: { endpoints: { anthropic: claude.url } } });
  await admin.ok('PUT', '/api/settings/services', { secrets: { anthropic_key: 'sk-test-key' } });
  const company = await sales.ok('POST', '/api/companies', { name: 'Weber' });
  const deal = await sales.ok('POST', '/api/deals', { company_id: company.id, title: 'Booking', value_minor: 5000 });
  const campaign = await sales.ok('POST', '/api/campaigns', { name: 'Spring' });
  const { page, problems, go, signIn, says } = await visitor(t, url);
  const dialog = page.getByRole('dialog');
  await signIn('sales@loom.example');
  await go('#/pipeline');
  await page.locator('.card-deal').dragTo(page.getByRole('region', { name: 'Meeting' }));
  await page.getByRole('region', { name: 'Meeting' }).getByRole('link', { name: 'Booking' }).waitFor();
  assert.equal(app.db.get('SELECT stage FROM deals WHERE id = ?', deal.id).stage, 'meeting');
  await page.getByLabel('Stage of Booking').selectOption('lost');
  await dialog.getByRole('button', { name: 'Mark as lost' }).click();
  await dialog.getByText('is required').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // A closed dialog is hidden at once, its event follows a moment later.
  await until(async () => (await page.getByLabel('Stage of Booking').inputValue()) === 'meeting', 'the old stage after cancelling');

  await go(`#/campaigns/${campaign.id}`);
  await page.getByRole('button', { name: 'Draft by Claude' }).click();
  await dialog.getByLabel('What should the message achieve?').fill('A short call');
  await dialog.getByRole('button', { name: 'Write a draft' }).click();
  await says('The draft is in the fields. Please check it.');
  assert.equal(await page.getByLabel('Subject', { exact: true }).inputValue(), 'A thought');
  assert.equal(app.db.get('SELECT count(*) AS n FROM campaign_steps').n, 0, 'nothing is saved by itself');
  assert.deepEqual(problems, []);
});
