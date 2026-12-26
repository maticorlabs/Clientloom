import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from '../../src/app.js';
import { PROGRAM_ROOT } from '../../src/config.js';
import { dpapiKeyStore, fileKeyStore, KeyUnreadable } from '../../src/core/keystore.js';
import { createSecrets } from '../../src/core/secrets.js';
import { AlreadyRunning, migrate, openDatabase, schemaVersion } from '../../src/db/database.js';
import { migrations } from '../../src/db/migrations.js';
import { manualClock, tempDir, testApp, testConfig, until } from '../support/helpers.js';

const silent = { info() {}, warn() {}, error() {} };

test('migrations: new file, second start, copy before a change, newer data refused', (t) => {
  const dir = tempDir();
  openDatabase(dir).close();
  assert.equal(fs.existsSync(path.join(dir, 'backups')), false);
  const more = [...migrations, 'CREATE TABLE extra (id INTEGER PRIMARY KEY) STRICT;'];
  const db = openDatabase(dir, { migrations: more });
  assert.equal(schemaVersion(db), migrations.length + 1);
  assert.equal(fs.readdirSync(path.join(dir, 'backups')).length, 1);
  db.close();
  assert.throws(() => openDatabase(dir), /newer version/);
});

test('a failing migration changes nothing', (t) => {
  const db = openDatabase(tempDir());
  t.after(() => db.close());
  assert.throws(() => migrate(db, { migrations: [...migrations, 'CREATE TABLE half (id INTEGER) STRICT; CREATE TABLE half (id INTEGER) STRICT;'] }));
  assert.equal(schemaVersion(db), migrations.length);
  assert.equal(db.get("SELECT count(*) AS n FROM sqlite_master WHERE name = 'half'").n, 0);
});

test('transactions roll back, also nested ones', (t) => {
  const db = openDatabase(tempDir());
  t.after(() => db.close());
  const add = (name) => db.run('INSERT INTO tags (name) VALUES (?)', name);
  db.tx(() => {
    add('one');
    assert.throws(() => db.tx(() => { add('two'); throw new Error('stop'); }), /stop/);
    add('three');
  });
  assert.throws(() => db.tx(() => { add('four'); throw new Error('stop'); }), /stop/);
  assert.throws(() => db.tx(async () => add('five')), /must not wait/);
  assert.deepEqual(db.all('SELECT name FROM tags ORDER BY id').map((r) => r.name), ['one', 'three']);
});

test('secrets are encrypted, bound to their name and readable after a restart', (t) => {
  const dir = tempDir();
  const db = openDatabase(dir);
  t.after(() => db.close());
  const make = () => createSecrets({ db, keyStore: fileKeyStore(dir), clock: manualClock(), log: silent });
  const secrets = make();
  secrets.set('smtp_password', 'pässwörd 1');
  assert.equal(make().get('smtp_password'), 'pässwörd 1');
  assert.equal(secrets.get('brave_key'), null);
  assert.throws(() => secrets.set('other', 'x'), /Unknown secret/);
  const row = db.get("SELECT ciphertext FROM secrets WHERE name = 'smtp_password'");
  assert.ok(!row.ciphertext.includes('pässwörd'));
  db.run("INSERT INTO secrets VALUES ('brave_key', ?, '')", row.ciphertext);
  assert.throws(() => secrets.get('brave_key'), 'a value copied to another name must not decrypt');
});

test('a key of another PC removes only the stored secrets', (t) => {
  const dir = tempDir();
  const db = openDatabase(dir);
  t.after(() => db.close());
  createSecrets({ db, keyStore: fileKeyStore(dir), clock: manualClock(), log: silent }).set('brave_key', 'x');
  let reset = false;
  const foreign = { kind: 'dpapi', load() { if (!reset) throw new KeyUnreadable('f'); return Buffer.alloc(32, 1); }, reset() { reset = true; } };
  const secrets = createSecrets({ db, keyStore: foreign, clock: manualClock(), log: silent });
  assert.equal(secrets.wasReset, true);
  assert.equal(secrets.has('brave_key'), false);
});

