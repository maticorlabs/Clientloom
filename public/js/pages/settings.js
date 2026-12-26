import { api, saveFile } from '../api.js';
import { h } from '../dom.js';
import { general, number, when } from '../format.js';
import { bar, button, confirm, empty, facts, form, formDialog, message, note, pager, section, table, tabs, tag } from '../ui.js';

const security = [['starttls', 'STARTTLS (usual with port 587)'], ['tls', 'TLS (usual with port 465 or 993)'], ['none', 'None, only for a server on this PC']];
const zones = () => Intl.supportedValuesOf('timeZone').concat('UTC').filter((z, i, all) => all.indexOf(z) === i);

/** One area of the settings: its fields, its secrets and what stands around them. */
const AREAS = {
  profile: {
    title: 'Your company', intro: 'These texts are used in messages, proposals and ideas for posts. The postal address stands under every message, because the law requires it.',
    fields: () => [
      { name: 'company_name', label: 'Name of the company', max: 150 }, { name: 'website', label: 'Website', placeholder: 'https://www.example.com' }, { name: 'offer', label: 'What do you offer?', max: 300, wide: true, placeholder: 'websites with online booking' },
      { name: 'value_proposition', label: 'What do customers gain?', type: 'textarea', rows: 3, max: 1000 }, { name: 'postal_address', label: 'Postal address', type: 'textarea', rows: 3, max: 300 },
      { name: 'sender_name', label: 'Name of the sender', max: 100 }, { name: 'sender_email', label: 'Sender address', type: 'email', help: 'Must be permitted at your mail service.' }, { name: 'reply_to', label: 'Replies go to', type: 'email', optional: true, help: 'If empty, to the sender address.' },
    ],
  },
  ideal: {
    title: 'Ideal customer', intro: 'Companies get points if they fit. One entry per line; from four letters on, beginnings of words count too.',
    fields: () => [{ name: 'industries', label: 'Industries (30 points)', type: 'words', help: 'For example: dentist, physiotherapy' }, { name: 'places', label: 'Cities or countries (20 points)', type: 'words' }, { name: 'keywords', label: 'Words on the website (10 points each, at most 20)', type: 'words' }, { name: 'signals', label: 'Signs of a need (15 points)', type: 'words', help: 'For example: job opening, new location' }],
  },
  general: {
    title: 'General', fields: () => [
      { name: 'time_zone', label: 'Time zone', type: 'select', options: zones() }, { name: 'currency', label: 'Usual currency', max: 3, placeholder: 'EUR' }, { name: 'tax_bp', label: 'Usual tax rate in per cent', type: 'percent' }, { name: 'proposal_days', label: 'Proposals are valid for … days', type: 'number', min: 1, max: 365 },
      { name: 'consent_countries', label: 'Countries where writing needs consent', type: 'words', help: 'Codes with two letters, one per line. There, campaigns reach only contacts with consent and existing customers. Ask a lawyer if you are not sure.' },
    ],
    after: async () => { const s = await api.get('/api/session'); Object.assign(general, s.general); },
  },
  research: {
    title: 'Research', fields: () => [{ name: 'delay_seconds', label: 'Pause between two pages in seconds', type: 'number', min: 1, max: 60 }, { name: 'max_pages', label: 'Pages per website', type: 'number', min: 1, max: 8 }, { name: 'again_days', label: 'Read again after … days', type: 'number', min: 0, max: 365, help: '0 means never by itself.' }, { name: 'contact', label: 'Contact for website owners', max: 200, wide: true, optional: true, help: 'An address of a web page or e-mail that is sent with every request, so that owners can ask you.' }],
  },
  mail: {
    title: 'Sending mail', secrets: { smtp_password: 'Password' },
    intro: 'Clientloom sends through your own mail service. Replies come to your normal mailbox.',
    fields: () => [
      { name: 'host', label: 'Server', max: 253, placeholder: 'smtp.example.com' }, { name: 'port', label: 'Port', type: 'number', min: 1, max: 65535 }, { name: 'security', label: 'Encryption', type: 'select', options: security }, { name: 'username', label: 'User name', max: 254 }, { name: 'smtp_password', label: 'Password', type: 'secret' },
      { title: 'Limits' }, { name: 'per_hour', label: 'Messages per hour', type: 'number', min: 1, max: 500 }, { name: 'per_day', label: 'Messages per day', type: 'number', min: 1, max: 5000 }, { name: 'gap_min', label: 'Shortest pause in minutes', type: 'number', min: 0, max: 240 }, { name: 'gap_max', label: 'Longest pause in minutes', type: 'number', min: 0, max: 240 },
      { title: 'Unsubscribing' }, { name: 'public_url', label: 'Public https address', wide: true, placeholder: 'https://mail.example.com', help: 'Every message has a link for unsubscribing that must work for the recipient. This address has to lead to the unsubscribe page of this program, for example through a reverse proxy or a tunnel. The file README explains it.' },
      { name: 'footer_language', label: 'Language of the footer', type: 'select', options: [['en', 'English'], ['de', 'German']] },
    ],
    async around(ctx, f) {
      const { items } = await api.get('/api/mail/presets');
      const hint = h('p', { class: 'help' });
      const select = h('select', { id: 'preset', on: { change: () => {
        const p = items[select.selectedIndex - 1];
        hint.textContent = p?.hint ?? '';
        if (!p) return;
        for (const name of ['host', 'port', 'security']) f.field(name).input.value = p[name];
        if (p.username) f.field('username').input.value = p.username;
        f.element.dispatchEvent(new Event('input'));
      } } }, h('option', 'Choose …'), items.map((p) => h('option', p.name)));
      return { before: h('div', { class: 'field' }, h('label', { for: 'preset' }, 'Fill in for a known service'), select, hint), actions: [button('Test connection', async () => { await api.post('/api/mail/test'); message('The mail server accepts the connection and the sign-in.'); })] };
    },
  },
  mailbox: {
    title: 'Mailbox', secrets: { imap_password: 'Password' }, intro: 'Clientloom looks for replies, absence notes and delivery reports, so that nobody gets a further message after an answer. It never deletes, moves or marks anything. Without this you record replies by hand.',
    fields: () => [{ name: 'enabled', label: 'Read replies automatically', type: 'checkbox' }, { name: 'host', label: 'IMAP server', max: 253, placeholder: 'imap.example.com' }, { name: 'port', label: 'Port', type: 'number', min: 1, max: 65535 }, { name: 'security', label: 'Encryption', type: 'select', options: security }, { name: 'username', label: 'User name', max: 254 }, { name: 'imap_password', label: 'Password', type: 'secret', help: 'Google and Microsoft may require an app password or refuse this kind of sign-in.' }, { name: 'folder', label: 'Folder', max: 200 }],
    around: async () => ({ actions: [button('Test connection', async () => { const r = await api.post('/api/mailbox/test'); message(`The mailbox can be read. "${r.folder}" contains ${number(r.messages)} messages.`); })] }),
  },
  networks: {
    title: 'LinkedIn and Instagram', secrets: { linkedin_token: 'Access token of LinkedIn', instagram_token: 'Access token of Instagram' },
    intro: 'Posts can be published through the official interfaces. You need an own developer app at each network. Without it, approved posts are offered for copying.',
    fields: () => [{ title: 'LinkedIn' }, { name: 'linkedin_author', label: 'Author', max: 100, placeholder: 'urn:li:organization:12345', help: 'Your company page or person. The app needs the right w_organization_social or w_member_social.' }, { name: 'linkedin_token', label: 'Access token', type: 'secret' }, { name: 'linkedin_expires_on', label: 'Token ends on', type: 'date', optional: true, help: 'You are reminded a week before.' }, { name: 'linkedin_version', label: 'Version of the interface', max: 6, help: 'LinkedIn ends old versions after about a year.' },
      { title: 'Instagram' }, { name: 'instagram_user_id', label: 'Number of the professional account', max: 40, help: 'Private accounts cannot publish through the interface.' }, { name: 'instagram_token', label: 'Access token', type: 'secret' }, { name: 'instagram_expires_on', label: 'Token ends on', type: 'date', optional: true }, { name: 'instagram_version', label: 'Version of the interface', max: 6 }],
  },
  services: {
    title: 'Search and Claude', secrets: { brave_key: 'Key for Brave Search', anthropic_key: 'Key for Claude' }, intro: 'Both are optional and cost money at the provider. Everything else works without them.',
    fields: () => [{ title: 'Brave Search' }, { name: 'brave_key', label: 'Key', type: 'secret', help: 'From api-dashboard.search.brave.com.' }, { name: 'search_country', label: 'Prefer results from', max: 2, placeholder: 'DE', optional: true, help: 'Country code with two letters.' },
      { title: 'Drafts by Claude' }, { name: 'ai_enabled', label: 'Offer drafts by Claude', type: 'checkbox', help: 'Data of the company, parts of its website or a reply are sent to Anthropic when somebody asks for a draft. The model used requires that Anthropic keeps requests for 30 days. Drafts are never sent by themselves.' }, { name: 'anthropic_key', label: 'Key', type: 'secret', help: 'From platform.claude.com.' }, { name: 'ai_daily_limit', label: 'Drafts per day at most', type: 'number', min: 1, max: 1000 }],
  },
};
const OTHER = { users: 'Users', backup: 'Backup', log: 'Activity log', account: 'My account' };

