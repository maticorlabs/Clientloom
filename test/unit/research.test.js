import test from 'node:test';
import assert from 'node:assert/strict';
import { checkUrl, isPublicAddress, refusedNetwork } from '../../src/modules/research/address.js';
import { guardedLookup } from '../../src/modules/research/fetch.js';
import { choosePages, extractSite } from '../../src/modules/research/extract.js';
import { readHtml } from '../../src/modules/research/html.js';
import { addressFits, findPeople, personName } from '../../src/modules/research/people.js';
import { matches, parseRobots } from '../../src/modules/research/robots.js';
import { WEBER } from '../support/standins.js';

test('only public addresses are allowed, in every notation', () => {
  for (const bad of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '192.0.2.1', '203.0.113.9',
    '::1', '::', 'fe80::1', 'fe80::1%eth0', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:7f00:1::', '2001:0:7f00:1::', '2001:db8::1', '3fff::1', '100::1', '', 'localhost']) assert.equal(isPublicAddress(bad), false, bad);
  for (const good of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e']) assert.equal(isPublicAddress(good), true, good);
});

test('addresses that need no name service to be refused', () => {
  for (const bad of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://93.184.216.34/', 'http://localhost/', 'http://localhost./', 'http://printer/', 'http://nas.local/', 'http://x.internal/',
    'https://firm.example:8443/', 'http://firm.example:22/', 'ftp://firm.example/', 'file:///c:/x', 'https://user:pw@firm.example/', 'https://www.linkedin.com/in/x', 'https://de.linkedin.com./x', 'https://instagram.com/x', 'https://m.facebook.com/x', 'nonsense']) assert.throws(() => checkUrl(bad), { code: 'refused' }, bad);
  assert.equal(checkUrl('https://firm.example:443/a').href, 'https://firm.example/a');
  assert.equal(refusedNetwork('notlinkedin.com'), null);
});

test('the name service answer is checked in the step that connects', async () => {
  const answers = [[{ address: '93.184.216.34', family: 4 }], [{ address: '127.0.0.1', family: 4 }], [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }], []];
  const lookup = guardedLookup((host, options, done) => done(null, answers.shift()));
  const ask = (options) => new Promise((resolve) => { lookup('firm.example', options, (error, address) => resolve(error?.code ?? address)); });
  assert.deepEqual(await ask({ all: true }), [{ address: '93.184.216.34', family: 4 }]);
  assert.equal(await ask({ all: true }), 'refused', 'the second answer of a changing name');
  assert.equal(await ask({}), 'refused', 'one internal address among public ones');
  assert.equal(await ask({}), 'refused', 'no address');
});

test('robots.txt: groups, longest rule, wildcards, delay', () => {
  const rules = parseRobots('User-agent: other\nDisallow: /\n\nUser-agent: *\nDisallow: /\n\nUser-agent: Clientloom/1.0\nUser-agent: third\nDisallow: /private\nAllow: /private/open\nDisallow: /*.php$\nCrawl-delay: 7 # seconds');
  assert.equal(rules.delay, 7);
  for (const [path, allowed] of [['/', true], ['/private/x', false], ['/private/open/x', true], ['/a/b.php', false], ['/a/b.php?x=1', true], ['/PRIVATE', true]]) assert.equal(rules.allows(path), allowed, path);
  assert.equal(parseRobots('User-agent: *\nDisallow:').allows('/x'), true);
  assert.equal(parseRobots('User-agent: *\nDisallow: /').allows('/x'), false);
  assert.equal(parseRobots('User-agent: *\nDisallow: /%C3%BCber').allows('/über'), false);
  assert.equal(parseRobots('User-agent: a\nDisallow: /\n').allows('/x'), true);
  assert.ok(matches('/a*b*c$', '/axxbyyc') && !matches('/a*b*c$', '/axxbyycd') && !matches('/*a$', '/b'));
  const started = performance.now();
  matches(`/${'*a'.repeat(2000)}$`, `/${'a'.repeat(5000)}b`);
  assert.ok(performance.now() - started < 500, 'hostile patterns must not take long');
});

test('HTML: hidden parts, scripts and damaged pages', () => {
  const doc = readHtml(`<title>A &amp; B</title><base href="https://firm.example/x/"><p>One<br>Two<script>alert("three")</script></p><div hidden>secret@firm.example</div><p style="display:none"><b>four</b><img>five</p>
    <a href="y.html">Link</a><a href="javascript:alert(1)">bad</a><!-- six --><p>&lt;img onerror=x&gt;</p>`, 'https://firm.example/');
  assert.equal(doc.title, 'A & B');
  assert.deepEqual(doc.blocks.map((b) => b.text).filter(Boolean), ['One', 'Two', 'Link bad', '<img onerror=x>']);
  assert.equal(doc.links[0].href, 'https://firm.example/x/y.html');
  const started = performance.now();
  const deep = readHtml(`<p>x</p>${'<div>'.repeat(300_000)}`, 'https://firm.example/');
  assert.equal(deep.blocks[0].text, 'x');
  assert.ok(performance.now() - started < 1500, 'deep nesting must not take long');
});

