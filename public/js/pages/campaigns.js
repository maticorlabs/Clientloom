import { api, query } from '../api.js';
import { h, replace } from '../dom.js';
import { dateOf, number, plural, when } from '../format.js';
import { LEGAL, LEVEL, SENDING } from '../labels.js';
import { bar, button, confirm, dialog, empty, facts, filters, form, formDialog, link, makeField, message, note, pager, sampleTag, section, table, tabs, tag, thread, unsaved } from '../ui.js';

const STATUS = { draft: 'Draft', running: 'Running', paused: 'Paused', finished: 'Finished' };
const TONE = { draft: '', running: 'woad', paused: 'weld', finished: '' };
const RECIPIENT = { selected: 'Chosen', excluded: 'Excluded', active: 'Active', finished: 'All messages sent', replied: 'Replied', unsubscribed: 'Unsubscribed', bounced: 'Address does not exist', stopped: 'Stopped' };
const RECIPIENT_TONE = { selected: '', excluded: 'weld', active: 'woad', finished: '', replied: 'indigo', unsubscribed: 'weld', bounced: 'madder', stopped: 'weld' };
const MESSAGE = { sending: 'Being sent', sent: 'Sent', retry: 'Will be tried again', failed: 'Not sent', unclear: 'Not certain', skipped: 'Skipped' };
const MESSAGE_TONE = { sending: 'indigo', sent: 'woad', retry: 'weld', failed: 'madder', unclear: 'weld', skipped: '' };
const PLACE = { mail: '#/settings/mail', profile: '#/settings/profile', system: null };
const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/** Whether and why nothing is sent at the moment. */
function sendingState(ctx, s) {
  return section('Sending', s.problem ? note([`The mail server reported a problem: ${s.problem.detail} `, s.problem.until && `Next attempt ${when(s.problem.until)}. `, ctx.admin && button('Try again now', async () => { await api.post('/api/sending/retry'); message('The next message is tried again.'); await ctx.refresh(); }, { kind: 'quiet' })], 'madder') : null,
    facts([['State', s.reason ? [SENDING[s.reason] ?? s.reason, s.until && ` Continues ${when(s.until)}.`] : s.due ? 'Ready. The next message is sent within a minute.' : 'Ready. No message is due.'], ['Today', `${number(s.today)} of at most ${number(s.per_day)}`], ['Last hour', `${number(s.last_hour)} of at most ${number(s.per_hour)}`], ['Due now', number(s.due)]]),
    s.missing.length > 0 && h('p', { class: 'muted' }, 'Still missing: ', s.missing.map((m, i) => [i > 0 && ', ', ctx.admin && PLACE[m.area] ? h('a', { href: PLACE[m.area] }, m.text) : m.text]), '.'));
}

async function list(ctx) {
  const [{ items }, sending] = await Promise.all([api.get('/api/campaigns'), api.get('/api/sending')]);
  const create = async () => {
    const made = await formDialog('New campaign', { fields: [{ name: 'name', label: 'Name', required: true, max: 150, wide: true, help: 'Only you see it.' }], label: 'Create campaign', submit: (values) => api.post('/api/campaigns', values) });
    if (made) ctx.go(`#/campaigns/${made.id}`);
  };
  return {
    title: 'Campaigns',
    node: h('div', { class: 'stack' }, bar(button('New campaign', create, { kind: 'main' })),
      section(null, items.length ? table([
        { label: 'Campaign', render: (c) => [h('a', { href: `#/campaigns/${c.id}` }, c.name), ' ', sampleTag(c), h('div', { class: 'muted small' }, `created ${dateOf(c.created_at)}`)] }, { label: 'State', render: (c) => tag(STATUS[c.status], TONE[c.status]) },
        { label: 'Recipients', align: 'n', render: (c) => number(sum(c.recipients)) }, { label: 'Sent', align: 'n', render: (c) => number(c.messages.sent ?? 0) }, { label: 'Replied', align: 'n', render: (c) => number(c.recipients.replied ?? 0) }, { label: 'Unsubscribed', align: 'n', render: (c) => number(c.recipients.unsubscribed ?? 0), extra: true },
        { label: 'Attention', render: (c) => c.messages.unclear > 0 && h('a', { href: `#/campaigns/${c.id}/messages?status=unclear` }, `${number(c.messages.unclear)} not certain`) },
      ], items, { label: 'Campaigns' }) : empty('There are no campaigns yet. A campaign is one message, or several in a row, to chosen contacts. An administrator approves it before anything is sent.', button('Write the first campaign', create, { kind: 'main' }))),
      sendingState(ctx, sending)),
  };
}

