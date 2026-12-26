import { api, query } from '../api.js';
import { external, h, replace } from '../dom.js';
import { number, plural, when } from '../format.js';
import { TARGET, TONE } from '../labels.js';
import { bar, button, confirm, empty, form, link, message, note, pager, section, table, tabs, tag } from '../ui.js';

const views = (counts, current) => tabs([{ key: 'websites', label: 'Websites', href: '#/research' }, { key: 'search', label: 'Search', href: '#/research/search' }], current);

function queue(ctx, data) {
  if (!data.total) return empty(data.status ? 'No website has this state.' : 'No website has been added yet. Paste the addresses of companies above; Clientloom then reads their public pages one after the other.');
  return [table([
    { label: 'Website', render: (t) => external(t.url, t.domain) },
    { label: 'State', render: (t) => tag(TARGET[t.status], TONE[t.status]) },
    { label: 'Result', render: (t) => (t.company_id && t.status === 'done' ? [h('a', { href: `#/companies/${t.company_id}` }, t.company_name), h('span', { class: 'muted' }, ` ${plural(t.pages_read, 'page')} read`)] : t.detail) },
    { label: 'Points', align: 'n', render: (t) => (t.status === 'done' && t.score !== null ? number(t.score) : '') },
    { label: 'Finished', render: (t) => when(t.finished_at), extra: true },
    { label: '', render: (t) => t.status !== 'running' && h('div', { class: 'row-actions' }, t.status !== 'waiting' && button('Read again', async () => { await api.post(`/api/research/targets/${t.id}/again`); await ctx.refresh(); }, { kind: 'quiet', name: `Read ${t.domain} again` }),
      button('Remove', async () => { if (await confirm('Remove from the list?', `${t.domain} is removed from this list. A company that was already created stays.`, 'Remove')) { await api.del(`/api/research/targets/${t.id}`); await ctx.refresh(); } }, { kind: 'quiet', name: `Remove ${t.domain}` })) },
  ], data.items, { label: 'Websites' }), pager(data, (page) => `#/research${query({ status: data.status, page })}`)];
}

async function websites(ctx) {
  const load = async () => ({ ...(await api.get(`/api/research/targets${query({ status: ctx.query.status, page: ctx.query.page })}`)), status: ctx.query.status });
  let data = await load();
  const list = h('div');
  const summary = h('div');
  const add = form({
    label: 'Add websites', fields: [{ name: 'text', label: 'Addresses of company websites', type: 'textarea', rows: 4, required: true, placeholder: 'https://www.example.com\nexample.org', help: 'One per line, at most 500 at once. Clientloom reads up to eight public pages of each website, obeys robots.txt and waits between the pages. Social networks are never read.' }],
    submit: async ({ text }) => {
      const result = await api.post('/api/research/targets', { text });
      const parts = [result.added.length && `${plural(result.added.length, 'website')} added`, result.known.length && `${number(result.known.length)} already known`].filter(Boolean);
      if (parts.length) message(`${parts.join(', ')}.`);
      if (result.refused.length) message(`Not added: ${result.refused.slice(0, 5).map((r) => `${r.input} (${r.reason})`).join('; ')}`, 'bad');
      if (result.added.length) await api.post('/api/research/run').catch((error) => message(error.message, 'bad'));
      await ctx.refresh();
    },
  });
  const show = () => {
    const c = data.counts;
    const total = Object.values(c).reduce((a, b) => a + b, 0);
    replace(summary, h('nav', { class: 'chips', 'aria-label': 'State' }, [['', 'All', total], ['waiting', 'Waiting', c.waiting], ['done', 'Read', c.done], ['failed', 'Not readable', c.failed]].map(([key, label, n]) => h('a', { href: `#/research${query({ status: key })}`, 'aria-current': (ctx.query.status ?? '') === key ? 'true' : null }, `${label} ${number(n ?? 0)}`))),
      c.waiting > 0 && !c.running && button('Start reading now', async () => { await api.post('/api/research/run'); message('Reading has started.'); await update(); }));
    replace(list, queue(ctx, data));
  };
  let last = '';
  async function update() {
    const next = await load();
    if (!ctx.isCurrent()) return;
    const key = JSON.stringify(next);
    if (key === last || list.contains(document.activeElement)) return;
    last = key;
    data = next;
    show();
  }
  show();
  ctx.every(3000, update);
  return { title: 'Research', node: h('div', { class: 'stack' }, views(data.counts, 'websites'), section('Add companies', add.element), section('Websites', h('div', { class: 'split' }, summary), list)) };
}

async function search(ctx) {
  const results = h('div');
  const chosen = new Set();
  const run = async (q, page) => {
    const answer = await api.post('/api/research/search', { q, page });
    chosen.clear();
    const usable = answer.items.filter((i) => !i.company && !i.queued && !i.refused);
    replace(results, section('Results', answer.items.length ? [
      table([
        { label: 'Website', render: (r) => [external(r.url, r.title || r.domain), h('div', { class: 'muted small' }, r.domain)] },
        { label: 'Description', render: (r) => r.description, extra: true },
        { label: 'State', render: (r) => (r.company ? h('a', { href: `#/companies/${r.company.id}` }, 'Already a company') : r.queued ? 'In the list' : r.refused ? 'Social network, not read' : r.directory ? 'Probably a directory' : 'New') },
      ], answer.items, { label: 'Search results', select: { has: (r) => chosen.has(r.url), name: (r) => r.domain, toggle: (r, yes) => { if (yes && usable.includes(r)) chosen.add(r.url); else chosen.delete(r.url); } } }),
      bar(button('Add chosen websites', async () => {
        if (!chosen.size) { message('Choose at least one new website first.', 'bad'); return; }
        const result = await api.post('/api/research/targets', { urls: [...chosen], origin: 'search' });
        message(`${plural(result.added.length, 'website')} added.`);
        ctx.go('#/research');
      }, { kind: 'main' }), page > 0 && button('Previous results', () => run(q, page - 1)), answer.more && button('More results', () => run(q, page + 1))),
    ] : empty('Nothing was found. Try other words, for example the industry and a city.')));
  };
  const f = form({ track: false, label: 'Search', fields: [{ name: 'q', label: 'Search the web for companies', type: 'search', required: true, max: 400, wide: true, placeholder: 'dentist Cologne', help: 'Uses Brave Search with your own key. The results are only websites; nothing is read before you add them.' }], submit: ({ q }) => run(q, 0) });
  let ready = true;
  if (ctx.admin) ready = (await api.get('/api/settings')).secrets.brave_key;
  return { title: 'Research', node: h('div', { class: 'stack' }, views({}, 'search'), !ready && note(['No key for Brave Search is stored. ', link('Add a key', '#/settings/services', 'textlink'), ' or paste websites directly.'], 'weld'), section(null, f.element), results) };
}
export const routes = [{ path: '/research', nav: 'research', render: websites }, { path: '/research/search', nav: 'research', render: search }];
