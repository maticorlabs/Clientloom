import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMail, ownText, readReport } from '../../src/modules/mail/classify.js';

const kind = (subject, text, headers = {}) => { const r = classifyMail({ headers, subject, text }); return r.kind === 'reply' ? r.mood : r.kind; };

test('kinds and moods of answers', () => {
  assert.equal(kind('Re: Hello', 'Sounds good, please call me tomorrow.'), 'interested');
  assert.equal(kind('AW: Hallo', 'Guten Tag, wir hätten Interesse an einem Gespräch.'), 'interested');
  assert.equal(kind('Re: Hello', 'What does it cost?'), 'question');
  assert.equal(kind('Re: Hello', 'No thanks, we are not interested.'), 'not_interested');
  assert.equal(kind('AW: Hallo', 'Wir haben kein Interesse.'), 'not_interested');
  assert.equal(kind('Re: Hello', 'I forwarded this to Tom.'), 'unknown');
  assert.equal(kind('Out of office: Hello', 'I am back on Monday. Are you in a hurry?'), 'absence');
  assert.equal(kind('Abwesenheitsnotiz', 'Ich bin im Urlaub'), 'absence');
  assert.equal(kind('Re: Hello', 'I am away', { 'auto-submitted': 'auto-replied' }), 'absence');
  assert.equal(kind('Re: Hello', 'I am here', { 'auto-submitted': 'no' }), 'unknown');
  assert.equal(kind('unsubscribe', ''), 'unsubscribe');
  assert.equal(kind('Re: Hello', 'Please remove me from your list.'), 'unsubscribe');
  assert.equal(kind('Re: Hallo', 'Abmelden\n\nMit freundlichen Grüßen'), 'unsubscribe');
  assert.equal(kind('Re: Hello', 'Our bus stop is near the office, come over!'), 'unknown');
});

test('quoted text is ignored, so our own footer does not unsubscribe anybody', () => {
  const quoted = 'Yes, sounds great!\n\nOn Mon, 2 Mar 2026 at 10:00, Olivia <olivia@loom.example> wrote:\n> If you do not want to hear from us again\n> Unsubscribe';
  assert.equal(ownText(quoted), 'Yes, sounds great!');
  assert.equal(kind('Re: Hello', quoted), 'interested');
  assert.equal(ownText('Gerne.\r\n\r\nAm 02.03.2026 um 10:00 schrieb Olivia <olivia@loom.example>:\r\nHallo'), 'Gerne.');
  assert.equal(ownText('Hi\n\nVon: Olivia\nGesendet: Montag\nText'), 'Hi');
  assert.equal(ownText('Hi\n-----Original Message-----\nText'), 'Hi');
  assert.equal(ownText('On Monday I will call.\nBest'), 'On Monday I will call.\nBest');
});

test('delivery reports', () => {
  const report = (action, status, code = '') => readReport(`Content-Type: multipart/report\r\n\r\nReporting-MTA: dns; mx\r\n\r\nFinal-Recipient: rfc822; anna@weber1.example\r\nAction: ${action}\r\nStatus: ${status}\r\nDiagnostic-Code: smtp; ${code}\r\n\r\nMessage-ID: <abcdefgh1234@loom.example>\r\n`);
  const gone = report('failed', '5.1.1', '550 5.1.1 unknown user');
  assert.deepEqual([gone.permanent, gone.gone, gone.ids, gone.detail], [true, true, ['<abcdefgh1234@loom.example>'], '550 5.1.1 unknown user']);
  assert.deepEqual([report('failed', '5.7.1').permanent, report('failed', '5.7.1').gone], [true, false]);
  assert.equal(report('failed', '5.2.2').gone, false);
  assert.equal(report('delayed', '4.4.1').permanent, false);
});