/** What all pages of one campaign have in common. */
async function frame(ctx, current, build) {
  const id = Number(ctx.params.id);
  const c = await api.get(`/api/campaigns/${id}`);
  const act = (path, text) => async () => { await api.post(`/api/campaigns/${id}/${path}`); message(text); await ctx.refresh(); };
  const people = sum(c.recipients);
  const state = c.status === 'running' ? 'done' : 'next';
  return {
    title: c.name,
    node: h('div', { class: 'stack' },
      section(null, h('div', { class: 'headline' }, tag(STATUS[c.status], TONE[c.status]), sampleTag(c), c.approved && h('span', { class: 'muted small' }, `approved by ${c.approved_by_name || 'a former user'}, ${when(c.approved_at)}`), !c.approved && c.approved_at === null && c.status === 'paused' && h('span', { class: 'muted small' }, 'Something was changed. It needs a new approval.')),
        c.steps.length > 0 && thread(c.steps.map((s, i) => ({ label: i === 0 ? s.wait_days ? `after ${plural(s.wait_days, 'day')}` : 'first message' : `after ${plural(s.wait_days, 'more day')}`, state: c.status === 'finished' ? 'done' : i === 0 ? state : 'open' })), 'Messages'),
        bar(c.status === 'running' && button('Pause this campaign', act('pause', 'The campaign is paused.')), c.status === 'paused' && c.approved && ctx.admin && button('Continue', act('resume', 'The campaign continues.'), { kind: 'main' }),
          !c.approved && link(ctx.admin ? 'Review and approve' : 'Review', `#/campaigns/${id}/review`, 'button main'),
          button('Name and rules', async () => { if (await formDialog('Name and rules', { fields: [{ name: 'name', label: 'Name', required: true, max: 150, wide: true }, { name: 'stop_company_on_reply', label: 'If somebody replies, stop for all colleagues of the same company too', type: 'checkbox', help: 'Changing this rule needs a new approval.' }], values: c, submit: (values) => api.patch(`/api/campaigns/${id}`, values) })) await ctx.refresh(); }),
          button('Create a copy', async () => { const made = await api.post(`/api/campaigns/${id}/copy`); message('The copy has the same texts and no recipients.'); ctx.go(`#/campaigns/${made.id}`); }),
          !sum(c.messages) && button('Delete', async () => { if (await confirm(`Delete "${c.name}"?`, 'The texts and the list of recipients are deleted. The contacts stay.', 'Delete campaign', { kind: 'danger' })) { await api.del(`/api/campaigns/${id}`); message('The campaign is deleted.'); ctx.go('#/campaigns'); } }, { kind: 'danger' }))),
      tabs([{ key: 'texts', label: 'Texts', href: `#/campaigns/${id}` }, { key: 'recipients', label: 'Recipients', href: `#/campaigns/${id}/recipients`, count: people }, { key: 'review', label: 'Review', href: `#/campaigns/${id}/review` }, { key: 'messages', label: 'Messages', href: `#/campaigns/${id}/messages`, count: sum(c.messages) }], current),
      await build(c)),
  };
}

