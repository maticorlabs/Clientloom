import { api, query } from '../api.js';
import { external, h, replace } from '../dom.js';
import { zonedToUtc, weekdayOf } from '../../../src/core/timezone.js';
import { addDays, clockTime, day, general, number, today, toField, when } from '../format.js';
import { bar, button, confirm, empty, form, formDialog, link, message, note, sampleTag, section, tabs, tag } from '../ui.js';
import { copyText } from './replies.js';

const NETWORK = { linkedin: 'LinkedIn', instagram: 'Instagram' };
const STATUS = { idea: 'Idea', draft: 'Draft', approved: 'Approved', publishing: 'Being published', published: 'Published', failed: 'Not published', unclear: 'Not certain', ready_to_copy: 'Ready to copy' };
const TONE = { idea: '', draft: '', approved: 'indigo', publishing: 'indigo', published: 'woad', failed: 'madder', unclear: 'weld', ready_to_copy: 'weld' };
const views = (current) => tabs([{ key: 'calendar', label: 'Calendar', href: '#/content' }, { key: 'ideas', label: 'Ideas', href: '#/content/ideas' }], current);
const title = (p) => p.topic || p.text.split('\n')[0].slice(0, 80) || 'Without a title';
const start = (date) => new Date(zonedToUtc(date, '00:00', general.time_zone)).toISOString();

async function calendar(ctx) {
  const now = today();
  const wanted = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.week ?? '') ? ctx.query.week : now;
  const monday = addDays(wanted, 1 - weekdayOf(wanted));
  const weeks = [0, 7, 14, 21].map((n) => addDays(monday, n));
  const [data, open] = await Promise.all([api.get(`/api/posts${query({ from: start(monday), to: start(addDays(monday, 28)), pageSize: 200 })}`), api.get('/api/posts?unplanned=1&pageSize=100')]);
  const byDay = Map.groupBy(data.items, (p) => toField(p.published_at ?? p.planned_at).slice(0, 10));
  const entry = (p) => h('a', { class: `post ${TONE[p.status]}`, href: `#/content/${p.id}` }, h('span', { class: 'small' }, `${clockTime(p.published_at ?? p.planned_at)} ${NETWORK[p.network]}`), h('span', { class: 'post-title' }, title(p)), h('span', { class: 'small' }, STATUS[p.status], p.is_sample && ', sample'));
  const cell = (date) => {
    const posts = byDay.get(date) ?? [];
    return h('li', { class: [date === now && 'today', date < now && 'past', !posts.length && 'free'].filter(Boolean).join(' ') || null }, h('div', { class: 'date' }, h('span', day(date)), h('a', { href: `#/content/new?on=${date}`, 'aria-label': `New post on ${day(date)}` }, 'New')), posts.map(entry));
  };
  return {
    title: 'Content',
    node: h('div', { class: 'stack' }, views('calendar'), bar(link('New post', '#/content/new', 'button main'), link('Four weeks back', `#/content?week=${addDays(monday, -28)}`), link('Today', '#/content'), link('Four weeks on', `#/content?week=${addDays(monday, 28)}`)),
      h('div', { class: 'calendar' }, weeks.map((w) => h('ol', { 'aria-label': `Week from ${day(w)}` }, [0, 1, 2, 3, 4, 5, 6].map((n) => cell(addDays(w, n)))))),
      !data.items.length && section(null, empty('Nothing is planned in these four weeks.', link('Look at ideas', '#/content/ideas'))),
      open.items.length > 0 && section('Without a date', h('ul', { class: 'rows' }, open.items.map((p) => h('li', h('a', { href: `#/content/${p.id}` }, title(p)), ' ', tag(NETWORK[p.network]), ' ', tag(STATUS[p.status], TONE[p.status]), ' ', sampleTag(p)))))),
  };
}

