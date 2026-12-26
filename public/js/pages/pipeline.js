import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { totals } from '../../../src/core/money.js';
import { dateOf, day, digitsOf, decimalText, formatMilli, formatMoney, formatRate, general, number, parseDecimal, when } from '../format.js';
import { DEAL_STAGE } from '../labels.js';
import { bar, button, confirm, dialog, empty, facts, fail, form, formDialog, message, note, picker, sampleTag, section, table, tag, thread } from '../ui.js';
import { newTask, taskList, withPresent } from './tasks.js';

const OPEN = ['new', 'contacted', 'meeting', 'proposal', 'negotiation'];
const money = (sums) => sums.map((s) => formatMoney(s.value_minor, s.currency)).join(' + ');
const stageOptions = Object.entries(DEAL_STAGE);
const PROPOSAL = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', declined: 'Declined' };
const PROPOSAL_TONE = { draft: '', sent: 'indigo', accepted: 'woad', declined: 'madder' };

const dealFields = (users, contacts, currency, d = {}) => [
  { name: 'title', label: 'What is it about?', required: true, max: 200, wide: true }, { name: 'value_minor', label: `Value in ${currency}`, type: 'money', currency: () => currency },
  { name: 'contact_id', label: 'Contact', type: 'select', options: [[null, 'Nobody yet'], ...contacts.map((k) => [k.id, k.display_name ?? ([k.first_name, k.last_name].filter(Boolean).join(' ') || k.email)])] },
  { name: 'next_step', label: 'Next step', max: 300, help: 'On the chosen day it becomes a task.' }, { name: 'next_step_on', label: 'On', type: 'date' }, { name: 'owner_id', label: 'Who takes care of it?', type: 'select', options: [[null, 'Nobody'], ...withPresent(users, d.owner_id, d.owner_name).map((u) => [u.id, u.name])] },
];

/** Asks for the company if it is not known yet, then for the deal. */
export async function newDeal(ctx, { company, contactId = null, title = '' } = {}) {
  const chosen = company ?? await dialog('New deal: which company?', (close) => h('div', picker({ label: 'Company', help: 'Type a part of the name.', search: async (q) => (await api.get(`/api/companies?pageSize=8&q=${encodeURIComponent(q)}`)).items, show: (c) => `${c.name}${c.city ? `, ${c.city}` : ''}`, onChoose: close })));
  if (!chosen) return;
  const [people, details] = await Promise.all([api.get('/api/people'), api.get(`/api/companies/${chosen.id}`)]);
  const made = await formDialog(`New deal with ${chosen.name}`, { fields: dealFields(people.items, details.contacts, general.currency), values: { title, contact_id: contactId, owner_id: ctx.user.id, value_minor: 0 }, label: 'Create deal', submit: (values) => api.post('/api/deals', { ...values, company_id: chosen.id }) });
  if (made) { message('The deal is created.'); ctx.go(`#/pipeline/${made.id}`); }
}

/** Moves a deal; asks for the reason if it is lost. Returns true if it was moved. */
async function move(deal, stage) {
  if (stage === deal.stage) return false;
  if (['won', 'lost'].includes(stage)) {
    return Boolean(await formDialog(stage === 'lost' ? `Why was "${deal.title}" lost?` : `"${deal.title}" is won`, { fields: [{ name: 'reason', label: 'Reason', required: stage === 'lost', optional: stage === 'won', max: 500, wide: true, help: 'Reasons are counted in the figures.' }], label: stage === 'lost' ? 'Mark as lost' : 'Mark as won', submit: ({ reason }) => api.post(`/api/deals/${deal.id}/stage`, { stage, reason }) }));
  }
  await api.post(`/api/deals/${deal.id}/stage`, { stage });
  return true;
}
function stageSelect(ctx, deal, label) {
  const select = h('select', { 'aria-label': label, on: { change: async () => {
    try { if (await move(deal, select.value)) { message(`Moved to "${DEAL_STAGE[select.value]}".`); await ctx.refresh(); } else select.value = deal.stage; } catch (error) { select.value = deal.stage; fail(error); }
  } } }, stageOptions.map(([key, text]) => h('option', { value: key, selected: key === deal.stage }, text)));
  return select;
}

