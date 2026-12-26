import { api, query } from '../api.js';
import { columns, path } from '../charts.js';
import { h } from '../dom.js';
import { addDays, dateOf, day, formatMoney, number, share, today } from '../format.js';
import { empty, filters, link, section, table } from '../ui.js';

const money = (sums) => (sums.length ? sums.map((s) => formatMoney(s.value_minor, s.currency)).join(' + ') : '–');

async function render(ctx) {
  const now = today();
  const from = ctx.query.from || addDays(now, -89);
  const to = ctx.query.to || now;
  const f = await api.get(`/api/figures${query({ from, to, sample: ctx.query.sample })}`);
  const preset = (days, label) => h('a', { href: `#/figures${query({ from: addDays(now, 1 - days), to: now, sample: ctx.query.sample })}`, 'aria-current': to === now && from === addDays(now, 1 - days) ? 'true' : null }, label);
  const nothing = f.path.every((s) => !s.count) && !f.messages.sent;
  const week = (w) => `week from ${day(w.from)}`;
  return {
    title: 'Figures',
    node: h('div', { class: 'stack' },
      section(null, h('nav', { class: 'chips', 'aria-label': 'Period' }, preset(30, '30 days'), preset(90, '90 days'), preset(365, 'One year')),
        filters([{ name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'Until', type: 'date' }, f.sample_exists && { name: 'sample', label: 'Sample data', type: 'select', options: [['', 'Leave out'], ['1', 'Count too']] }].filter(Boolean), { from, to, sample: ctx.query.sample }, (v) => ctx.filter(v))),
      nothing ? section(null, empty('Nothing happened in this period. Figures appear as soon as companies are added and messages are sent.', link('Go to Today', '#/today'))) : [
        section('From the first look to the customer', h('p', { class: 'muted' }, 'Companies that reached each step in this period.'), path(f.path)),
        h('div', { class: 'columns' },
          section('Messages', h('dl', { class: 'numbers' }, [['sent', number(f.messages.sent)], [`of people replied (${f.reply_rate.part} of ${f.reply_rate.of})`, share(f.reply_rate)], ['not delivered', number(f.messages.bounced)], ['unsubscribed', number(f.messages.unsubscribed)]].map(([name, n]) => h('div', h('dt', name), h('dd', n))))),
          section('Deals', h('dl', { class: 'numbers' }, [['won', money(f.won_value)], [`of closed deals won (${f.win_rate.part} of ${f.win_rate.of})`, share(f.win_rate)], ['open at the moment', money(f.open_value)]].map(([name, n]) => h('div', h('dt', name), h('dd', { class: 'word-like' }, n)))))),
        f.weeks.length > 0 && section('Week by week', h('div', { class: 'columns' }, columns({ title: 'Messages sent', items: f.weeks, labelOf: week, endOf: (w) => dateOf(`${w.from}T12:00:00Z`), valueOf: (w) => w.sent, unit: 'sent' }), columns({ title: 'Replies', items: f.weeks, labelOf: week, endOf: (w) => dateOf(`${w.from}T12:00:00Z`), valueOf: (w) => w.replies, unit: 'replies' })),
          h('details', h('summary', 'Show as a table'), table([{ label: 'Week from', render: (w) => day(w.from) }, { label: 'Sent', align: 'n', render: (w) => number(w.sent) }, { label: 'Replies', align: 'n', render: (w) => number(w.replies) }], f.weeks, { label: 'Week by week' }))),
        f.campaigns.length > 0 && section('Campaigns', table([{ label: 'Campaign', render: (c) => h('a', { href: `#/campaigns/${c.id}` }, c.name) }, { label: 'Messages', align: 'n', render: (c) => number(c.sent) }, { label: 'People', align: 'n', render: (c) => number(c.written) }, { label: 'Replied', align: 'n', render: (c) => `${number(c.replied)} (${share({ part: c.replied, of: c.written })})` }, { label: 'Interested', align: 'n', render: (c) => number(c.interested) }, { label: 'Unsubscribed', align: 'n', render: (c) => number(c.unsubscribed) }], f.campaigns, { label: 'Campaigns' })),
        f.lost_reasons.length > 0 && section('Why deals were lost', h('ul', { class: 'rows' }, f.lost_reasons.map((r) => h('li', h('strong', number(r.count)), ` ${r.reason}`)))),
        f.posts > 0 && section('Posts', h('p', `${number(f.posts)} published in this period.`))]),
  };
}
export const routes = [{ path: '/figures', nav: 'figures', render }];
