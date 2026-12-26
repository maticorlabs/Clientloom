import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { browser, closeBrowser, faults, visitor } from '../support/browser.js';
import { signedIn } from '../support/helpers.js';

after(closeBrowser);

const PAGES = ['today', 'tasks', 'research', 'research/search', 'companies', 'companies/1', 'contacts', 'contacts/1', 'import', 'duplicates', 'campaigns', 'campaigns/1', 'campaigns/1/recipients', 'campaigns/1/review', 'campaigns/1/messages', 'replies', 'pipeline', 'pipeline/1', 'proposals/1', 'content', 'content/ideas', 'content/new', 'content/1', 'figures?sample=1', 'do-not-contact', 'do-not-contact/requests', 'schedule', 'settings/profile', 'settings/ideal', 'settings/general', 'settings/mail', 'settings/mailbox', 'settings/networks', 'settings/research', 'settings/services', 'settings/users', 'settings/backup', 'settings/log', 'settings/account', 'help'];

for (const [width, theme] of [[360, 'light'], [800, 'dark'], [1920, 'light']]) {
  test(`every page is complete, readable and fits at ${width} px in ${theme}`, async (t) => {
    const { url, admin } = await signedIn(t);
    await admin.ok('POST', '/api/sample');

    const { page, problems, go, signIn } = await visitor(t, url, { width, theme });
    await signIn('owner@loom.example');
    const found = [];
    for (const name of PAGES) {
      await go(`#/${name}`);
      const title = await page.title();
      if (/does not exist|There is no page|Something went wrong/.test(await page.locator('#main').innerText())) found.push(`${name}: missing`);
      if (!title.includes('Clientloom')) found.push(`${name}: title "${title}"`);
      found.push(...(await page.evaluate(faults)).map((f) => `${name}: ${f}`));
    }
    assert.deepEqual(found, []);
    assert.deepEqual(problems, []);
  });
}

test('the check of the pages finds faults', async (t) => {
  const context = await (await browser()).newContext({ viewport: { width: 360, height: 700 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.setContent('<h1>One</h1><h1>Two</h1><p style="color:#aaa;background:#fff">pale</p><button></button><button style="height:12px;padding:0;font-size:8px">tiny</button><i id="a"></i><i id="a"></i><div style="width:900px">wide</div>');
  const found = (await page.evaluate(faults)).join('\n');
  for (const part of ['wider than the window', 'no name', 'id twice: a', 'not exactly one main heading', 'too small to touch: tiny', 'contrast 2.32: pale']) assert.ok(found.includes(part), `${part} in ${found}`);
});
