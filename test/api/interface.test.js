import test from 'node:test';
import assert from 'node:assert/strict';
import { signedIn } from '../support/helpers.js';
import { HOUR } from '../../src/core/clock.js';

test('the interface and its shared modules are served, the rest of the source is not', async (t) => {
  const { url } = await signedIn(t);
  for (const path of ['/', '/app.css', '/icon.svg', '/js/main.js', '/js/pages/index.js', '/src/core/timezone.js', '/src/core/money.js', '/src/core/clock.js']) assert.equal((await fetch(url + path)).status, 200, path);
  for (const path of ['/src/core/secrets.js', '/src/app.js', '/package.json', '/js/../../package.json', '/%2e%2e/package.json', '/src/core/', '/js/pages']) assert.equal((await fetch(url + path)).status, 404, path);
  const page = await fetch(url);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'; style-src 'self'/);
  assert.ok(!/<script(?![^>]*src=)|style=|onclick/i.test(await page.text()), 'nothing that the policy would block');
});

test('the state of the frame: pause, open replies, due tasks', async (t) => {
  const { admin, sales } = await signedIn(t);
  await sales.ok('POST', '/api/tasks', { title: 'Call', due_on: '2026-03-01' });
  await sales.ok('POST', '/api/tasks', { title: 'Later', due_on: '2026-03-20' });
  assert.deepEqual(await sales.ok('GET', '/api/state'), { paused: false, working: [], replies: 0, tasks: 1 });
  await sales.ok('POST', '/api/schedule/pause');
  assert.equal((await sales.ok('GET', '/api/state')).paused, true);
  assert.equal((await sales.post('/api/schedule/resume')).status, 403);
  await admin.ok('POST', '/api/schedule/resume');
  assert.equal((await sales.ok('GET', '/api/state')).paused, false);
});

test('questions that an open page asks by itself do not keep somebody signed in', async (t) => {
  const { sales, admin, clock } = await signedIn(t);
  for (let i = 0; i < 13; i += 1) { clock.advance(HOUR); await sales.call('GET', '/api/state', undefined, { 'X-Background': '1' }); await admin.get('/api/state'); }
  assert.equal((await sales.get('/api/state')).status, 401);
  assert.equal((await admin.get('/api/state')).status, 200);
});
