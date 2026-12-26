import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { HOUR, MINUTE } from '../../src/core/clock.js';
import { client, PASSWORD, signedIn, testApp } from '../support/helpers.js';

test('first start: only the administrator can be created, and only once', async (t) => {
  const app = testApp(t);
  const api = client(await app.start());
  assert.deepEqual((await api.get('/api/session')).data.setupRequired, true);
  assert.equal((await api.get('/api/users')).status, 401);
  const short = await api.post('/api/setup', { name: 'O', email: 'o@loom.example', password: 'short' });
  assert.equal(short.status, 400);
  assert.match(short.data.error.message, /at least 10/);
  assert.equal((await api.post('/api/setup', { name: 'O', email: 'o@loom.example', password: 'aaaaaaaaaaaa' })).status, 400);
  assert.equal((await api.post('/api/setup', { name: 'O', email: 'o@loom.example', password: PASSWORD, role: 'x' })).status, 400);
  const both = await Promise.all(['a', 'b'].map((n) => client(app.url).post('/api/setup', { name: n, email: `${n}@loom.example`, password: PASSWORD })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await api.post('/api/setup', { name: 'O', email: 'o@loom.example', password: PASSWORD })).status, 409);
  assert.equal(app.db.get('SELECT count(*) AS n FROM users').n, 1);
});

