import { api, query, saveFile } from '../api.js';
import { external, h, replace } from '../dom.js';
import { countryName, dateOf, formatMoney, number, plural, when } from '../format.js';
import { COMPANY_STAGE, CONFIDENCE, DEAL_STAGE, FACT, LEGAL, LEVEL, NOTE, SOURCE, TONE } from '../labels.js';
import { bar, button, confirm, dialog, empty, facts, fail, filters, form, formDialog, link, message, pager, sampleTag, section, table, tag } from '../ui.js';
import { contactFields } from './contacts.js';
import { newDeal } from './pipeline.js';
import { newTask, taskList } from './tasks.js';

const stageOptions = Object.entries(COMPANY_STAGE);
export const companyFields = () => [
  { name: 'name', label: 'Name', required: true, max: 200 }, { name: 'website', label: 'Website', max: 500, placeholder: 'www.example.com' }, { name: 'industry', label: 'Industry', max: 120 }, { name: 'phone', label: 'Telephone', max: 60 },
  { name: 'city', label: 'City', max: 120 }, { name: 'country', label: 'Country', type: 'country', help: 'Decides which rules for advertising apply.' }, { name: 'address', label: 'Postal address', type: 'textarea', rows: 2, max: 400 }, { name: 'description', label: 'Description', type: 'textarea', rows: 3, max: 4000 },
  { name: 'tags', label: 'Tags', type: 'words', rows: 2, help: 'One per line.' },
];
const points = (c) => h('span', { class: 'points', title: 'Points for how well the company fits, at most 100' }, h('span', { class: 'meter', 'aria-hidden': 'true' }, meter(c.score)), number(c.score));
function meter(score) {
  const fill = h('span');
  fill.style.width = `${score}%`;
  return fill;
}

async function list(ctx) {
  const [data, tags] = await Promise.all([api.get(`/api/companies${query(ctx.query)}`), api.get('/api/tags')]);
  const filtered = ['q', 'stage', 'tag', 'min_score'].some((k) => ctx.query[k]);
  const create = async () => {
    const made = await formDialog('New company', { wide: true, fields: companyFields(), label: 'Create company', submit: (values) => api.post('/api/companies', values) });
    if (made) ctx.go(`#/companies/${made.id}`);
  };
  return {
    title: 'Companies',
    node: h('div', { class: 'stack' },
      bar(button('New company', create, { kind: 'main' }), link('Import from a file', '#/import'), button('Save as CSV', async () => saveFile(await api.get('/api/export/companies'), 'clientloom-companies.csv')), link('Find duplicates', '#/duplicates')),
      section(null, filters([
        { name: 'q', label: 'Search', type: 'search', placeholder: 'Name, city, industry' }, { name: 'stage', label: 'State', type: 'select', options: [['', 'All'], ...stageOptions] },
        { name: 'tag', label: 'Tag', type: 'select', options: [['', 'All'], ...tags.items.map((t) => [t.name, `${t.name} (${t.n})`])] }, { name: 'min_score', label: 'At least', type: 'select', options: [['', 'any points'], ['20', '20 points'], ['40', '40 points'], ['60', '60 points'], ['80', '80 points']] },
        { name: 'sort', label: 'Order', type: 'select', options: [['', 'Best first'], ['name', 'Name'], ['newest', 'Newest first'], ['researched', 'Last read']] },
      ], ctx.query, (values) => ctx.filter(values)),
      data.items.length ? [table([
        { label: 'Company', render: (c) => [h('a', { href: `#/companies/${c.id}` }, c.name), ' ', sampleTag(c), c.domain && h('div', { class: 'muted small' }, c.domain)] },
        { label: 'Points', render: points }, { label: 'State', render: (c) => tag(COMPANY_STAGE[c.stage], TONE[c.stage]) }, { label: 'Industry', key: 'industry' }, { label: 'Place', render: (c) => [c.city, countryName(c.country)].filter(Boolean).join(', ') },
        { label: 'Contacts', align: 'n', render: (c) => number(c.contact_count), extra: true }, { label: 'Tags', render: (c) => c.tags.length > 0 && c.tags.map((t) => [tag(t), ' ']), extra: true },
      ], data.items, { label: 'Companies' }), pager(data, (page) => `#/companies${query({ ...ctx.query, page })}`)]
        : filtered ? empty('No company fits these filters.', button('Show all companies', () => ctx.filter({}))) : empty('There are no companies yet. Let websites be read, import a file or enter a company by hand.', link('Add websites', '#/research', 'button main'), link('Import from a file', '#/import')))),
  };
}