function menu(ctx, current) {
  const all = [...(ctx.admin ? [...Object.entries(AREAS).map(([key, a]) => [key, a.title]), ...Object.entries(OTHER)] : [['account', OTHER.account]])];
  return tabs(all.map(([key, label]) => ({ key, label, href: `#/settings/${key}` })), current);
}
const page = (ctx, key, ...children) => ({ title: 'Settings', node: h('div', { class: 'stack' }, menu(ctx, key), ...children) });

async function area(ctx, key) {
  const a = AREAS[key];
  const all = await api.get('/api/settings');
  const secretNames = Object.keys(a.secrets ?? {});
  const stored = secretNames.filter((name) => all.secrets[name]);
  const f = form({
    fields: a.fields(), values: { ...all.areas[key], ...Object.fromEntries(secretNames.map((n) => [n, all.secrets[n]])) },
    submit: async (values) => {
      const secrets = Object.fromEntries(secretNames.filter((n) => values[n]).map((n) => [n, values[n]]));
      for (const n of secretNames) delete values[n];
      await api.put(`/api/settings/${key}`, { ...values, ...(Object.keys(secrets).length && { secrets }) });
      await a.after?.();
      message('Saved.');
      await ctx.refresh();
    },
  });
  const around = await a.around?.(ctx, f);
  return page(ctx, key, all.secretsWereReset && note('The stored passwords and keys could not be read, probably because the data were moved to another PC or Windows account. Please enter them again.', 'weld'),
    section(a.title, a.intro && h('p', a.intro), around?.before, f.element),
    (around?.actions || stored.length > 0) && section(null, bar(around?.actions, stored.map((name) => button(`Remove ${a.secrets[name].toLowerCase()}`, async () => {
      if (await confirm('Remove the stored value?', `${a.secrets[name]} is deleted from this program.`, 'Remove', { kind: 'danger' })) { await api.put(`/api/settings/${key}`, { secrets: { [name]: null } }); message('Removed.'); await ctx.refresh(); }
    }, { kind: 'quiet' }))), around?.actions && h('p', { class: 'muted small' }, 'Save first; the test uses the stored values.')));
}

