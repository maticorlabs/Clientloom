import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../../src/app.js';
import { fileKeyStore } from '../../src/core/keystore.js';

export function manualClock(start = '2026-03-02T09:00:00.000Z') {
  let ms = Date.parse(start);
  return { now: () => ms, set: (value) => { ms = typeof value === 'string' ? Date.parse(value) : value; }, advance: (by) => { ms += by; } };
}

const folders = [];
// Removed at the end of the process, when every database is closed.
process.on('exit', () => {
  for (const dir of folders) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still open: the system clears its temporary folder */ }
  }
});

export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clientloom-test-'));
  folders.push(dir);
  return dir;
}

export const testConfig = (dataDir) => ({ host: '127.0.0.1', port: 0, publicPort: 0, dataDir, extraHosts: [], scheduler: false });

/** An app with its own data folder, a clock that can be set and a key file instead of DPAPI. */
export function testApp(t, options = {}) {
  const dataDir = options.dataDir ?? tempDir();
  const clock = options.clock ?? manualClock();
  const app = createApp({ ...testConfig(dataDir), ...options.config }, { clock, keyStore: fileKeyStore(dataDir), fastWrites: true, passwordCost: 1024, ...options.app });
  let stopped = false;
  const stop = app.stop.bind(app);
  app.stop = async () => { if (!stopped) { stopped = true; await stop(); } };
  t.after(() => app.stop());
  return app;
}

export async function until(condition, message = 'condition', ms = 10_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await condition();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited too long for: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A small client that keeps the cookie and the request token like the interface does. */
export function client(url) {
  let cookie = '';
  let csrf = '';
  const call = async (method, path, body, headers = {}) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: { ...(cookie && { Cookie: cookie }), ...(method !== 'GET' && csrf && { 'X-CSRF-Token': csrf }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await response.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, data, headers: response.headers };
  };
  const api = {
    call,
    get: (path) => call('GET', path),
    post: (path, body = {}) => call('POST', path, body),
    put: (path, body) => call('PUT', path, body),
    patch: (path, body) => call('PATCH', path, body),
    del: (path, body) => call('DELETE', path, body),
    /** Like call, but a status of 400 or more is a failure of the test. */
    async ok(method, path, body) {
      const answer = await call(method, path, body);
      if (answer.status >= 400) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.data)}`);
      return answer.data;
    },
    async refresh() {
      const { data } = await call('GET', '/api/session');
      csrf = data.csrf ?? '';
      return data;
    },
    get cookie() { return cookie; },
    get csrf() { return csrf; },
  };
  return api;
}

export const PASSWORD = 'correct horse 7';

/** Starts an app with an administrator and a sales user, both signed in. */
export async function signedIn(t, options) {
  const app = testApp(t, options);
  const url = await app.start();
  const admin = client(url);
  await admin.ok('POST', '/api/setup', { name: 'Olivia Owner', email: 'owner@loom.example', password: PASSWORD });
  await admin.refresh();
  await admin.ok('POST', '/api/users', { name: 'Sam Sales', email: 'sales@loom.example', role: 'sales', password: PASSWORD });
  const sales = client(url);
  await sales.ok('POST', '/api/login', { email: 'sales@loom.example', password: PASSWORD });
  await sales.refresh();
  return { app, url, admin, sales, clock: app.clock };
}