async function board(ctx) {
  const mine = ctx.query.mine === '1';
  const { stages } = await api.get(`/api/deals${mine ? `?owner_id=${ctx.user.id}` : ''}`);
  const by = Object.fromEntries(stages.map((s) => [s.stage, s]));
  const shown = DEAL_STAGE[ctx.query.stage] && OPEN.includes(ctx.query.stage) ? ctx.query.stage : OPEN.find((s) => by[s].count) ?? 'new';
  let dragged = null;
  const card = (d) => h('li', { class: 'card-deal', draggable: 'true', on: { dragstart: (event) => { dragged = d; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(d.id)); }, dragend: () => { dragged = null; } } },
    h('a', { href: `#/pipeline/${d.id}`, draggable: 'false' }, d.title), h('div', { class: 'small' }, d.company_name, ' ', sampleTag(d)), h('div', { class: 'amount' }, d.value_minor ? formatMoney(d.value_minor, d.currency) : ''),
    d.next_step && h('div', { class: 'small muted' }, d.next_step_on && `${day(d.next_step_on)}: `, d.next_step), stageSelect(ctx, d, `Stage of ${d.title}`));
  const column = (stage) => {
    const s = by[stage];
    const list = h('section', { class: `lane${stage === shown ? ' shown' : ''}`, 'aria-label': DEAL_STAGE[stage] }, h('h2', DEAL_STAGE[stage], ' ', h('span', { class: 'muted small' }, number(s.count))), h('p', { class: 'muted small' }, money(s.sums) || ' '), s.items.length ? h('ul', s.items.map(card)) : h('p', { class: 'muted small' }, 'No deal'));
    list.addEventListener('dragover', (event) => { if (dragged && dragged.stage !== stage) { event.preventDefault(); list.classList.add('over'); } });
    list.addEventListener('dragleave', () => list.classList.remove('over'));
    list.addEventListener('drop', async (event) => { event.preventDefault(); list.classList.remove('over'); const deal = dragged; if (deal) { try { if (await move(deal, stage)) await ctx.refresh(); } catch (error) { fail(error); } } });
    return list;
  };
  const none = stages.every((s) => !s.count);
  const closed = (stage, title) => section(title, by[stage].items.length ? table([{ label: 'Deal', render: (d) => [h('a', { href: `#/pipeline/${d.id}` }, d.title), ' ', sampleTag(d)] }, { label: 'Company', render: (d) => h('a', { href: `#/companies/${d.company_id}` }, d.company_name) }, { label: 'Value', align: 'n', render: (d) => formatMoney(d.value_minor, d.currency) }, { label: 'Closed', render: (d) => dateOf(d.closed_at) }, { label: 'Reason', key: 'closed_reason' }], by[stage].items, { label: title }) : h('p', { class: 'muted' }, 'None yet.'));
  return {
    title: 'Pipeline',
    node: h('div', { class: 'stack' }, bar(button('New deal', () => newDeal(ctx), { kind: 'main' }), h('a', { class: 'textlink', href: `#/pipeline${mine ? '' : '?mine=1'}` }, mine ? 'Show the deals of everybody' : 'Show only my deals')),
      none ? section(null, empty('There are no deals yet. A deal is a real chance of business, for example after an interested reply.')) : [
        h('div', { class: 'field lane-choice' }, h('label', { for: 'lane' }, 'Stage'), h('select', { id: 'lane', on: { change: (event) => ctx.filter({ mine, stage: event.target.value }) } }, OPEN.map((s) => h('option', { value: s, selected: s === shown }, `${DEAL_STAGE[s]} (${by[s].count})`)))),
        h('div', { class: 'board' }, OPEN.map(column)), h('div', { class: 'columns' }, closed('won', 'Won'), closed('lost', 'Lost'))]),
  };
}