test('cookie is protected and the session needs the request token', async (t) => {
  const { app, url, admin } = await signedIn(t);
  const login = await client(url).post('/api/login', { email: 'OWNER@loom.example ', password: PASSWORD });
  assert.match(login.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.ok(!JSON.stringify(login.data).includes('password'));
  const without = await admin.call('POST', '/api/logout', {}, { 'X-CSRF-Token': 'wrong' });
  assert.equal(without.status, 403);
  assert.equal((await admin.get('/api/users')).status, 200);
  assert.equal((await admin.post('/api/logout')).status, 200);
  assert.equal((await admin.get('/api/users')).status, 401);
  assert.equal(app.db.get("SELECT count(*) AS n FROM sessions WHERE token_hash LIKE '%=%'").n, 0);
});

test('sessions end after 12 hours without use', async (t) => {
  const { admin, clock } = await signedIn(t);
  clock.advance(11 * HOUR);
  assert.equal((await admin.get('/api/users')).status, 200);
  clock.advance(11 * HOUR);
  assert.equal((await admin.get('/api/users')).status, 200);
  clock.advance(13 * HOUR);
  assert.equal((await admin.get('/api/users')).status, 401);
});

test('wrong passwords lead to a waiting time, also for unknown addresses', async (t) => {
  const { url, clock } = await signedIn(t);
  const api = client(url);
  for (const email of ['sales@loom.example', 'nobody@loom.example']) {
    for (let i = 0; i < 5; i += 1) assert.equal((await api.post('/api/login', { email, password: 'wrong password' })).status, 401);
    assert.equal((await api.post('/api/login', { email, password: PASSWORD })).status, 429);
  }
  clock.advance(MINUTE + 1);
  assert.equal((await api.post('/api/login', { email: 'sales@loom.example', password: PASSWORD })).status, 200);
});

test('a sales user is refused every administrator route', async (t) => {
  const { app, sales } = await signedIn(t);
  const routes = app.router.routes.filter((r) => r.role === 'admin');
  assert.ok(routes.length >= 6);
  for (const { method, path: pattern } of routes) {
    const answer = await sales.call(method, pattern.replace(/:\w+/g, '1'), method === 'GET' ? undefined : {});
    assert.equal(answer.status, 403, `${method} ${pattern}`);
  }
});

test('every route except the few open ones needs a sign-in', async (t) => {
  const { app, url } = await signedIn(t);
  const open = app.router.routes.filter((r) => r.role === 'open').map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(open.sort(), ['GET /api/health', 'GET /api/session', 'POST /api/login', 'POST /api/setup', 'POST /api/stop']);
  for (const { method, path: pattern, role } of app.router.routes) {
    if (role === 'open') continue;
    assert.equal((await client(url).call(method, pattern.replace(/:\w+/g, '1'), method === 'GET' ? undefined : {})).status, 401, `${method} ${pattern}`);
  }
});

test('users: locking ends the session, the last administrator stays', async (t) => {
  const { admin, sales, url } = await signedIn(t);
  const { items } = await admin.ok('GET', '/api/users');
  const owner = items.find((u) => u.role === 'admin');
  const seller = items.find((u) => u.role === 'sales');
  assert.equal((await admin.patch(`/api/users/${owner.id}`, { active: false })).status, 409);
  assert.equal((await admin.patch(`/api/users/${owner.id}`, { role: 'sales' })).status, 409);
  assert.equal((await admin.post('/api/users', { name: 'X', email: 'sales@loom.example', role: 'sales', password: PASSWORD })).status, 409);
  assert.equal((await sales.get('/api/people')).status, 200);
  await admin.ok('PATCH', `/api/users/${seller.id}`, { active: false });
  assert.equal((await sales.get('/api/people')).status, 401);
  assert.equal((await client(url).post('/api/login', { email: 'sales@loom.example', password: PASSWORD })).status, 401);
  assert.equal((await admin.patch('/api/users/999', { active: false })).status, 404);
  assert.equal((await admin.patch('/api/users/abc', { active: false })).status, 400);
});

test('changing the password ends the other sessions', async (t) => {
  const { url, sales } = await signedIn(t);
  const second = client(url);
  await second.ok('POST', '/api/login', { email: 'sales@loom.example', password: PASSWORD });
  assert.equal((await sales.post('/api/password', { old_password: 'wrong', password: 'another long one' })).status, 400);
  await sales.ok('POST', '/api/password', { old_password: PASSWORD, password: 'another long one' });
  assert.equal((await second.get('/api/people')).status, 401);
  assert.equal((await sales.get('/api/people')).status, 200);
});

test('settings: checked, stored, secrets never returned', async (t) => {
  const { app, admin } = await signedIn(t);
  const wrong = await admin.put('/api/settings/profile', { sender_email: 'nonsense', website: 'javascript:alert(1)', unknown: 1 });
  assert.deepEqual(Object.keys(wrong.data.error.fields).sort(), ['sender_email', 'unknown', 'website']);
  const saved = await admin.ok('PUT', '/api/settings/profile', { company_name: ' Loom & Söhne ', postal_address: 'Street 1\r\nTown', sender_name: 'Olivia\r\nBcc: x@y.example' });
  assert.equal(saved.value.company_name, 'Loom & Söhne');
  assert.equal(saved.value.postal_address, 'Street 1\nTown');
  assert.ok(!/[\r\n]/.test(saved.value.sender_name));
  const secret = 'S3cret-Mail-Password';
  await admin.ok('PUT', '/api/settings/mail', { host: 'smtp.firm.example', username: 'u', secrets: { smtp_password: secret } });
  const all = await admin.ok('GET', '/api/settings');
  assert.equal(all.secrets.smtp_password, true);
  const audit = await admin.ok('GET', '/api/audit');
  assert.ok(audit.items.some((e) => e.action === 'settings changed' && e.detail.secrets.includes('smtp_password')));
  assert.ok(!JSON.stringify([all, audit]).includes(secret));
  assert.ok(!fs.readFileSync(path.join(app.config.dataDir, 'logs', 'clientloom.log'), 'utf8').includes(secret));
  assert.equal(app.secrets.get('smtp_password'), secret);
  await admin.ok('PUT', '/api/settings/mail', { secrets: { smtp_password: null } });
  assert.equal(app.secrets.has('smtp_password'), false);
});

test('settings: joint rules for mail servers', async (t) => {
  const { admin } = await signedIn(t);
  const put = (body) => admin.put('/api/settings/mail', body);
  assert.match((await put({ host: 'smtp.firm.example', security: 'none' })).data.error.message, /Without encryption/);
  assert.equal((await put({ host: '127.0.0.1', security: 'none' })).status, 200);
  assert.equal((await put({ gap_min: 10, gap_max: 5 })).status, 400);
  assert.equal((await put({ public_url: 'http://firm.example' })).status, 400);
  assert.equal((await put({ host: 'a b' })).status, 400);
  assert.equal((await put({ host: 'smtp.one.example', security: 'tls', secrets: { smtp_password: 'x' } })).status, 200);
  assert.match((await put({ host: 'smtp.two.example' })).data.error.message, /Enter the password again/);
  assert.equal((await put({ host: 'smtp.two.example', secrets: { smtp_password: 'y' } })).status, 200);
  assert.equal((await admin.put('/api/settings/nothing', {})).status, 404);
  assert.equal((await admin.put('/api/settings/constructor', {})).status, 404);
  assert.equal((await admin.put('/api/settings/general', { time_zone: 'Mars/Base' })).status, 400);
  assert.equal((await admin.put('/api/settings/mail', { secrets: { brave_key: 'x' } })).status, 400);
});
