import { api, query, saveFile } from '../api.js';
import { external, h } from '../dom.js';
import { countryName, number, plural, when } from '../format.js';
import { LEGAL, LEGAL_HELP, LEVEL, SOURCE, TONE } from '../labels.js';
import { newDeal } from './pipeline.js';
import { record } from './replies.js';
import { bar, button, confirm, empty, facts, filters, formDialog, link, message, note, pager, sampleTag, section, table, tag } from '../ui.js';

const legalFields = [{ name: 'legal_basis', label: 'Legal basis for writing', type: 'select', options: Object.entries(LEGAL), help: LEGAL_HELP }, { name: 'legal_note', label: 'Note', max: 500, wide: true, help: 'For consent: when and how was it given?' }];
export const contactFields = () => [
  { name: 'kind', label: 'Kind', type: 'select', options: [['person', 'Person'], ['general', 'General address, such as info@']] }, { name: 'role', label: 'Role', max: 150, placeholder: 'Managing director' },
  { name: 'first_name', label: 'First name', max: 100 }, { name: 'last_name', label: 'Last name', max: 100 }, { name: 'email', label: 'E-mail address', type: 'email' }, { name: 'phone', label: 'Telephone', max: 60 },
  ...legalFields, { name: 'source', label: 'Where does the data come from?', max: 300, wide: true, placeholder: 'Business card, trade fair in March', help: 'People may ask you this.' },
];

async function setLegal(ctx, ids) {
  const done = await formDialog(`Legal basis for ${plural(ids.length, 'contact')}`, { fields: legalFields, values: { legal_basis: 'consent' }, submit: (values) => api.post('/api/contacts/legal', { ids, ...values }) });
  if (done) { message(`Saved for ${plural(done.changed, 'contact')}.`); return true; }
  return false;
}

async function addToCampaign(ctx) {
  const items = (await api.get('/api/campaigns')).items.filter((c) => !c.is_sample && c.status !== 'finished');
  const done = await formDialog(`Add ${plural(chosen.size, 'contact')} to a campaign`, {
    fields: [{ name: 'campaign', label: 'Campaign', type: 'select', options: [...items.map((c) => [c.id, `${c.name}${c.status === 'running' ? ' (running; it pauses until a new approval)' : ''}`]), [null, 'New campaign']] }, { name: 'name', label: 'Name of the new campaign', max: 150, optional: true }], label: 'Add',
    submit: async ({ campaign, name }) => {
      const id = campaign ?? (await api.post('/api/campaigns', { name })).id;
      return { id, ...(await api.post(`/api/campaigns/${id}/recipients`, { contact_ids: [...chosen.keys()] })) };
    },
  });
  if (!done) return;
  chosen.clear();
  message(`${plural(done.added, 'contact')} added${done.known ? `, ${number(done.known)} already there` : ''}.`);
  ctx.go(`#/campaigns/${done.id}/recipients`);
}

/** Chosen contacts stay chosen while somebody turns the pages. */
const chosen = new Map();
async function list(ctx) {
  const [data, tags] = await Promise.all([api.get(`/api/contacts${query(ctx.query)}`), api.get('/api/tags')]);
  const filtered = Object.keys(ctx.query).some((k) => k !== 'page');
  const count = h('span', { role: 'status' });
  const actions = h('div', { class: 'bar chosen' }, count, button('Set legal basis', async () => { if (await setLegal(ctx, [...chosen.keys()])) { chosen.clear(); await ctx.refresh(); } }, { kind: 'main' }), button('Add to a campaign', () => addToCampaign(ctx)), button('Choose nothing', async () => { chosen.clear(); await ctx.refresh(); }, { kind: 'quiet' }));
  const update = () => { actions.hidden = !chosen.size; count.textContent = `${plural(chosen.size, 'contact')} chosen`; };
  update();
  return {
    title: 'Contacts',
    node: h('div', { class: 'stack' }, bar(link('Import from a file', '#/import'), button('Save as CSV', async () => saveFile(await api.get('/api/export/contacts'), 'clientloom-contacts.csv'))),
      section(null, filters([
        { name: 'q', label: 'Search', type: 'search', placeholder: 'Name, role, company' }, { name: 'level', label: 'Level', type: 'select', options: [['', 'All'], ...Object.entries(LEVEL)] }, { name: 'legal_basis', label: 'Legal basis', type: 'select', options: [['', 'All'], ...Object.entries(LEGAL)] },
        { name: 'tag', label: 'Tag of the company', type: 'select', options: [['', 'All'], ...tags.items.map((t) => [t.name, t.name])] }, { name: 'min_score', label: 'At least', type: 'select', options: [['', 'any points'], ['20', '20 points'], ['40', '40 points'], ['60', '60 points']] },
        { name: 'with_email', label: 'With e-mail address', type: 'select', options: [['', 'All'], ['1', 'Only with address']] },
      ], ctx.query, (values) => ctx.filter(values)), actions,
      data.items.length ? [table([
        { label: 'Contact', render: (k) => [h('a', { href: `#/contacts/${k.id}` }, k.display_name), ' ', sampleTag(k), k.role && h('div', { class: 'muted small' }, k.role)] },
        { label: 'Level', render: (k) => (k.kind === 'general' ? tag('General address') : k.level && k.level !== 'other' && tag(LEVEL[k.level], 'indigo')) }, { label: 'Company', render: (k) => h('a', { href: `#/companies/${k.company_id}` }, k.company_name) },
        { label: 'E-mail', key: 'email' }, { label: 'Legal basis', render: (k) => tag(LEGAL[k.legal_basis], TONE[k.legal_basis]) }, { label: 'Points', align: 'n', render: (k) => number(k.company_score), extra: true },
      ], data.items, { label: 'Contacts', select: { has: (k) => chosen.has(k.id), name: (k) => k.display_name, toggle: (k, yes) => { if (yes) chosen.set(k.id, k.display_name); else chosen.delete(k.id); update(); } } }), pager(data, (page) => `#/contacts${query({ ...ctx.query, page })}`)]
        : filtered ? empty('No contact fits these filters.', button('Show all contacts', () => ctx.filter({}))) : empty('There are no contacts yet. They are found on the websites of companies, or you import or enter them.', link('Add websites', '#/research', 'button main'), link('Import from a file', '#/import')))),
  };
}