async function ideas(ctx) {
  const { items } = await api.get('/api/posts/ideas');
  const take = (idea, network) => button(`Use for ${NETWORK[network]}`, async () => { const made = await api.post('/api/posts', { network, topic: idea.topic, text: idea.text }); ctx.go(`#/content/${made.id}`); }, { name: `Use "${idea.topic}" for ${NETWORK[network]}` });
  return { title: 'Content', node: h('div', { class: 'stack' }, views('ideas'), note('These ideas are made from your profile and your ideal customer. Clientloom invents no facts: whatever only you can know is marked with [add: …] and has to be written before a post can be approved.'), h('div', { class: 'columns' }, items.map((i) => section(i.topic, h('p', { class: 'lines quote' }, i.text), bar(take(i, 'linkedin'), take(i, 'instagram')))))) };
}

function editor(ctx, post, limits, ai) {
  const counter = h('p', { class: 'help', role: 'status' });
  let f;
  const count = () => {
    const v = f.read();
    const limit = limits[v.network];
    const tags = (v.text.match(/(?<![\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu) ?? []).length;
    replace(counter, h('span', { class: v.text.length > limit.text ? 'late' : null }, `${number(v.text.length)} of ${number(limit.text)} characters`), ', ', h('span', { class: tags > limit.hashtags ? 'late' : null }, `${tags} of ${limit.hashtags} hashtags`), v.network === 'instagram' ? '. Instagram needs a picture and shows no links.' : '. LinkedIn posts are published with text and link, without a picture.');
  };
  f = form({
    fields: [{ name: 'network', label: 'Network', type: 'select', options: Object.entries(NETWORK) }, { name: 'planned_at', label: 'Day and time', type: 'datetime', optional: true, help: `Time zone ${general.time_zone}` }, { name: 'topic', label: 'Topic', max: 300, wide: true, help: 'For you, and as the title of a link on LinkedIn.' }, { name: 'text', label: 'Text', type: 'textarea', rows: 12, max: 6000 }, { element: h('div', { class: 'wide' }, counter) },
      { name: 'link', label: 'Link', optional: true, placeholder: 'https://', help: 'Only for LinkedIn.' }, { name: 'image_url', label: 'Address of the picture', optional: true, placeholder: 'https://www.example.com/picture.jpg', help: 'Only for Instagram: a JPEG file that everybody can open on the internet.' }],
    values: post, label: post.id ? 'Save' : 'Create draft',
    submit: async (values) => {
      const saved = post.id ? await api.patch(`/api/posts/${post.id}`, values) : await api.post('/api/posts', values);
      message('The post is saved.');
      if (post.id) await ctx.refresh(); else ctx.go(`#/content/${saved.id}`);
    },
    extra: [ai.available && button('Draft by Claude', async () => {
      const values = f.read();
      const made = await formDialog('Draft by Claude', { text: 'The text replaces what is in the field. Nothing is saved or published. This can take a minute.', fields: [{ name: 'topic', label: 'What is the post about?', type: 'textarea', rows: 3, required: true, max: 500 }, { name: 'language', label: 'Language', type: 'select', options: ['English', 'German', 'French', 'Spanish', 'Italian', 'Dutch'] }], values: { topic: values.topic }, label: 'Write a draft', submit: (v) => api.post('/api/ai/post', { ...v, network: values.network }) });
      if (!made) return;
      f.field('text').input.value = made.text;
      f.element.dispatchEvent(new Event('input'));
    })],
  });
  f.element.addEventListener('input', count);
  f.element.addEventListener('change', count);
  count();
  return f.element;
}

async function create(ctx) {
  const [limits, ai] = await Promise.all([api.get('/api/posts/limits'), api.get('/api/ai')]);
  const on = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.on ?? '') ? new Date(zonedToUtc(ctx.query.on, '10:00', general.time_zone)).toISOString() : null;
  return { title: 'New post', node: h('div', { class: 'stack' }, section(null, editor(ctx, { network: 'linkedin', planned_at: on }, limits, ai))) };
}

async function show(ctx) {
  const [p, limits, ai] = await Promise.all([api.get(`/api/posts/${Number(ctx.params.id)}`), api.get('/api/posts/limits'), api.get('/api/ai')]);
  const act = (path, body, text) => async () => { await api.post(`/api/posts/${p.id}/${path}`, body); message(text); await ctx.refresh(); };
  const other = p.network === 'linkedin' ? 'instagram' : 'linkedin';
  const ready = !p.problems.length && p.planned_at && ['draft', 'failed'].includes(p.status) && !p.is_sample;
  const copy = button('Copy the text', () => copyText(p.text));
  const byHand = button('I have published it', async () => {
    if (await formDialog('Published by hand', { fields: [{ name: 'public_url', label: 'Address of the post', optional: true, wide: true, placeholder: 'https://' }], label: 'Mark as published', submit: (v) => api.post(`/api/posts/${p.id}/published`, v) })) { message('Marked as published.'); await ctx.refresh(); }
  }, { kind: 'main' });
  const fixed = ['published', 'publishing', 'unclear'].includes(p.status);
  if (p.status === 'publishing') ctx.every(3000, async () => { if ((await api.get(`/api/posts/${p.id}`, { background: true })).status !== 'publishing') await ctx.refresh(); });
  return {
    title: title(p),
    node: h('div', { class: 'stack' },
      section(null, h('div', { class: 'headline' }, tag(NETWORK[p.network]), tag(STATUS[p.status], TONE[p.status]), sampleTag(p), p.planned_at && h('span', { class: 'muted' }, p.status === 'published' ? `published ${when(p.published_at)}` : `planned for ${when(p.planned_at)}`), p.status === 'approved' && p.approved_by_name && h('span', { class: 'muted' }, `approved by ${p.approved_by_name}`)),
        p.detail && note(p.detail, ['failed'].includes(p.status) ? 'madder' : 'weld'), p.public_url && h('p', external(p.public_url, 'Open the post')),
        p.is_sample ? h('p', { class: 'muted' }, 'This is sample data and is never published.') : p.problems.length > 0 ? h('div', h('p', 'Before the approval:'), h('ul', { class: 'bullets' }, p.problems.map((x) => h('li', x)), !p.planned_at && h('li', 'Choose day and time.'))) : !p.planned_at && !fixed && h('p', 'Choose day and time before the approval.'),
        !fixed && !p.connected && h('p', { class: 'muted' }, `No access to ${NETWORK[p.network]} is stored. At the planned time the post is offered for copying.`),
        bar(ready && (ctx.admin ? button('Approve', async () => { if (await confirm('Approve this post?', `It is ${p.connected ? 'published' : 'offered for copying'} ${when(p.planned_at)} exactly as shown here. A change ends the approval.`, 'Approve')) await act('approve', { version: p.updated_at }, 'The post is approved.')(); }, { kind: 'main' }) : h('span', { class: 'muted' }, 'An administrator has to approve it.')),
          p.status === 'ready_to_copy' && byHand, ['approved', 'ready_to_copy'].includes(p.status) && button('Withdraw the approval', act('withdraw', {}, 'The approval is withdrawn.')), p.status === 'approved' && !p.connected && byHand,
          p.status === 'unclear' && (ctx.admin ? [button('It is visible', act('resolve', { decision: 'published' }, 'Saved.'), { kind: 'main' }), button('It is not visible', act('resolve', { decision: 'not_published' }, 'The post is a draft again.'))] : h('span', { class: 'muted' }, 'An administrator decides this.')),
          p.text && copy, button(`Copy for ${NETWORK[other]}`, async () => { const made = await api.post(`/api/posts/${p.id}/copy`, { network: other }); message('A new draft was created.'); ctx.go(`#/content/${made.id}`); }),
          p.status !== 'publishing' && button('Delete', async () => { if (await confirm('Delete this post?', p.status === 'published' ? 'It is deleted only here. The post in the network stays.' : 'The text is deleted. This cannot be undone.', 'Delete post', { kind: 'danger' })) { await api.del(`/api/posts/${p.id}`); message('The post is deleted.'); ctx.go('#/content'); } }, { kind: 'danger' }))),
      section(null, fixed ? [h('p', { class: 'lines quote' }, p.text), p.link && h('p', external(p.link)), p.image_url && h('p', external(p.image_url, 'Picture'))] : [p.status === 'approved' && note('A change ends the approval.'), editor(ctx, p, limits, ai)])),
  };
}
export const routes = [{ path: '/content', nav: 'content', render: calendar }, { path: '/content/ideas', nav: 'content', render: ideas }, { path: '/content/new', nav: 'content', render: create }, { path: '/content/:id', nav: 'content', render: show }];