/** Shows a message as one recipient gets it, and can send it to the signed-in person. */
async function preview(ctx, c, position = 1) {
  const { items } = await api.get(`/api/campaigns/${c.id}/recipients?pageSize=50`);
  if (!items.length) { message('Add recipients first. The preview shows the message for one of them.', 'bad'); return; }
  await dialog('Preview', () => {
    const box = h('div', { class: 'mail', role: 'status' });
    const who = h('select', { 'aria-label': 'Recipient' }, items.map((r) => h('option', { value: r.contact_id }, `${r.display_name}, ${r.company_name}`)));
    const which = h('select', { 'aria-label': 'Message' }, c.steps.map((s) => h('option', { value: s.position, selected: s.position === position }, `Message ${s.position}`)));
    const values = () => ({ contact_id: Number(who.value), position: Number(which.value) });
    const show = async () => {
      try {
        const p = await api.post(`/api/campaigns/${c.id}/preview`, values());
        replace(box, p.missing.length > 0 && note(`Not known for this person: ${p.missing.map((m) => m.replace(/_/g, ' ')).join(', ')}. The person would be excluded. You can write a substitute, for example {{first_name|there}}.`, 'weld'), facts([['To', p.to ?? 'no address'], ['Subject', h('strong', p.subject)]]), h('p', { class: 'lines quote' }, p.text));
      } catch (error) { replace(box, h('p', { class: 'error' }, error.message)); }
    };
    who.addEventListener('change', show);
    which.addEventListener('change', show);
    show();
    return h('div', h('div', { class: 'split tight' }, who, which), box, bar(button('Send as a test to me', async () => { const { to } = await api.post(`/api/campaigns/${c.id}/test`, values()); message(`The test message was sent to ${to}.`); }), h('span', { class: 'muted small' }, 'Goes only to your own address.')));
  }, { wide: true });
}

function editor(ctx, c, placeholders, ai) {
  const box = h('div', { class: 'stack' });
  const steps = [];
  let f;
  const dirty = () => { unsaved.add(f); };
  const draw = () => {
    replace(box, steps.map((s, i) => {
      s.wait.element.querySelector('label').textContent = i === 0 ? 'Days until the first message' : 'Days after the message before';
      return h('fieldset', h('legend', `Message ${i + 1}`), h('div', { class: 'fields' }, s.wait.element, s.subject.element, s.body.element), bar(s.insert, ai.available && button('Draft by Claude', () => draft(s, i)), steps.length > 1 && button('Remove', () => { steps.splice(i, 1); dirty(); draw(); }, { kind: 'quiet', name: `Remove message ${i + 1}` })));
    }));
    addButton.disabled = steps.length >= 6;
  };
  const add = (value) => {
    const s = { wait: makeField({ name: 'wait_days', label: 'Days', type: 'number', min: 0, max: 60 }, value.wait_days), subject: makeField({ name: 'subject', label: 'Subject', max: 200, wide: true }, value.subject), body: makeField({ name: 'body', label: 'Text', type: 'textarea', rows: 10, max: 10000 }, value.body) };
    let last = s.body.input;
    for (const field of [s.subject, s.body]) field.input.addEventListener('focus', () => { last = field.input; });
    s.insert = h('select', { 'aria-label': 'Insert a placeholder', on: { change: (event) => {
      const name = event.target.value;
      if (!name) return;
      last.setRangeText(`{{${name}}}`, last.selectionStart, last.selectionEnd, 'end');
      event.target.value = '';
      last.focus();
      dirty();
    } } }, h('option', { value: '' }, 'Insert a placeholder …'), placeholders.map((p) => h('option', { value: p.name }, p.label)));
    steps.push(s);
    return s;
  };
  async function draft(s, i) {
    const made = await formDialog('Draft by Claude', { fields: [{ name: 'goal', label: 'What should the message achieve?', type: 'textarea', rows: 3, required: true, max: 500, placeholder: 'Ask for a short call about online booking' }, { name: 'language', label: 'Language', type: 'select', options: ['English', 'German', 'French', 'Spanish', 'Italian', 'Dutch'] }], label: 'Write a draft', text: 'The text replaces what is in the fields. Nothing is saved or sent. This can take a minute.', submit: async (values) => {
      const { items } = await api.get(`/api/campaigns/${c.id}/recipients?pageSize=1`);
      return api.post('/api/ai/message', { ...values, follow_up: i > 0, contact_id: items[0]?.contact_id ?? null });
    } });
    if (!made) return;
    s.subject.input.value = made.subject;
    s.body.input.value = made.body;
    dirty();
    message('The draft is in the fields. Please check it.');
  }
  const addButton = button('Add a message', () => { add({ wait_days: steps.length ? 4 : 0, subject: '', body: '' }).subject.input.focus(); dirty(); draw(); steps.at(-1).subject.input.focus(); });
  (c.steps.length ? c.steps : [{ wait_days: 0, subject: '', body: '' }]).forEach(add);
  const built = form({
    fields: [], label: 'Save texts', after: h('div', { class: 'stack' }, box, bar(addButton)),
    submit: async () => {
      const values = steps.map((s) => ({ wait_days: s.wait.read(), subject: s.subject.read(), body: s.body.read() }));
      await api.put(`/api/campaigns/${c.id}/steps`, { steps: values });
      message('The texts are saved.');
      await ctx.refresh();
    },
    extra: [button('Preview', async () => { if (unsaved.has(f) || !c.steps.length) { message('Please save the texts first.', 'bad'); return; } await preview(ctx, c); })],
  });
  f = built.element;
  draw();
  return f;
}

