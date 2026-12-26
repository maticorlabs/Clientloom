import { api, query } from '../api.js';
import { h, replace } from '../dom.js';
import { when } from '../format.js';
import { bar, button, dialog, empty, formDialog, message, note, pager, picker, sampleTag, section, tabs, tag } from '../ui.js';
import { newDeal } from './pipeline.js';

const KIND = { reply: 'Reply', absence: 'Absence note', bounce: 'Not delivered', unsubscribe: 'Unsubscribed' };
export const MOOD = { unknown: 'Not judged', interested: 'Interested', question: 'Question', not_interested: 'Not interested' };
const VIEWS = { open: 'Open', reply: 'All replies', absence: 'Absence', bounce: 'Not delivered', unsubscribe: 'Unsubscribed' };

export async function copyText(text, area) {
  try { await navigator.clipboard.writeText(text); message('Copied.'); } catch { area?.select?.(); message('Please copy the marked text with Ctrl and C.', 'bad'); }
}

async function suggest(r) {
  await dialog(`Suggestion for ${r.display_name}`, () => {
    const box = h('div', h('p', { class: 'muted', role: 'status' }, 'Claude reads the reply. This can take a minute …'));
    api.post('/api/ai/reply', { reply_id: r.id }).then((a) => {
      const text = h('textarea', { rows: 10, value: a.answer, 'aria-label': 'Suggested answer' });
      replace(box, h('p', `Mood: ${MOOD[a.mood]}`), text, h('p', { class: 'muted small' }, 'Written by an artificial intelligence. Check and change it, then answer with your normal mail program.'), bar(button('Copy', () => copyText(text.value, text), { kind: 'main' })));
    }, (error) => replace(box, h('p', { class: 'error' }, error.message)));
    return box;
  }, { wide: true });
}

function item(ctx, r, ai) {
  const mood = h('select', { 'aria-label': `Mood of ${r.display_name}`, on: { change: async () => { try { await api.patch(`/api/replies/${r.id}`, { mood: mood.value }); message('Saved.'); } catch (error) { message(error.message, 'bad'); } } } }, Object.entries(MOOD).map(([key, text]) => h('option', { value: key, selected: key === r.mood }, text)));
  const isReply = r.kind === 'reply';
  return h('li', { class: 'reply' }, h('div', { class: 'headline' }, h('strong', h('a', { href: `#/contacts/${r.contact_id}` }, r.display_name)), h('a', { href: `#/companies/${r.company_id}` }, r.company_name), h('span', { class: 'muted' }, when(r.received_at)), !isReply && tag(KIND[r.kind], r.kind === 'absence' ? '' : 'weld'), sampleTag(r), isReply && r.handled_at && tag('Done', 'woad')),
    r.subject && h('p', h('strong', r.subject)), h('p', { class: 'lines quote' }, r.text || 'The text is empty.'),
    r.sent_subject && h('details', h('summary', 'Your message'), h('p', h('strong', r.sent_subject)), h('p', { class: 'lines muted' }, r.sent_body), r.campaign_name && h('p', { class: 'muted small' }, 'Campaign: ', h('a', { href: `#/campaigns/${r.campaign_id}` }, r.campaign_name))),
    isReply && bar(mood, r.email && h('a', { class: 'button', href: `mailto:${encodeURIComponent(r.email).replace('%40', '@')}?subject=${encodeURIComponent(/^re:/i.test(r.subject) ? r.subject : `Re: ${r.subject}`)}` }, 'Answer by mail'), ai.available && button('Suggest an answer', () => suggest(r)),
      button('Create deal', () => newDeal(ctx, { company: { id: r.company_id, name: r.company_name }, contactId: r.contact_id })),
      button(r.handled_at ? 'Open again' : 'Done', async () => { await api.patch(`/api/replies/${r.id}`, { handled: !r.handled_at }); message(r.handled_at ? 'The reply is open again.' : 'Done.'); await ctx.refresh(); }, { kind: r.handled_at ? '' : 'main' })));
}

export async function record(ctx, contact) {
  const chosen = contact ?? await dialog('Record a reply: from whom?', (close) => h('div', picker({ label: 'Contact', help: 'Type a part of the name, the address or the company.', search: async (q) => (await api.get(`/api/contacts?pageSize=8&q=${encodeURIComponent(q)}`)).items, show: (k) => `${k.display_name}, ${k.company_name}`, onChoose: close })));
  if (!chosen) return;
  const done = await formDialog(`Reply of ${chosen.display_name}`, {
    fields: [{ name: 'kind', label: 'Kind', type: 'select', options: [['reply', 'Reply'], ['absence', 'Absence note'], ['unsubscribe', 'Wants no more messages']], help: 'After a reply, nobody gets further messages of the campaign. "Wants no more messages" also blocks the address.' }, { name: 'mood', label: 'Mood', type: 'select', options: Object.entries(MOOD) }, { name: 'subject', label: 'Subject', max: 500, wide: true, optional: true }, { name: 'text', label: 'Text', type: 'textarea', rows: 6, max: 20000 }],
    label: 'Record', submit: (values) => api.post('/api/replies', { ...values, contact_id: chosen.id }),
  });
  if (done) { message('The reply is recorded.'); await ctx.refresh(); }
}

async function render(ctx) {
  const view = Object.hasOwn(VIEWS, ctx.query.view ?? '') ? ctx.query.view : 'open';
  const [data, ai, schedule] = await Promise.all([api.get(`/api/replies${query({ page: ctx.query.page, pageSize: 20, ...(view === 'open' ? { open: 1 } : { kind: view }) })}`), api.get('/api/ai'), api.get('/api/schedule')]);
  const inbox = schedule.jobs.find((j) => j.name === 'inbox');
  return {
    title: 'Replies',
    node: h('div', { class: 'stack' }, tabs(Object.entries(VIEWS).map(([key, label]) => ({ key, label, href: `#/replies${key === 'open' ? '' : `?view=${key}`}`, count: key === 'open' ? data.open : 0 })), view),
      bar(button('Record a reply', () => record(ctx)), !schedule.paused && button('Look for replies now', async () => { await api.post('/api/schedule/inbox/run'); message('Clientloom looks into the mailbox. New replies appear in a moment.'); setTimeout(() => { if (ctx.isCurrent()) ctx.refresh(); }, 4000); }), inbox.last?.outcome === 'error' && h('span', { class: 'late' }, inbox.last.detail)),
      view === 'open' && data.items.length > 0 && note('Answers are written in your normal mail program. Here you decide what happens next.'),
      section(null, data.items.length ? [h('ul', { class: 'rows' }, data.items.map((r) => item(ctx, r, ai))), data.total > data.pageSize && pager(data, (page) => `#/replies${query({ view, page })}`)] : empty(view === 'open' ? 'No reply is waiting. Replies are found in the connected mailbox, or you record them by hand.' : 'Nothing here yet.'))),
  };
}
export const routes = [{ path: '/replies', nav: 'replies', render }];