async function show(ctx) {
  const k = await api.get(`/api/contacts/${Number(ctx.params.id)}`);
  const blocked = k.email && (await api.get(`/api/suppression${query({ check: k.email, pageSize: 1 })}`)).checked.reason;
  const change = async () => { if (await formDialog('Change contact', { wide: true, fields: contactFields().filter((f) => f.name !== 'source').concat({ name: 'level', label: 'Level', type: 'select', options: [[null, 'Not known'], ...Object.entries(LEVEL)] }), values: k, submit: (values) => api.patch(`/api/contacts/${k.id}`, values) })) await ctx.refresh(); };
  return {
    title: k.display_name,
    node: h('div', { class: 'stack' }, blocked && note('This address is on the do-not-contact list. Campaigns never write to it.', 'weld'),
      bar(button('Change', change, { kind: 'main' }), button('Set legal basis', async () => { if (await setLegal(ctx, [k.id])) await ctx.refresh(); }),
        button('Record a reply', () => record(ctx, k)), button('New deal', () => newDeal(ctx, { company: k.company, contactId: k.id })),
        k.email && !blocked && button('Do not contact any more', async () => { if (await confirm('Never write to this address again?', `${k.email} is put on the do-not-contact list and leaves all campaigns.`, 'Put on the list')) { await api.post('/api/suppression', { value: k.email }); message('The address is on the do-not-contact list.'); await ctx.refresh(); } }),
        button('Delete', async () => { if (await confirm(`Delete ${k.display_name}?`, ['The contact, messages and replies are deleted. This cannot be undone.', 'If the person asked for deletion, use "Requests about personal data" on the page Do not contact: then the person is also not collected again.'], 'Delete contact', { kind: 'danger' })) { await api.del(`/api/contacts/${k.id}`); message('The contact is deleted.'); ctx.go(`#/companies/${k.company_id}`); } }, { kind: 'danger' })),
      h('div', { class: 'columns' },
        section(null, h('div', { class: 'headline' }, sampleTag(k), k.kind === 'general' ? tag('General address') : k.level && tag(LEVEL[k.level], 'indigo')), facts([['Company', h('a', { href: `#/companies/${k.company.id}` }, k.company.name)], ['Role', k.role], ['E-mail', k.email && h('a', { href: `mailto:${encodeURIComponent(k.email).replace('%40', '@')}` }, k.email)], ['Telephone', k.phone], ['Country', countryName(k.company.country)]])),
        section('Why may we write?', h('p', tag(LEGAL[k.legal_basis], TONE[k.legal_basis])), k.legal_note && h('p', { class: 'lines' }, k.legal_note), h('p', { class: 'muted small' }, LEGAL_HELP), facts([['Data from', k.source_url ? external(k.source_url, SOURCE(k.source)) : SOURCE(k.source)], ['Collected', when(k.source_at)]]))),
      k.facts.length > 0 && section('Found on the website', h('ul', { class: 'found' }, k.facts.map((f) => h('li', f.value, h('span', { class: 'muted' }, ` ${f.detail} `), external(f.source_url, 'Source')))))),
  };
}

export const routes = [{ path: '/contacts', nav: 'contacts', render: list }, { path: '/contacts/:id', nav: 'contacts', render: show }];
