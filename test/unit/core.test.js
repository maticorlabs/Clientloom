import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../../src/config.js';
import { neutralise, parseCsv, stringifyCsv } from '../../src/core/csv.js';
import { createLog, maskText, maskValue } from '../../src/core/log.js';
import { cleanText, escapeHtml, isReservedDomain, nameKey, normaliseEmail, webUrl } from '../../src/core/text.js';
import { hostName, createRouter } from '../../src/web/server.js';
import { manualClock, tempDir } from '../support/helpers.js';

test('configuration has safe defaults and explains mistakes', () => {
  const config = loadConfig({});
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 4180);
  assert.equal(config.publicPort, 4181);
  assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT must be a whole number/);
  assert.throws(() => loadConfig({ PORT: '70000' }), /PORT/);
  assert.deepEqual(loadConfig({ CLIENTLOOM_HOSTS: ' Loom.example , ' }).extraHosts, ['loom.example']);
});

test('e-mail addresses are checked and normalised', () => {
  assert.equal(normaliseEmail(' Anna.Weber@Example.COM '), 'anna.weber@example.com');
  assert.equal(normaliseEmail("o'neil+news@mail.example.co.uk"), "o'neil+news@mail.example.co.uk");
  assert.equal(normaliseEmail('jörg@müller.example'), 'jörg@müller.example');
  for (const bad of ['', 'a', 'a@b', '@b.com', 'a@@b.com', 'a b@c.com', 'a@b..com', 'a@-b.com', 'a.@b.com', '.a@b.com', 'a@b.com\r\nBcc: x@y.com', 'a@b.com,c@d.com', 'Name <a@b.com>', 'a@1.2.3.4', `${'x'.repeat(65)}@b.com`]) assert.equal(normaliseEmail(bad), null, bad);
});

test('text is cleaned from control and direction characters', () => {
  assert.equal(cleanText(' a\r\nb\u0000c\u202Ed '), 'a b cd');
  assert.equal(cleanText('a\r\nb\u0007\tc', { lines: true }), 'a\nb c');
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;');
});

test('company names are compared without legal form and accents', () => {
  assert.equal(nameKey('Müller & Söhne GmbH'), nameKey('Muller und Söhne'.replace('und', '&')));
  assert.equal(nameKey('ACME, Inc.'), nameKey('Acme'));
  assert.notEqual(nameKey('Acme North'), nameKey('Acme South'));
  assert.equal(nameKey('Co'), 'co');
});

test('only web addresses are accepted as links', () => {
  assert.equal(webUrl('https://example.com/a'), 'https://example.com/a');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'https://user:pw@example.com', 'nonsense']) assert.equal(webUrl(bad), '');
  assert.ok(isReservedDomain('acme.example') && isReservedDomain('example.com') && !isReservedDomain('myexample.com'));
});

test('CSV: quotes, line breaks, delimiters, byte order mark and line numbers', () => {
  const rows = parseCsv('\uFEFFname;note\r\n"Weber; Söhne";"says ""hi""\nsecond line"\r\n\r\n中文;x');
  assert.deepEqual(rows.map((r) => r.cells), [['name', 'note'], ['Weber; Söhne', 'says "hi"\nsecond line'], ['中文', 'x']]);
  assert.deepEqual(rows.map((r) => r.line), [1, 2, 5]);
  assert.deepEqual(parseCsv('a\tb\n1\t2')[1].cells, ['1', '2']);
  assert.deepEqual(parseCsv('a,b\n1,')[1].cells, ['1', '']);
  assert.throws(() => parseCsv('a,b\n"open,1'), /line 2 is never closed/);
  assert.throws(() => parseCsv('a\nb\nc', { maxRows: 2 }), /more than 2 lines/);
});

test('CSV: formulas are neutralised', () => {
  for (const cell of ['=1+1', '+49 30', '-5', '@SUM(A1)', '\t=1', ' =1', '\r=1', '＝1']) assert.ok(neutralise(cell).startsWith("'"), JSON.stringify(cell));
  assert.equal(neutralise('Weber'), 'Weber');
  const text = stringifyCsv(['a', 'b'], [['=HYPERLINK("http://x")', 'x,"y"']]);
  assert.equal(text, '\uFEFFa,b\r\n"\'=HYPERLINK(""http://x"")","x,""y"""\r\n');
});

test('the log hides secrets and addresses', (t) => {
  assert.equal(maskText('Bearer abc.def and sk-ant-xyz to anna@firm.example'), 'Bearer *** and sk-ant-*** to a***@firm.example');
  assert.equal(maskText('GET /u/abcdefghijklmnopqrstuvwxyz'), 'GET /u/***');
  assert.deepEqual(maskValue({ smtp_password: 'x', nested: { apiKey: 'y', count: 2 } }), { smtp_password: '***', nested: { apiKey: '***', count: 2 } });
  const file = path.join(tempDir(), 'logs', 'x.log');
  const log = createLog({ file, clock: manualClock(), maxBytes: 400 });
  for (let i = 0; i < 10; i += 1) log.info('Hello', { token: 'very-secret', i });
  log.error('Broken', { error: new Error('password for anna@firm.example') });
  const all = fs.readFileSync(file, 'utf8') + fs.readFileSync(`${file}.1`, 'utf8');
  assert.ok(!all.includes('very-secret') && !all.includes('anna@'));
  for (const line of all.trim().split('\n')) JSON.parse(line);
});

test('router: roles are required, parameters are decoded', () => {
  const router = createRouter();
  assert.throws(() => router.add('GET', '/x', undefined, () => {}), /no valid role/);
  router.add('GET', '/api/a/:id/b', 'user', () => {});
  assert.deepEqual(router.find('GET', '/api/a/5%20x/b').params, { id: '5 x' });
  assert.equal(router.find('POST', '/api/a/5/b').known, true);
  assert.equal(router.find('GET', '/api/a/5/6/b').route, undefined);
  assert.equal(hostName('[::1]:80'), '[::1]');
  assert.equal(hostName('LOCALHOST:4180'), 'localhost');
  assert.equal(hostName('evil.example#.localhost'), 'evil.example#.localhost');
});
