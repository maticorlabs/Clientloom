import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { closeBrowser, visitor } from '../support/browser.js';
import { PASSWORD, signedIn } from '../support/helpers.js';
import { campaignSetUp } from '../support/mail.js';
import { websites } from '../support/standins.js';

after(closeBrowser);

test('sales people see only what they may do, and wrong passwords stay outside', async (t) => {
  const ctx = await campaignSetUp(t);
  const { page, problems, go, signIn, says } = await visitor(t, ctx.home, { clock: ctx.clock });
  await page.goto(ctx.home);
  await page.getByLabel('E-mail address').fill('sales@loom.example');
  await page.getByLabel('Password').fill('wrong password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.general:not(:empty)').waitFor();
  assert.equal(await page.locator('#nav').count(), 0);
  await signIn('sales@loom.example');
  await go(`#/campaigns/${ctx.campaign.id}/review`);
  await says('An administrator has to approve this campaign.');
  assert.equal(await page.getByRole('button', { name: 'Approve and start' }).count(), 0);
  await go('#/settings/mail');
  await says('Only an administrator can change these settings.');
  await go('#/schedule');
  await page.getByRole('button', { name: 'Pause all automatic work' }).click();
  await says('An administrator can continue.');
  assert.equal(await page.getByRole('button', { name: /^Continue/ }).count(), 0);
  await go('#/companies/999');
  await page.getByRole('heading', { name: 'Not found' }).waitFor();
  await page.getByRole('button', { name: 'Sign out' }).or(page.getByRole('link', { name: 'Sign out' })).click();
  await page.getByRole('button', { name: 'Sign in' }).waitFor();
  await page.goBack();
  assert.equal(await page.locator('#nav').count(), 0);
  assert.deepEqual(problems, []);
});

test('text from websites and mails never becomes part of the page', async (t) => {
  const evil = '"><img src=x onerror="window.hit=1"><script>window.hit=1</script>';
  const web = await websites(t, { 'evil.example': {
    '/': `<html><head><title>${evil.replaceAll('<', '&lt;')}</title><script type="application/ld+json">{"@type":"Organization","name":"<img src=x onerror=window.hit=1>","telephone":"javascript:window.hit=1"}</script></head><body><a href="/team">Team</a><a href="javascript:window.hit=1">Contact</a></body></html>`,
    '/team': '<h1>Team</h1><div><h3>Anna &lt;img src=x onerror=window.hit=1&gt;</h3><p>Owner</p></div><div><h3>Eva Lang</h3><p>CEO &lt;svg onload=window.hit=1&gt;</p></div>',
  } });
  const { app, url, sales } = await signedIn(t, { app: { testHosts: web.testHosts, sleep: async () => {} } });
  await sales.ok('POST', '/api/research/targets', { text: 'evil.example' });
  while (await app.research.runNext());
  const company = await sales.ok('POST', '/api/companies', { name: evil, website: 'https://other.example' });
  const contact = await sales.ok('POST', '/api/contacts', { company_id: company.id, first_name: evil.slice(0, 60), last_name: 'X', email: 'x@other.example', source_url: 'https://other.example/' });
  await sales.ok('POST', '/api/replies', { contact_id: contact.id, kind: 'reply', mood: 'interested', subject: evil, text: evil });
  const deal = await sales.ok('POST', '/api/deals', { company_id: company.id, title: evil, value_minor: 100 });
  const { page, problems, go, signIn } = await visitor(t, url);
  await signIn('sales@loom.example');
  for (const name of ['today', 'research', 'companies', 'companies/1', `companies/${company.id}`, 'contacts', `contacts/${contact.id}`, 'replies', 'pipeline', `pipeline/${deal.id}`, 'tasks', 'duplicates']) {
    await go(`#/${name}`);
    assert.equal(await page.evaluate(() => window.hit), undefined, name);
    assert.equal(await page.locator('#root img, main script, main [onerror], a[href^="javascript:"]').count(), 0, name);
  }
  assert.deepEqual(problems, []);
});

test('unsaved entries are not lost by accident, and dialogs work with the keyboard', async (t) => {
  const { url } = await signedIn(t);
  const { page, problems, go, signIn, says } = await visitor(t, url);
  await signIn('owner@loom.example');
  await go('#/settings/profile');
  await page.locator('[name=company_name]').fill('Loom Ltd');
  await page.getByRole('link', { name: 'Companies' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(await page.locator('[name=company_name]').inputValue(), 'Loom Ltd');
  assert.match(page.url(), /settings\/profile/);
  await page.getByRole('link', { name: 'Companies' }).click();
  await dialog.getByRole('button', { name: 'Leave without saving' }).click();
  await page.waitForURL(/#\/companies$/);

  await page.getByRole('button', { name: 'New company' }).first().focus();
  await page.keyboard.press('Enter');
  await dialog.getByLabel('Name', { exact: true }).fill('');
  await page.keyboard.press('Enter');
  await dialog.getByText('is required').waitFor();
  await dialog.getByLabel('Name', { exact: true }).fill('Mill & Sons');
  await page.keyboard.press('Enter');
  await says('Mill & Sons');
  assert.deepEqual(problems, []);
});

test('an ended session asks for the password again and leads back', async (t) => {
  const { app, url } = await signedIn(t);
  const { page, go, signIn } = await visitor(t, url);
  await signIn('owner@loom.example');
  await go('#/companies');
  app.db.run('DELETE FROM sessions');
  await page.getByRole('link', { name: 'Contacts' }).click();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel('E-mail address').fill('owner@loom.example');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Contacts', level: 1 }).waitFor();
});