const texts = (ctx) => frame(ctx, 'texts', async (c) => {
  const [placeholders, ai] = await Promise.all([api.get('/api/campaigns/placeholders'), api.get('/api/ai')]);
  return section('Texts', h('p', { class: 'muted' }, 'Placeholders such as {{company}} are filled in for each person. {{first_name|there}} writes "there" if the first name is not known. Your postal address and a link for unsubscribing are added under every message.'),
    c.approved && c.status === 'running' && note('Changing a text pauses the campaign. It then needs a new approval.', 'weld'), editor(ctx, c, placeholders.items, ai));
});

const recipients = (ctx) => frame(ctx, 'recipients', async (c) => {
  const [data, tags] = await Promise.all([api.get(`/api/campaigns/${c.id}/recipients${query({ page: ctx.query.page })}`), api.get('/api/tags')]);
  const { page, ...values } = ctx.query;
  const wanted = Object.keys(values).length ? await api.get(`/api/contacts${query({ ...values, with_email: 1, pageSize: 5 })}`) : null;
  const chosen = new Set();
  return h('div', { class: 'stack' },
    section('Add recipients', h('p', { class: 'muted' }, 'Choose with these filters, or choose single people on the page Contacts. Whether somebody may really be written to is checked in the review and again before each message.'), filters([
      { name: 'q', label: 'Search', type: 'search', placeholder: 'Name, role, company' }, { name: 'level', label: 'Level', type: 'select', options: [['', 'All'], ...Object.entries(LEVEL)] }, { name: 'legal_basis', label: 'Legal basis', type: 'select', options: [['', 'All'], ...Object.entries(LEGAL)] },
      { name: 'tag', label: 'Tag of the company', type: 'select', options: [['', 'All'], ...tags.items.map((t) => [t.name, t.name])] }, { name: 'min_score', label: 'At least', type: 'select', options: [['', 'any points'], ['20', '20 points'], ['40', '40 points'], ['60', '60 points']] },
    ], values, (next) => ctx.filter(next)), wanted ? (wanted.total ? bar(button(`Add ${plural(wanted.total, 'contact')}`, async () => {
      if (c.status === 'running' && !(await confirm('Change a running campaign?', 'New recipients pause the campaign until an administrator approves it again.', 'Add'))) return;
      const r = await api.post(`/api/campaigns/${c.id}/recipients`, { filter: { ...values, with_email: '1' } });
      message(`${plural(r.added, 'contact')} added${r.known ? `, ${number(r.known)} already there` : ''}.`);
      ctx.go(`#/campaigns/${c.id}/recipients`);
      if (location.hash === `#/campaigns/${c.id}/recipients`) await ctx.refresh();
    }, { kind: 'main' }), h('span', { class: 'muted small' }, wanted.items.map((k) => k.display_name).join(', '), wanted.total > 5 && ' and others')) : h('p', 'No contact with an e-mail address fits.')) : h('p', { class: 'muted' }, 'Choose at least one filter.')),
    section('Recipients', data.items.length ? [table([
      { label: 'Person', render: (r) => [h('a', { href: `#/contacts/${r.contact_id}` }, r.display_name), h('div', { class: 'muted small' }, r.email)] }, { label: 'Company', render: (r) => h('a', { href: `#/companies/${r.company_id}` }, r.company_name) },
      { label: 'State', render: (r) => [tag(RECIPIENT[r.status], RECIPIENT_TONE[r.status]), r.detail && h('div', { class: 'muted small' }, r.detail)] }, { label: 'Sent', align: 'n', render: (r) => h('span', { class: 'nowrap' }, `${r.sent} of ${c.steps.length}`) }, { label: 'Next message', render: (r) => r.status === 'active' && r.due_at && when(r.due_at) },
    ], data.items, { label: 'Recipients', select: { has: (r) => chosen.has(r.contact_id), name: (r) => r.display_name, toggle: (r, yes) => { if (yes) chosen.add(r.contact_id); else chosen.delete(r.contact_id); } } }),
    bar(button('Take out the chosen people', async () => { if (!chosen.size) { message('Choose somebody first.', 'bad'); return; } const { removed } = await api.post(`/api/campaigns/${c.id}/recipients/remove`, { contact_ids: [...chosen] }); message(`${plural(removed, 'person', 'people')} taken out.`); await ctx.refresh(); })), pager(data, (p) => `#/campaigns/${c.id}/recipients?page=${p}`)] : empty('Nobody has been chosen yet.')));
});

