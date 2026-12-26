import test from 'node:test';
import assert from 'node:assert/strict';
import { composeMessage, fill, valuesFor, verifyTemplate } from '../../src/modules/mail/compose.js';
import { buildRaw, classify, PRESETS } from '../../src/modules/mail/smtp.js';

const contact = { first_name: 'Anna', last_name: 'Weber', role: 'CEO', legal_basis: 'legitimate_interest', source_url: 'https://weber.example/team' };
const company = { name: '<b>Weber</b> & Co', city: '', country: 'GB', industry: 'Dental' };
const profile = { sender_name: 'Olivia', company_name: 'Loom Ltd', postal_address: 'Mill Lane 1\nLeeds', website: '', offer: 'websites', value_proposition: '' };

test('placeholders: values, substitutes, missing ones, no second round', () => {
  const values = valuesFor({ ...contact, first_name: '{{company}}' }, company, profile);
  assert.deepEqual(fill('Hi {{ first_name }}, {{city|your city}} {{city}} {{company}}', values), { text: 'Hi {{company}}, your city  <b>Weber</b> & Co', missing: ['city'] });
  for (const bad of ['Hi {{firstname}}', 'Hi {{first_name}', 'Hi {{first_name|{{city}}}}', '{{constructor}}', '{{}}', '}}']) assert.throws(() => verifyTemplate(bad, 'body'), { status: 400 }, bad);
  verifyTemplate('{{first_name|there}} {{company}} { } {x}', 'body');
});

test('the message carries sender, origin and unsubscribe link, and escapes everything in HTML', () => {
  const step = { subject: 'For {{company}}', body: 'Dear {{first_name}},\n\nlook at https://loom.example/a?b=1&c=2. <script>alert(1)</script>' };
  const m = composeMessage({ step, contact, company, profile, language: 'en', unsubscribeUrl: 'https://loom.example/u/T' });
  assert.equal(m.subject, 'For <b>Weber</b> & Co');
  assert.deepEqual(m.missing, []);
  for (const part of ['Olivia\nLoom Ltd\nMill Lane 1\nLeeds', 'We found your address on weber.example.', 'https://loom.example/u/T']) assert.ok(m.text.includes(part), part);
  assert.ok(!m.html.includes('<script>'));
  assert.ok(m.html.includes('<a href="https://loom.example/a?b=1&amp;c=2">https://loom.example/a?b=1&amp;c=2</a>. &lt;script&gt;'));
  const de = composeMessage({ step, contact: { ...contact, legal_basis: 'consent' }, company, profile, language: 'de', unsubscribeUrl: 'https://x.example/u/T' });
  assert.ok(de.text.includes('genügt ein Klick') && !de.text.includes('gefunden'));
});

test('line breaks in values cannot add header fields', async () => {
  const raw = (await buildRaw({ from: 'a@loom.example', fromName: 'Olivia\r\nBcc: x@evil.example', to: 'b@weber.example', subject: 'Hi\r\nBcc: y@evil.example', text: 'x', html: '<p>x</p>', messageId: '<1@loom.example>', unsubscribe: ['https://loom.example/u/T'], date: new Date(0) })).toString();
  const head = raw.slice(0, raw.indexOf('\r\n\r\n'));
  assert.ok(!/^bcc:/im.test(head));
  assert.match(head, /^List-Unsubscribe: <https:\/\/loom\.example\/u\/T>\r$/m);
  assert.match(head, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click\r?$/m);
  assert.ok(!/^x-mailer/im.test(head));
});

test('failures are judged by the step at which they happen', () => {
  const kind = (error, started = false) => classify({ message: '', ...error }, started).kind;
  assert.equal(kind({ code: 'ETIMEDOUT', command: 'CONN' }, true), 'unclear');
  assert.equal(kind({ code: 'ETIMEDOUT', command: 'CONN' }), 'server');
  assert.equal(kind({ command: 'RCPT TO', responseCode: 451 }), 'temporary');
  assert.equal(kind({ command: 'RCPT TO', responseCode: 550 }), 'permanent');
  assert.equal(kind({ command: 'DATA', responseCode: 554 }, true), 'refused');
  assert.equal(kind({ command: 'DATA', responseCode: 451 }, true), 'temporary');
  assert.equal(kind({ command: 'MAIL FROM', responseCode: 550 }), 'server');
  assert.equal(kind({ command: 'RCPT TO', responseCode: 421 }), 'server');
  assert.equal(classify({ message: '', command: 'RCPT TO', responseCode: 550, response: '550 5.1.1 no such user' }).unknownAddress, true);
  assert.equal(classify({ message: '', command: 'RCPT TO', responseCode: 550, response: '550 5.7.1 blocked by policy' }).unknownAddress, false);
  assert.equal(classify({ message: '', code: 'EAUTH', command: 'AUTH PLAIN', responseCode: 535 }).signIn, true);
});

test('presets use encryption', () => {
  assert.ok(PRESETS.length >= 8);
  for (const p of PRESETS) assert.ok((p.security === 'tls' && p.port === 465) || (p.security === 'starttls' && p.port === 587), p.id);
});