test('names of people are told apart from other headings', () => {
  assert.deepEqual(personName('Prof. Dr. med. Anna-Lena von der Heide'), { first_name: 'Anna-Lena', last_name: 'von der Heide' });
  assert.deepEqual(personName('JOHN O’BRIEN'), { first_name: 'John', last_name: 'O’Brien' });
  assert.deepEqual(personName('J. R. Smith, MBA'), { first_name: 'J. R.', last_name: 'Smith' });
  for (const text of ['Our Team', 'Contact Us', 'Managing Director', 'Berlin', 'Quality Management Services', 'Read More', 'Köln Innenstadt 5', 'We build. You grow.', 'Privacy Policy', 'anna weber']) assert.equal(personName(text), null, text);
});

test('people are found in the usual forms, addresses only within their card', () => {
  const people = findPeople(readHtml(`<nav><p>Nadia Nav</p><p>CEO</p></nav>
    <div><h3>Anna Weber</h3><p>Chief Executive Officer</p><a href="mailto:anna%40firm.example?subject=x">Mail</a></div><div><h3>Tom Kurz</h3><p>Head of Sales</p><p>tom@firm.example</p></div>
    <p><strong>Eva Lang</strong> – Marketing Manager</p><p>Li Wei, CTO</p><p>Geschäftsführer: Max Muster, Petra Klein</p><p>Lone Person</p><p>We are nice.</p>`, 'https://firm.example/'));
  assert.deepEqual(people.map((p) => [p.first_name, p.last_name, p.role, p.email]), [
    ['Anna', 'Weber', 'Chief Executive Officer', 'anna@firm.example'], ['Tom', 'Kurz', 'Head of Sales', 'tom@firm.example'], ['Eva', 'Lang', 'Marketing Manager', undefined],
    ['Li', 'Wei', 'CTO', undefined], ['Max', 'Muster', 'Geschäftsführer', undefined], ['Petra', 'Klein', 'Geschäftsführer', undefined]]);
});

test('a published address is assigned only if it clearly fits the name', () => {
  const anna = { first_name: 'Anna', last_name: 'Müller' };
  for (const ok of ['anna.mueller@x.example', 'a.muller@x.example', 'mueller@x.example', 'muellera@x.example']) assert.ok(addressFits(ok, anna), ok);
  for (const no of ['anna@x.example', 'info@x.example', 'a.schmidt@x.example']) assert.ok(!addressFits(no, anna), no);
});

test('a whole website gives facts with their origin', () => {
  const pages = ['/', '/team', '/leistungen', '/kontakt', '/karriere'].map((path, i) => ({ url: `https://weber.example${path}`, kind: ['home', 'team', 'services', 'contact', 'careers'][i], doc: readHtml(WEBER[path], `https://weber.example${path}`) }));
  assert.deepEqual(choosePages(pages[0].doc, 'weber.example', 7).map((p) => [new URL(p.url).pathname, p.kind]), [['/team', 'team'], ['/kontakt', 'contact'], ['/leistungen', 'services'], ['/karriere', 'careers'], ['/intern/team', 'team']]);
  const site = extractSite(pages, 'weber.example');
  assert.deepEqual([site.name.value, site.name.confidence], ['Zahnarztpraxis Dr. Weber', 'high']);
  assert.equal(site.industry.value, 'Dental practice');
  assert.deepEqual([site.location.city, site.location.country, site.location.address], ['Köln', 'DE', 'Domstraße 5, 50667 Köln']);
  assert.deepEqual(site.services.map((s) => s.value), ['Implantologie', 'Prophylaxe', 'Zahnersatz']);
  assert.deepEqual(site.people.map((p) => [p.last_name, p.email]), [['Weber', 'a.weber@weber.example'], ['Kurz', 'kurz@weber.example'], ['Lang', null]]);
  assert.deepEqual(site.general.map((e) => e.value), ['info@weber.example']);
  assert.ok(site.emails.some((e) => e.value === 'hallo@agentur.example' && e.confidence === 'low'));
  assert.ok(site.signals.some((s) => s.value === 'Job opening: Zahnmedizinische Fachangestellte' && s.url.endsWith('/karriere')));
  assert.ok(site.signals.some((s) => s.value.startsWith('Wir suchen')));
  assert.equal(site.phones[0].value, '+49 221 1234567');
});

test('without structured data name and place come from the text', () => {
  const page = (url, kind, html) => ({ url, kind, doc: readHtml(html, url) });
  const de = extractSite([page('https://bau-krause.de/', 'home', '<title>Startseite | Bau Krause GmbH</title><p>Bauunternehmen: Hochbau, Tiefbau und Renovation seit 1950</p>'), page('https://bau-krause.de/impressum', 'contact', '<p>Bau Krause GmbH</p><p>Hauptstr. 12</p><p>04109 Leipzig</p>')], 'bau-krause.de');
  assert.deepEqual([de.name.value, de.location.city, de.location.country, de.location.address, de.industry.value], ['Bau Krause GmbH', 'Leipzig', 'DE', 'Hauptstr. 12, 04109 Leipzig', 'Construction']);
  const us = extractSite([page('https://acme.com/', 'home', '<title>Home</title><p>500 Main Street, Springfield, IL 62701</p>')], 'acme.com');
  assert.deepEqual([us.name.value, us.location.city, us.location.country], ['acme.com', 'Springfield', 'US']);
});