async function deal(ctx) {
  const d = await api.get(`/api/deals/${Number(ctx.params.id)}`);
  const at = OPEN.indexOf(d.stage);
  const passed = new Set(d.history.map((x) => x.to_stage));
  const steps = [...OPEN.map((s, i) => ({ label: DEAL_STAGE[s], state: d.stage === 'won' || (at >= 0 && i < at) ? 'done' : s === d.stage ? 'next' : d.stage === 'lost' ? (passed.has(s) ? 'done' : 'stopped') : 'open' })), { label: d.stage === 'lost' ? 'Lost' : 'Won', state: d.stage === 'won' ? 'done' : d.stage === 'lost' ? 'stopped' : 'open' }];
  const change = async () => {
    const [people, company] = await Promise.all([api.get('/api/people'), api.get(`/api/companies/${d.company_id}`)]);
    if (await formDialog('Change deal', { fields: dealFields(people.items, company.contacts, d.currency, d), values: d, submit: (values) => api.patch(`/api/deals/${d.id}`, values) })) await ctx.refresh();
  };
  const remove = async () => { if (await confirm(`Delete "${d.title}"?`, 'The deal and its history are deleted. This cannot be undone.', 'Delete deal', { kind: 'danger' })) { await api.del(`/api/deals/${d.id}`); message('The deal is deleted.'); ctx.go('#/pipeline'); } };
  return {
    title: d.title,
    node: h('div', { class: 'stack' }, section(null, thread(steps, 'Stages of the deal')),
      bar(button('Change', change, { kind: 'main' }), button('New proposal', async () => { const p = await api.post(`/api/deals/${d.id}/proposals`); ctx.go(`#/proposals/${p.id}`); }), button('New task', () => newTask(ctx, { deal_id: d.id })), !d.proposals.length && button('Delete', remove, { kind: 'danger' })),
      h('div', { class: 'columns' },
        section(null, h('div', { class: 'headline' }, sampleTag(d), stageSelect(ctx, d, 'Stage')), facts([['Company', h('a', { href: `#/companies/${d.company_id}` }, d.company_name)], ['Contact', d.contact_id && h('a', { href: `#/contacts/${d.contact_id}` }, d.contact_name)], ['Value', formatMoney(d.value_minor, d.currency)], ['Next step', d.next_step && `${d.next_step}${d.next_step_on ? `, ${day(d.next_step_on)}` : ''}`], ['Who', d.owner_name], ['Closed', d.closed_at && when(d.closed_at)], ['Reason', d.closed_reason]])),
        h('div', { class: 'stack' }, section('Proposals', d.proposals.length ? h('ul', { class: 'rows' }, d.proposals.map((p) => h('li', h('a', { href: `#/proposals/${p.id}` }, `Proposal ${p.number}`), ' ', tag(PROPOSAL[p.status], PROPOSAL_TONE[p.status]), h('span', { class: 'muted' }, ` valid until ${day(p.valid_until)}`)))) : h('p', { class: 'muted' }, 'No proposal yet.')),
          d.tasks.length > 0 && section('Tasks', taskList(ctx, d.tasks)),
          section('History', h('ol', { class: 'history' }, d.history.map((x) => h('li', h('p', { class: 'muted small' }, `${when(x.at)}${x.user_name ? ` · ${x.user_name}` : ''}`), h('p', x.from_stage ? `${DEAL_STAGE[x.from_stage]} → ${DEAL_STAGE[x.to_stage]}` : `Created as "${DEAL_STAGE[x.to_stage]}"`)))))))),
  };
}

/** The lines of a proposal with their sums, which are calculated exactly as on the printed page. */
function lines(currency, items, onInput) {
  const digits = digitsOf(currency);
  const body = h('div', { class: 'items' });
  const sum = h('dl', { class: 'facts sums' });
  const rows = [];
  const trim = (text) => text.replace(/\.?0+$/, '');
  const read = () => rows.map((r) => ({ text: r.text.value, quantity_milli: parseDecimal(r.quantity.value, 3, { grouping: false }), price_minor: parseDecimal(r.price.value, digits), tax_bp: parseDecimal(r.tax.value, 2, { grouping: false }) }));
  const update = () => {
    const values = read();
    rows.forEach((r, i) => { for (const [name, key] of [['quantity', 'quantity_milli'], ['price', 'price_minor'], ['tax', 'tax_bp']]) if (Number.isNaN(values[i][key])) r[name].setAttribute('aria-invalid', 'true'); else r[name].removeAttribute('aria-invalid'); });
    const good = values.every((v) => ![v.quantity_milli, v.price_minor, v.tax_bp].some(Number.isNaN));
    if (!good) { replace(sum, h('div', h('dt', 'Total'), h('dd', 'Please correct the marked numbers.'))); return; }
    const t = totals(values);
    replace(sum, [['Net', t.net], ...t.taxes.filter((x) => x.tax_bp > 0).map((x) => [`Tax ${formatRate(x.tax_bp)}`, x.tax]), ['Total', t.total]].map(([name, value]) => h('div', h('dt', name), h('dd', formatMoney(value, currency)))));
  };
  const add = (item) => {
    const n = rows.length + 1;
    const field = (label, element) => h('label', { class: 'field' }, h('span', label), element);
    const r = { text: h('textarea', { rows: 2, maxlength: 1000, value: item.text, 'aria-label': `Description of line ${n}` }), quantity: h('input', { inputmode: 'decimal', value: trim(decimalText(item.quantity_milli, 3)) }), price: h('input', { inputmode: 'decimal', value: decimalText(item.price_minor, digits) }), tax: h('input', { inputmode: 'decimal', value: trim(decimalText(item.tax_bp, 2)) || '0' }) };
    r.element = h('div', { class: 'item' }, field('Description', r.text), field('Quantity', r.quantity), field(`Price in ${currency}`, r.price), field('Tax in %', r.tax), button('Remove', () => { rows.splice(rows.indexOf(r), 1); r.element.remove(); update(); onInput(); }, { kind: 'quiet', name: `Remove line ${n}` }));
    rows.push(r);
    body.append(r.element);
    return r;
  };
  items.forEach(add);
  body.addEventListener('input', update);
  update();
  return { element: h('div', { class: 'wide' }, h('h3', 'Lines'), body, bar(button('Add line', () => { add({ text: '', quantity_milli: 1000, price_minor: 0, tax_bp: rows.length ? parseDecimal(rows.at(-1).tax.value, 2, { grouping: false }) || 0 : general.tax_bp }).text.focus(); update(); onInput(); })), sum), read };
}