function people(ctx, c) {
  const add = async () => {
    if (await formDialog('New contact', { wide: true, fields: contactFields(), values: { legal_basis: 'undecided', source: '' }, label: 'Create contact', submit: (values) => api.post('/api/contacts', { ...values, company_id: c.id }) })) { message('The contact is created.'); await ctx.refresh(); }
  };
  return section('People and addresses', c.contacts.length ? table([
    { label: 'Contact', render: (k) => [h('a', { href: `#/contacts/${k.id}` }, [k.first_name, k.last_name].filter(Boolean).join(' ') || k.email), k.role && h('div', { class: 'muted small' }, k.role)] },
    { label: 'Level', render: (k) => (k.kind === 'general' ? tag('General address') : k.level && k.level !== 'other' && tag(LEVEL[k.level], 'indigo')) }, { label: 'E-mail', key: 'email' }, { label: 'Legal basis', render: (k) => tag(LEGAL[k.legal_basis], TONE[k.legal_basis]) },
    { label: 'Origin', extra: true, render: (k) => (k.source_url ? external(k.source_url, SOURCE(k.source)) : SOURCE(k.source)) },
  ], c.contacts, { label: 'Contacts' }) : h('p', { class: 'muted' }, 'No contact is known. Clientloom adds only people and addresses that stand on the website; it never guesses addresses.'), bar(button('New contact', add)));
}

function history(ctx, c) {
  const f = form({
    label: 'Add', kind: '', fields: [{ name: 'kind', label: 'Kind', type: 'select', options: ['note', 'call', 'meeting', 'email'].map((k) => [k, NOTE[k]]) }, { name: 'text', label: 'What happened?', type: 'textarea', rows: 2, required: true, max: 5000 }],
    submit: async (values) => { await api.post('/api/notes', { ...values, company_id: c.id }); await ctx.refresh(); },
  });
  return section('History', f.element, c.notes.length ? h('ol', { class: 'history' }, c.notes.map((n) => h('li', { class: n.kind }, h('p', { class: 'muted small' }, `${when(n.created_at)} · ${NOTE[n.kind]}${n.user_name ? ` · ${n.user_name}` : ''}`,
    n.kind !== 'system' && (ctx.admin || n.user_id === ctx.user.id) && button('Delete', async () => { if (await confirm('Delete this entry?', n.text.slice(0, 200), 'Delete entry', { kind: 'danger' })) { await api.del(`/api/notes/${n.id}`); await ctx.refresh(); } }, { kind: 'quiet' })), h('p', { class: 'lines' }, n.text)))) : h('p', { class: 'muted' }, 'Nothing has happened yet.'));
}

async function summarise(ctx, c) {
  const saved = await dialog(`Summary by Claude: ${c.name}`, (close) => {
    const box = h('div', h('p', { class: 'muted', role: 'status' }, 'Claude reads the stored pages. This can take a minute …'));
    api.post('/api/ai/summary', { company_id: c.id }).then((a) => {
      const text = `${a.summary}\n\n${a.needs.length ? `Possible needs:\n${a.needs.map((n) => `- ${n}`).join('\n')}\n\n` : ''}Idea for the first contact: ${a.approach}`;
      replace(box, h('p', { class: 'lines' }, text), h('p', { class: 'muted small' }, 'Written by an artificial intelligence. Please check it before you rely on it.'), bar(button('Save in the history', async () => { await api.post('/api/notes', { company_id: c.id, text: `Summary by Claude\n${text}`.slice(0, 5000) }); close(true); }, { kind: 'main' })));
    }, (error) => replace(box, h('p', { class: 'error' }, error.message)));
    return box;
  }, { wide: true });
  if (saved) await ctx.refresh();
}

