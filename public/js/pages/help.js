import { h } from '../dom.js';
import { note, section } from '../ui.js';

const list = (...items) => h('ul', { class: 'bullets' }, items.map((i) => h('li', i)));
const steps = (...items) => h('ol', { class: 'thread down plain' }, items.map((i) => h('li', h('span', { class: 'knot' }), h('span', { class: 'word' }, i))));
const to = (href, text) => h('a', { href }, text);

const render = () => ({
  title: 'Help',
  node: h('div', { class: 'stack' },
    section('From a website to a customer', steps(
      ['Describe your company and your ideal customer under ', to('#/settings/profile', 'Settings'), '.'],
      ['Paste the websites of companies under ', to('#/research', 'Research'), '. Clientloom reads their public pages and creates companies, people and points.'],
      ['Choose a legal basis for the people you want to write to, under ', to('#/contacts', 'Contacts'), '.'],
      ['Write a ', to('#/campaigns', 'campaign'), ', choose recipients and look at the review. An administrator approves it.'],
      ['Clientloom sends in small portions during the sending hours. If somebody replies, the campaign ends for this person.'],
      ['Read the ', to('#/replies', 'replies'), ', answer with your normal mail program and create a ', to('#/pipeline', 'deal'), ' from an interested one.'],
      ['Write a proposal, print it or save it as PDF, and record what happened.'])),
    h('div', { class: 'columns' },
      section('What Clientloom does by itself', list('reads websites that you have added', 'sends messages of approved campaigns', 'looks for replies, absence notes and delivery reports', 'publishes approved posts, if access is stored', 'creates tasks for replies and next steps', 'creates a backup every day'), h('p', 'It works only while it is running on this PC and the PC is awake. The button "Pause" at the top stops everything at once.')),
      section('What it never does', list('guess e-mail addresses', 'read LinkedIn, Instagram or other social networks', 'read pages that a website forbids for programs', 'send or publish something that no person has approved', 'write to somebody who has unsubscribed', 'delete or change something in your mailbox'))),
    section('If something is not certain', h('p', 'If the connection ends in the middle of sending, nobody knows whether the message arrived. Clientloom then does not send it again. It shows "not certain", and you decide after a look into the log of your mail service. The same is true for posts.')),
    section('Legal hints', note('These hints do not replace legal advice.', 'weld'), list(
      'Germany and some other countries permit advertising by e-mail only with consent, also between companies. The list of these countries is under Settings, General.',
      'In the EU, people must be told where you have their data from, at the latest with the first message. Clientloom stores the source of every contact.',
      'People may ask what you know about them and may demand deletion. Use "Requests about personal data" on the page Do not contact.',
      'Every message needs your real sender, your postal address and a working way to unsubscribe. Clientloom adds them.',
      'Do not buy lists of addresses. Their owners have rarely agreed, and your mail service may block you.')),
    section('Good practice for sending', list('Set up SPF, DKIM and DMARC for your sender domain; your mail service explains how.', 'Begin with few messages a day and increase slowly.', 'Write to people for whom your offer is really useful. Few good messages work better than many.', 'Send a test message to yourself and click the link for unsubscribing from another device.'))),
});
export const routes = [{ path: '/help', nav: 'help', render }];