const review = (ctx) => frame(ctx, 'review', async (c) => {
  const [r, sending] = await Promise.all([api.get(`/api/campaigns/${c.id}/review`), api.get('/api/sending')]);
  const first = r.items.find((i) => !i.reason);
  const samples = first ? await Promise.all(c.steps.map((s) => api.post(`/api/campaigns/${c.id}/preview`, { contact_id: first.contact_id, position: s.position }))) : [];
  const out = r.items.filter((i) => i.reason);
  const columns = [{ label: 'Person', render: (i) => [h('a', { href: `#/contacts/${i.contact_id}` }, i.display_name), h('div', { class: 'muted small' }, i.email)] }, { label: 'Company', key: 'company_name' }];
  const ready = r.items.filter((i) => !i.reason);
  const days = Math.max(1, Math.ceil(r.ready / sending.per_day));
  const approve = async () => {
    if (!(await confirm('Approve and start?', [`${plural(r.ready, 'person', 'people')} will receive up to ${plural(c.steps.length, 'message')} each, within the sending hours and limits.`, 'The approval counts for exactly these texts and people. A change ends it.'], 'Approve and start'))) return;
    await api.post(`/api/campaigns/${c.id}/approve`, { version: r.version });
    message('The campaign is approved and running.');
    ctx.go(`#/campaigns/${c.id}/messages`);
  };
  return h('div', { class: 'stack' },
    r.missing.length > 0 && note(['Before the campaign can start, this is still missing: ', r.missing.map((m, i) => [i > 0 && ', ', m.area === 'steps' ? h('a', { href: `#/campaigns/${c.id}` }, m.text) : ctx.admin && PLACE[m.area] ? h('a', { href: PLACE[m.area] }, m.text) : m.text]), '.'], 'weld'),
    section('Result', h('dl', { class: 'numbers' }, h('div', h('dt', 'will be written to'), h('dd', number(r.ready))), h('div', h('dt', 'excluded'), h('dd', number(r.excluded)))),
      r.ready > 0 && h('p', { class: 'muted' }, `With at most ${number(sending.per_day)} messages a day, the first message reaches everybody within about ${plural(days, 'sending day')}.`),
      c.approved && c.status === 'running' ? h('p', 'This campaign is approved and running.') : ctx.admin ? bar(h('span', { hidden: r.ready > 0 && !r.missing.length }, 'It cannot be approved yet.'), r.ready > 0 && !r.missing.length && button('Approve and start', approve, { kind: 'main' })) : h('p', 'An administrator has to approve this campaign.')),
    samples.length > 0 && section(`As ${first.display_name} will get it`, samples.map((p, i) => h('details', { open: i === 0 }, h('summary', `Message ${i + 1}: ${p.subject}`), h('p', { class: 'lines quote' }, p.text))), bar(button('Preview for others', () => preview(ctx, c)))),
    out.length > 0 && section(`Excluded (${out.length})`, table([...columns, { label: 'Reason', key: 'reason' }], out.slice(0, 200), { label: 'Excluded' }), out.length > 200 && h('p', { class: 'muted' }, 'The first 200 are shown.')),
    ready.length > 0 && section(`Will be written to (${ready.length})`, table([...columns, { label: 'Legal basis', render: (i) => LEGAL[i.legal_basis] }], ready.slice(0, 200), { label: 'Will be written to' }), ready.length > 200 && h('p', { class: 'muted' }, 'The first 200 are shown.')));
});