async function proposal(ctx) {
  const p = await api.get(`/api/proposals/${Number(ctx.params.id)}`);
  const status = (next, label, kind) => button(label, async () => { await api.post(`/api/proposals/${p.id}/status`, { status: next }); message('Saved.'); await ctx.refresh(); }, { kind });
  const print = h('a', { class: 'button', href: `/print/proposals/${p.id}`, target: '_blank', rel: 'noopener' }, 'Print or save as PDF');
  const copy = button('Create a copy', async () => { const made = await api.post(`/api/proposals/${p.id}/copy`); message('The copy is a new draft.'); ctx.go(`#/proposals/${made.id}`); });
  let content;
  if (p.status === 'draft') {
    let f;
    const items = lines(p.currency, p.items, () => f.element.dispatchEvent(new Event('input')));
    f = form({
      fields: [{ name: 'recipient', label: 'Recipient', type: 'textarea', rows: 4, required: true, max: 500 }, { name: 'issued_on', label: 'Date', type: 'date', required: true }, { name: 'valid_until', label: 'Valid until', type: 'date', required: true }, { name: 'intro', label: 'Text before the lines', type: 'textarea', rows: 3, max: 5000 }, { element: items.element }, { name: 'closing', label: 'Text after the lines', type: 'textarea', rows: 3, max: 5000 }],
      values: p, label: 'Save draft', submit: async (values) => { await api.patch(`/api/proposals/${p.id}`, { ...values, items: items.read().map((i) => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, Number.isNaN(v) ? null : v]))) }); message('The proposal is saved.'); await ctx.refresh(); },
    });
    content = section(null, f.element);
  } else {
    content = section(null, facts([['Recipient', h('span', { class: 'lines' }, p.recipient)], ['Date', day(p.issued_on)], ['Valid until', `${day(p.valid_until)}${p.expired ? ' (expired)' : ''}`]]), p.intro && h('p', { class: 'lines' }, p.intro),
      table([{ label: 'Description', render: (i) => h('span', { class: 'lines' }, i.text) }, { label: 'Quantity', align: 'n', render: (i) => formatMilli(i.quantity_milli) }, { label: 'Price', align: 'n', render: (i) => formatMoney(i.price_minor, p.currency) }, { label: 'Tax', align: 'n', render: (i) => formatRate(i.tax_bp) }, { label: 'Amount', align: 'n', render: (i) => formatMoney(i.total_minor, p.currency) }], p.items, { label: 'Lines' }),
      h('dl', { class: 'facts sums' }, [['Net', p.net], ...p.taxes.filter((x) => x.tax_bp > 0).map((x) => [`Tax ${formatRate(x.tax_bp)}`, x.tax]), ['Total', p.total]].map(([name, value]) => h('div', h('dt', name), h('dd', formatMoney(value, p.currency))))), p.closing && h('p', { class: 'lines' }, p.closing));
  }
  return {
    title: `Proposal ${p.number}`,
    node: h('div', { class: 'stack' }, bar(tag(PROPOSAL[p.status], PROPOSAL_TONE[p.status]), h('a', { href: `#/pipeline/${p.deal_id}` }, p.deal_title)),
      p.status === 'draft' ? note('Save the draft, open it for printing, save it as PDF and send it with your normal mail program. Then mark it as sent; afterwards it cannot be changed any more.') : note('The proposal stays as the customer received it. For changes, create a copy.'),
      bar(print, p.status === 'draft' && status('sent', 'Mark as sent', 'main'), p.status === 'sent' && [status('accepted', 'Accepted', 'main'), status('declined', 'Declined')], ['accepted', 'declined'].includes(p.status) && status('sent', 'Undo the decision'), copy), content),
  };
}
export const routes = [{ path: '/pipeline', nav: 'pipeline', render: board }, { path: '/pipeline/:id', nav: 'pipeline', render: deal }, { path: '/proposals/:id', nav: 'pipeline', render: proposal }];