test('Windows protects the main key', { skip: process.platform !== 'win32' }, (t) => {
  const dir = tempDir();
  const key = dpapiKeyStore(dir).load();
  assert.equal(key.length, 32);
  assert.ok(!fs.readFileSync(path.join(dir, 'secret.dpapi'), 'utf8').includes(key.toString('base64')));
  assert.deepEqual(dpapiKeyStore(dir).load(), key);
  fs.writeFileSync(path.join(dir, 'secret.dpapi'), Buffer.from('not a key').toString('base64'));
  assert.throws(() => dpapiKeyStore(dir).load(), KeyUnreadable);
});

function raw(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('web server: health, headers, foreign host, foreign origin, unknown paths, body limits', async (t) => {
  const app = testApp(t);
  const url = await app.start();
  const health = await raw(`${url}/api/health`);
  assert.equal(JSON.parse(health.text).status, 'ok');
  assert.match(health.headers['content-security-policy'], /script-src 'self'/);
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.equal((await raw(`${url}/api/health`, { headers: { Host: 'attacker.example' } })).status, 403);
  assert.equal((await raw(`${url}/api/stop`, { method: 'POST', headers: { Origin: 'https://attacker.example' } })).status, 403);
  assert.equal((await raw(`${url}/api/stop`, { method: 'POST', headers: { Origin: 'null' } })).status, 403);
  assert.equal((await raw(`${url}/api/nothing`)).status, 404);
  assert.equal((await raw(`${url}/api/health`, { method: 'DELETE' })).status, 405);
  for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%5cpackage.json', '/js/../../src/app.js']) assert.equal((await raw(`${url}${path}`)).status, 404, path);
  const page = await raw(`${url}/`);
  assert.match(page.text, /<title>Clientloom/);
  assert.equal((await raw(`${url}/`, { headers: { 'If-None-Match': page.headers.etag } })).status, 304);
  app.router.add('POST', '/api/echo', 'open', ({ body }) => body);
  app.router.add('GET', '/api/bug', 'open', () => { throw new Error('inner detail with password'); });
  const json = { 'Content-Type': 'application/json' };
  assert.equal((await raw(`${url}/api/echo`, { method: 'POST', headers: json, body: '{"a":1}' })).text, '{"a":1}');
  assert.equal((await raw(`${url}/api/echo`, { method: 'POST', headers: json, body: '{bad' })).status, 400);
  assert.equal((await raw(`${url}/api/echo`, { method: 'POST', headers: json, body: '[1]' })).status, 400);
  assert.equal((await raw(`${url}/api/echo`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{"a":1}' })).status, 415);
  assert.equal((await raw(`${url}/api/echo`, { method: 'POST', headers: json, body: JSON.stringify({ a: 'x'.repeat(300_000) }) })).status, 413);
  const bug = await raw(`${url}/api/bug`);
  assert.equal(bug.status, 500);
  assert.ok(!bug.text.includes('inner detail'));
});

test('two programs cannot use one data folder, and the lock ends with the first', async (t) => {
  const app = testApp(t);
  await app.start();
  const { dataDir } = app.config;
  assert.throws(() => createApp(testConfig(dataDir), { clock: manualClock(), keyStore: fileKeyStore(dataDir) }), AlreadyRunning);
  await app.stop();
  const second = testApp(t, { dataDir });
  await second.start();
});

test('main.js starts in a new folder, refuses a second start and ends through stop.js', async (t) => {
  const dataDir = path.join(tempDir(), 'new', 'folder');
  const env = { ...process.env, PORT: '0', CLIENTLOOM_DATA: dataDir, CLIENTLOOM_PUBLIC_PORT: '0' };
  const run = (file) => {
    const child = spawn(process.execPath, [path.join(PROGRAM_ROOT, 'src', file)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const done = { text: '', code: undefined };
    child.stdout.on('data', (d) => { done.text += d; });
    child.stderr.on('data', (d) => { done.text += d; });
    child.on('exit', (code) => { done.code = code; });
    t.after(() => child.kill());
    return done;
  };
  const first = run('main.js');
  await until(() => first.text.includes('is running') || first.code !== undefined, 'start', 60_000);
  assert.match(first.text, /http:\/\/127\.0\.0\.1:\d+/);
  const second = run('main.js');
  await until(() => second.code !== undefined, 'second start', 60_000);
  assert.equal(second.code, 3);
  assert.match(second.text, /already running/);
  const stop = run('stop.js');
  await until(() => first.code !== undefined && stop.code !== undefined, 'end', 60_000);
  assert.equal(first.code, 0);
  assert.match(stop.text, /has ended/);
});
