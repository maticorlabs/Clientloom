import { api, query, saveFile } from '../api.js';
import { h, replace } from '../dom.js';
import { dateOf, plural } from '../format.js';
import { SUPPRESSION } from '../labels.js';
import { button, confirm, empty, form, formDialog, message, note, pager, section, table, tabs, tag } from '../ui.js';

const views = (ctx, current) => ctx.admin && tabs([{ key: 'list', label: 'Do-not-contact list', href: '#/do-not-contact' }, { key: 'privacy', label: 'Requests about personal data', href: '#/do-not-contact/requests' }], current);

async function render(ctx) {
  const data = await api.get(`/api/suppression${query({ page: ctx.query.page })}`);
  const add = form({
    label: 'Add', fields: [{ name: 'value', label: 'E-mail address or domain', required: true, max: 254, placeholder: 'name@firm.example or firm.example' }, { name: 'note', label: 'Note', optional: true, max: 300 }],
    submit: async (values) => { await api.post('/api/suppression', values); message('Added. Campaigns no longer write there.'); await ctx.refresh(); },
  });
  const answer = h('p', { role: 'status' });
  const lookUp = form({
    track: false, label: 'Check', kind: '', fields: [{ name: 'check', label: 'Is this address on the list?', type: 'email', required: true }], after: answer,
    submit: async ({ check }) => {
      const { checked } = await api.get(`/api/suppression${query({ check, pageSize: 1 })}`);
      answer.textContent = !checked.valid ? 'This is not a valid e-mail address.' : checked.reason ? `Yes: ${checked.reason === 'domain' ? 'the whole domain is on the list' : SUPPRESSION[checked.reason].toLowerCase()}.` : 'No, this address is not on the list.';
    },
  });
  return {
    title: 'Do not contact',
    node: h('div', { class: 'stack' }, views(ctx, 'list'), note('Campaigns never write to these addresses. The list is checked immediately before each message. Addresses are stored only as an irreversible code with a hint, so the list itself reveals nobody.'),
      h('div', { class: 'columns' }, section('Add', add.element), section('Check an address', lookUp.element)),
      section('Entries', data.items.length ? [table([
        { label: 'Address or domain', render: (s) => s.label || 'hidden' }, { label: 'Reason', render: (s) => tag(SUPPRESSION[s.reason], s.reason === 'manual' ? '' : 'weld') }, { label: 'Note', key: 'note' }, { label: 'Since', render: (s) => dateOf(s.created_at) },
        ctx.admin && { label: '', render: (s) => (s.removable ? button('Remove', async () => {
          if (await formDialog('Remove from the list?', { text: `${s.label} could then be written to again.`, fields: [{ name: 'reason', label: 'Reason', required: true, max: 300, wide: true, help: 'It is kept in the log.' }], label: 'Remove', submit: (values) => api.del(`/api/suppression/${s.id}`, values) })) { message('Removed.'); await ctx.refresh(); }
        }, { kind: 'quiet', name: `Remove ${s.label}` }) : h('span', { class: 'muted small' }, 'stays for ever')) },
      ], data.items, { label: 'Do-not-contact list' }), pager(data, (page) => `#/do-not-contact${query({ page })}`)] : empty('The list is empty. People who unsubscribe and addresses that do not exist are added by themselves.'))),
  };
}

async function requests(ctx) {
  const results = h('div');
  const remove = async (who, name) => {
    const yes = await confirm(`Delete all data about ${name}?`, ['The person, notes, messages, replies and tasks are deleted. This cannot be undone.', 'Only an irreversible code is kept, so that the person is neither written to nor collected again. Names in proposals stay, because business documents often have to be kept.'], 'Delete for ever', { kind: 'danger' });
    if (!yes) return;
    const { backups } = await api.post('/api/privacy/delete', { ...who, confirm: true });
    message('The data are deleted.');
    replace(results);
    if (backups && await confirm('Delete older backups too?', [`${plural(backups, 'backup')} on this PC still ${backups === 1 ? 'contains' : 'contain'} the person. A new backup is created now and the older ones are deleted.`, 'Copies that you keep elsewhere have to be deleted by you.'], 'Replace the backups', { kind: 'danger' })) { await api.post('/api/backups/renew'); message('The backups are replaced.'); }
  };
  const save = async (who) => saveFile(await api.post('/api/privacy/export', who), 'personal-data.json');
  const f = form({
    track: false, label: 'Search', fields: [{ name: 'q', label: 'Name or e-mail address', required: true, max: 254, wide: true }],
    submit: async ({ q }) => {
      const found = await api.post('/api/privacy/find', { q });
      replace(results, section('Results', found.items.length ? table([
        { label: 'Person', render: (k) => k.display_name }, { label: 'E-mail', key: 'email' }, { label: 'Company', key: 'company_name' },
        { label: '', render: (k) => h('div', { class: 'row-actions' }, button('Save all data as a file', () => save({ contact_id: k.id }), { kind: 'quiet' }), button('Delete', () => remove({ contact_id: k.id }, k.display_name), { kind: 'quiet danger' })) },
      ], found.items, { label: 'People' }) : found.email ? empty(`No contact has this address.${found.mentions ? ` It is mentioned in ${plural(found.mentions, 'text')}.` : ''} You can still save what is known or have it deleted and blocked.`, button('Save as a file', () => save({ email: found.email })), button('Delete and block', () => remove({ email: found.email }, found.email), { kind: 'danger' })) : empty('Nobody was found.')));
    },
  });
  return { title: 'Do not contact', node: h('div', { class: 'stack' }, views(ctx, 'privacy'), section('Somebody asks about their data', h('p', 'People may ask what you know about them, and they may ask you to delete it. Answer within one month in the EU.'), f.element), results) };
}
export const routes = [{ path: '/do-not-contact', nav: 'do-not-contact', render }, { path: '/do-not-contact/requests', nav: 'do-not-contact', admin: true, render: requests }];