const messages = (ctx) => frame(ctx, 'messages', async (c) => {
  const [data, sending] = await Promise.all([api.get(`/api/campaigns/${c.id}/messages${query({ status: ctx.query.status, page: ctx.query.page })}`), api.get('/api/sending')]);
  const decide = (m, decision, text) => button(text, async () => {
    if (decision === 'send_again' && !(await confirm('Send again?', `${m.display_name} may already have this message and could get it twice. Look into the log of your mail service first.`, 'Send again'))) return;
    await api.post(`/api/messages/${m.id}/resolve`, { decision });
    message('Saved.');
    await ctx.refresh();
  });
  return h('div', { class: 'stack' }, sendingState(ctx, sending), section('Messages', h('nav', { class: 'chips', 'aria-label': 'State' }, [['', 'All'], ['sent', MESSAGE.sent], ['unclear', MESSAGE.unclear], ['failed', MESSAGE.failed], ['retry', MESSAGE.retry]].map(([key, label]) => h('a', { href: `#/campaigns/${c.id}/messages${query({ status: key })}`, 'aria-current': (ctx.query.status ?? '') === key ? 'true' : null }, label, key && c.messages[key] ? ` ${number(c.messages[key])}` : ''))),
    data.items.length ? [h('ul', { class: 'rows' }, data.items.map((m) => h('li', h('div', { class: 'headline' }, h('a', { href: `#/contacts/${m.contact_id}` }, m.display_name), h('span', { class: 'muted' }, m.company_name), tag(MESSAGE[m.status], MESSAGE_TONE[m.status]), h('span', { class: 'muted small' }, `message ${m.position}, ${when(m.handed_over_at ?? m.created_at)}`)),
      m.detail && h('p', { class: 'muted small' }, m.detail), h('details', h('summary', m.subject), h('p', { class: 'lines quote' }, m.body)),
      m.status === 'unclear' && [h('p', 'It is not certain whether this message left the computer. Please look into the log of your mail service and decide.'), ctx.admin ? bar(decide(m, 'was_sent', 'It was sent'), decide(m, 'send_again', 'Send it again'), decide(m, 'stop', 'Write no more to this person')) : h('p', { class: 'muted' }, 'An administrator decides this.')]))), pager(data, (page) => `#/campaigns/${c.id}/messages${query({ status: ctx.query.status, page })}`)] : empty(c.status === 'running' ? 'No message has been sent yet. The first one follows when it is due and inside the sending hours.' : 'No message has been sent.')));
});

export const routes = [{ path: '/campaigns', nav: 'campaigns', render: list }, { path: '/campaigns/:id', nav: 'campaigns', render: texts }, { path: '/campaigns/:id/recipients', nav: 'campaigns', render: recipients }, { path: '/campaigns/:id/review', nav: 'campaigns', render: review }, { path: '/campaigns/:id/messages', nav: 'campaigns', render: messages }];