async function show(ctx) {
  const [c, ai] = await Promise.all([api.get(`/api/companies/${Number(ctx.params.id)}`), api.get('/api/ai')]);
  const stage = h('select', { 'aria-label': 'State', on: { change: async () => { try { await api.patch(`/api/companies/${c.id}`, { stage: stage.value }); message('Saved.'); await ctx.refresh(); } catch (error) { fail(error); } } } }, stageOptions.map(([key, label]) => h('option', { value: key, selected: key === c.stage }, label)));
  const byKind = Object.entries(FACT).map(([kind, label]) => [label, c.facts.filter((f) => f.kind === kind)]).filter(([, list]) => list.length);
  const readAgain = async () => {
    const result = await api.post('/api/research/targets', { urls: [c.website] });
    if (result.refused.length) { message(result.refused[0].reason, 'bad'); return; }
    if (result.known.length) await api.post(`/api/research/targets/${result.known[0].id}/again`);
    await api.post('/api/research/run');
    message('The website is being read. The result appears here afterwards.');
    let rounds = 0;
    ctx.every(3000, async () => { rounds += 1; const now = await api.get(`/api/companies/${c.id}`, { background: true }); if (rounds < 100 && ctx.isCurrent() && now.researched_at !== c.researched_at) await ctx.refresh(); });
  };
  return {
    title: c.name,
    node: h('div', { class: 'stack' },
      bar(button('Change', async () => { if (await formDialog('Change company', { wide: true, fields: companyFields(), values: c, submit: (values) => api.patch(`/api/companies/${c.id}`, values) })) await ctx.refresh(); }, { kind: 'main' }),
        c.website && button(c.researched_at ? 'Read website again' : 'Read website', readAgain), ai.available && button('Summary by Claude', () => summarise(ctx, c)), button('New deal', () => newDeal(ctx, { company: c })), button('New task', () => newTask(ctx, { company_id: c.id })),
        button('Delete', async () => { if (await confirm(`Delete ${c.name}?`, `${plural(c.contacts.length, 'contact')}, ${plural(c.deals.length, 'deal')} and the whole history are deleted too. This cannot be undone.`, 'Delete company', { kind: 'danger' })) { await api.del(`/api/companies/${c.id}`); message('The company is deleted.'); ctx.go('#/companies'); } }, { kind: 'danger' })),
      h('div', { class: 'columns uneven' },
        h('div', { class: 'stack' }, people(ctx, c), c.deals.length > 0 && section('Deals', h('ul', { class: 'rows' }, c.deals.map((d) => h('li', h('a', { href: `#/pipeline/${d.id}` }, d.title), h('span', { class: 'muted' }, ` ${DEAL_STAGE[d.stage]}, ${formatMoney(d.value_minor, d.currency)}`))))),
          c.tasks.length > 0 && section('Tasks', taskList(ctx, c.tasks)), history(ctx, c)),
        h('div', { class: 'stack' },
          section(null, h('div', { class: 'headline' }, sampleTag(c), stage, c.tags.filter((t) => !(c.is_sample && t === 'Sample')).map((t) => tag(t))), facts([['Website', c.website && external(c.website, c.domain)], ['Industry', c.industry], ['Address', c.address && h('span', { class: 'lines' }, c.address)], ['Place', [c.city, countryName(c.country)].filter(Boolean).join(', ')], ['Telephone', c.phone], ['Description', c.description], ['Origin', SOURCE(c.source)], ['Last read', c.researched_at && when(c.researched_at)]])),
          section(`${number(c.score)} of 100 points`, c.score_reasons.length ? h('ul', { class: 'reasons' }, c.score_reasons.map((r) => h('li', h('strong', `+${r.points}`), ` ${r.text}`))) : h('p', { class: 'muted' }, 'Nothing fits the description of your ideal customer yet.'), ctx.admin && bar(link('Describe the ideal customer', '#/settings/ideal', 'textlink'))),
          byKind.length > 0 && section('Found on the website', byKind.map(([label, list]) => h('details', { open: list.length <= 6 }, h('summary', `${label} (${list.length})`), h('ul', { class: 'found' }, list.map((f) => h('li', h('span', { class: 'lines' }, f.value), f.detail && h('span', { class: 'muted' }, ` ${f.detail}`), h('div', { class: 'muted small' }, external(f.source_url, 'Source'), ` · ${dateOf(f.found_at)} · ${CONFIDENCE[f.confidence]}`))))))),
          c.pages.length > 0 && section('Pages read', h('ul', { class: 'found' }, c.pages.map((p) => h('li', external(p.url, new URL(p.url).pathname), h('span', { class: 'muted' }, ` ${p.outcome}, ${dateOf(p.fetched_at)}`)))))))),
  };
}

async function duplicates(ctx) {
  const data = await api.get('/api/duplicates');
  const side = (c) => h('div', h('a', { href: `#/companies/${c.id}` }, c.name), h('div', { class: 'muted small' }, [c.domain, c.city, c.phone].filter(Boolean).join(' · ') || 'no further data'));
  const merge = async (keep, remove) => {
    if (!(await confirm(`Keep ${keep.name}?`, `All contacts, notes and deals of "${remove.name}" move to "${keep.name}". Then "${remove.name}" is removed. This cannot be undone.`, 'Merge'))) return;
    await api.post('/api/duplicates/merge', { keep: keep.id, remove: remove.id });
    message('The companies are merged.');
    await ctx.refresh();
  };
  return {
    title: 'Possible duplicates',
    node: h('div', { class: 'stack' }, section(null, data.items.length ? h('ul', { class: 'pairs' }, data.items.map(({ reason, companies: [a, b] }) => h('li', h('p', { class: 'muted small' }, reason), h('div', { class: 'pair' }, side(a), side(b)), bar(button(`Keep "${a.name}"`, () => merge(a, b)), button(`Keep "${b.name}"`, () => merge(b, a)), button('These are different', async () => { await api.post('/api/duplicates/distinct', { a: a.id, b: b.id }); await ctx.refresh(); }, { kind: 'quiet' }))))) : empty('No duplicates were found.', link('Back to the companies', '#/companies')), data.total > data.items.length && h('p', { class: 'muted' }, `${number(data.total)} pairs in total; the first ${data.items.length} are shown.`))),
  };
}
export const routes = [{ path: '/companies', nav: 'companies', render: list }, { path: '/companies/:id', nav: 'companies', render: show }, { path: '/duplicates', nav: 'companies', render: duplicates }];