const ROLE = { admin: 'Administrator', sales: 'Sales' };
async function users(ctx) {
  const { items } = await api.get('/api/users');
  const roleField = { name: 'role', label: 'Role', type: 'select', options: [['sales', ROLE.sales], ['admin', ROLE.admin]], help: 'Sales works with companies, texts and deals. Administrators also approve campaigns and posts and change the settings.' };
  const password = { name: 'password', label: 'Password', type: 'password', autocomplete: 'new-password', help: 'At least 10 characters. Tell it to the person; it can be changed under "My account".' };
  return page(ctx, 'users', section('Users', table([
    { label: 'Name', key: 'name' }, { label: 'E-mail', key: 'email' }, { label: 'Role', render: (u) => ROLE[u.role] }, { label: 'State', render: (u) => (u.active ? tag('Active', 'woad') : tag('Locked')) }, { label: 'Last sign-in', render: (u) => (u.last_login_at ? when(u.last_login_at) : 'never') },
    { label: '', render: (u) => button('Change', async () => {
      const done = await formDialog(`Change ${u.name}`, { fields: [{ name: 'name', label: 'Name', required: true, max: 100 }, roleField, { name: 'active', label: 'May sign in', type: 'checkbox' }, { ...password, label: 'New password', optional: true, help: 'Leave empty to keep the current one.' }], values: u, submit: ({ password: p, ...v }) => api.patch(`/api/users/${u.id}`, { ...v, ...(p && { password: p }) }) });
      if (done) { message('Saved.'); await ctx.refresh(); }
    }, { kind: 'quiet', name: `Change ${u.name}` }) },
  ], items, { label: 'Users' }), bar(button('New user', async () => {
    if (await formDialog('New user', { fields: [{ name: 'name', label: 'Name', required: true, max: 100 }, { name: 'email', label: 'E-mail address', type: 'email', required: true }, roleField, { ...password, required: true }], label: 'Create user', submit: (v) => api.post('/api/users', v) })) { message('The user is created.'); await ctx.refresh(); }
  }, { kind: 'main' }))));
}

async function backup(ctx) {
  const data = await api.get('/api/backups');
  return page(ctx, 'backup', section('Backup', h('p', `The program creates a complete copy every day and keeps the last ${data.keep}. They are in the folder:`), h('p', h('code', data.folder)), h('p', 'Copy this folder to another disk regularly. The file README explains how to restore a backup.'),
    data.items.length ? table([{ label: 'Created', render: (b) => when(b.created_at) }, { label: 'Size', align: 'n', render: (b) => `${number(Math.max(0.1, Math.round(b.size / 104857.6) / 10))} MB` }, { label: '', render: (b) => button('Save as a file', async () => saveFile(await api.get(`/api/backups/${b.name}`), b.name), { kind: 'quiet', name: `Save the backup of ${when(b.created_at)}` }) }], data.items, { label: 'Backups' }) : empty('No backup exists yet.'),
    bar(button('Create a backup now', async () => { await api.post('/api/backups'); message('The backup is created.'); await ctx.refresh(); }, { kind: 'main' }))));
}

async function log(ctx) {
  const data = await api.get(`/api/audit?page=${Number(ctx.query.page) || 1}`);
  const text = (d) => Object.entries(d).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('; ');
  return page(ctx, 'log', section('Activity log', h('p', { class: 'muted' }, 'Who did what. Texts, addresses and passwords are never recorded here.'), table([{ label: 'Time', render: (a) => when(a.at) }, { label: 'Who', render: (a) => a.user_name ?? 'Program' }, { label: 'What', render: (a) => `${a.action}${a.object_id ? ` (number ${a.object_id})` : ''}` }, { label: 'Details', render: (a) => text(a.detail), extra: true }], data.items, { label: 'Activity log' }), pager(data, (p) => `#/settings/log?page=${p}`)));
}

async function account(ctx) {
  const theme = h('select', { id: 'theme', on: { change: () => {
    if (theme.value === 'auto') { localStorage.removeItem('theme'); delete document.documentElement.dataset.theme; } else { localStorage.setItem('theme', theme.value); document.documentElement.dataset.theme = theme.value; }
  } } }, [['auto', 'Like Windows'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v, selected: (localStorage.getItem('theme') ?? 'auto') === v }, t)));
  const f = form({
    label: 'Change password', fields: [{ name: 'old_password', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' }, { name: 'password', label: 'New password', type: 'password', required: true, autocomplete: 'new-password', help: 'At least 10 characters. Other devices are signed out.' }],
    submit: async (values) => { await api.post('/api/password', values); message('The password is changed.'); await ctx.refresh(); },
  });
  return page(ctx, 'account', h('div', { class: 'columns' }, section('My account', facts([['Name', ctx.user.name], ['E-mail', ctx.user.email], ['Role', ROLE[ctx.user.role]]]), h('div', { class: 'field' }, h('label', { for: 'theme' }, 'Colours'), theme)), section('Password', f.element)));
}

async function render(ctx) {
  const key = ctx.params.area ?? (ctx.admin ? 'profile' : 'account');
  if (key === 'account') return account(ctx);
  if (!ctx.admin) return page(ctx, 'account', section(null, empty('Only an administrator can change these settings.')));
  if (Object.hasOwn(AREAS, key)) return area(ctx, key);
  const other = { users, backup, log }[key];
  return other ? other(ctx) : page(ctx, '', section(null, empty('This area does not exist.')));
}
export const routes = [{ path: '/settings', nav: 'settings', render }, { path: '/settings/:area', nav: 'settings', render }];
