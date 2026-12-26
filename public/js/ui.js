import { ApiError } from './api.js';
import { h, replace } from './dom.js';
import { countryList, countryName, decimalText, digitsOf, formatMoney, fromField, number, parseDecimal, toField } from './format.js';

let counter = 0;
const nextId = () => `f${(counter += 1)}`;

// Messages -------------------------------------------------------------------------------------
export function message(text, kind = 'good') {
  const box = h('div', { class: `message ${kind}`, ...(kind === 'bad' && { role: 'alert' }) }, h('span', text), h('button', { type: 'button', class: 'quiet', on: { click: () => box.remove() } }, 'Close'));
  const all = document.getElementById('messages');
  all.append(box);
  while (all.childElementCount > 3) all.firstElementChild.remove();
  setTimeout(() => box.remove(), kind === 'bad' ? 15_000 : 5000);
}
export function fail(error) {
  if (error instanceof ApiError) { if (!error.signedOut) message(error.message, 'bad'); return; }
  console.error(error);
  message('Something went wrong in this page. Please load it again.', 'bad');
}

// Buttons and small parts ----------------------------------------------------------------------
/** A button that waits for its work and shows a failure. */
export function button(label, work, { kind = '', disabled = false, title, name } = {}) {
  const element = h('button', { type: 'button', class: kind, disabled, title, 'aria-label': name }, label);
  element.addEventListener('click', async () => {
    if (element.dataset.busy) return;
    element.dataset.busy = '1';
    element.setAttribute('aria-busy', 'true');
    try { await work(element); } catch (error) { fail(error); } finally { delete element.dataset.busy; element.removeAttribute('aria-busy'); }
  });
  return element;
}
export const link = (label, href, kind = 'button') => h('a', { href, class: kind }, label);
export const tag = (text, tone = '') => h('span', { class: `tag ${tone}` }, text);
export const sampleTag = (item) => item.is_sample && tag('Sample');
export const note = (text, tone = '') => h('p', { class: `note ${tone}` }, text);
export const section = (title, ...children) => h('section', { class: 'panel' }, title && h('h2', title), ...children);
export const bar = (...children) => h('div', { class: 'bar' }, ...children);
export const empty = (text, ...actions) => h('div', { class: 'empty' }, h('p', text), actions.length ? bar(...actions) : null);
export const facts = (entries) => h('dl', { class: 'facts' }, entries.filter((e) => e && e[1] !== '' && e[1] !== null && e[1] !== undefined && e[1] !== false).map(([name, value]) => h('div', h('dt', name), h('dd', value))));

/** The line with knots: done, next, open or stopped. */
export const thread = (steps, label) => h('ol', { class: 'thread', 'aria-label': label }, steps.map((s) => h('li', { class: s.state, 'aria-current': s.state === 'next' ? 'step' : null }, h('span', { class: 'knot' }), h('span', { class: 'word' }, s.label, s.state === 'stopped' && h('span', { class: 'sr' }, ' (stopped)'), s.state === 'done' && h('span', { class: 'sr' }, ' (done)')))));

export function tabs(items, current) {
  return h('nav', { class: 'tabs', 'aria-label': 'Views' }, items.filter(Boolean).map((t) => h('a', { href: t.href, 'aria-current': t.key === current ? 'page' : null }, t.label, t.count ? h('span', { class: 'count' }, number(t.count)) : null)));
}

/** A table that becomes a list of blocks on narrow screens. The first column names the row. */
export function table(columns, rows, { select, label, rowClass } = {}) {
  const used = columns.filter(Boolean);
  const boxes = [];
  const all = select && h('input', { type: 'checkbox', 'aria-label': 'Choose all on this page', on: { change: () => { for (const b of boxes) if (b.checked !== all.checked) { b.checked = all.checked; select.toggle(b.row, b.checked); } } } });
  const element = h('table', { class: 'list', 'aria-label': label },
    h('thead', h('tr', select && h('th', { class: 'choose' }, all), used.map((c) => h('th', { scope: 'col', class: [c.align, c.extra && 'extra'].filter(Boolean).join(' ') || null }, c.label)))),
    h('tbody', rows.map((row) => {
      const box = select && h('input', { type: 'checkbox', checked: select.has(row), 'aria-label': `Choose ${select.name(row)}`, on: { change: () => { select.toggle(row, box.checked); all.checked = boxes.every((b) => b.checked); } } });
      if (box) { box.row = row; boxes.push(box); }
      return h('tr', { class: rowClass?.(row) }, box && h('td', { class: 'choose' }, box), used.map((c, i) => {
        const value = c.render ? c.render(row) : row[c.key];
        const nothing = value === '' || value === null || value === undefined || value === false;
        return h(i === 0 ? 'th' : 'td', { ...(i === 0 && { scope: 'row' }), class: [c.align, nothing && 'nothing', c.extra && 'extra'].filter(Boolean).join(' ') || null, 'data-label': c.label || null }, h('div', value));
      }));
    })));
  if (all && boxes.length) all.checked = boxes.every((b) => b.checked);
  return h('div', { class: 'table' }, element);
}

export function pager({ total, page, pageSize }, hrefOf) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1) return h('p', { class: 'pager muted' }, `${number(total)} in total`);
  return h('nav', { class: 'pager', 'aria-label': 'Pages' }, page > 1 && link('Previous', hrefOf(page - 1)), h('span', `Page ${number(page)} of ${number(pages)}, ${number(total)} in total`), page < pages && link('Next', hrefOf(page + 1)));
}

// Forms ----------------------------------------------------------------------------------------
/** Forms with changes that are not saved yet. The router asks before leaving the page. */
export const unsaved = new Set();
let countryOptions;

function control(field, value, id) {
  const common = { id, name: field.name, required: field.required, placeholder: field.placeholder, autocomplete: field.autocomplete ?? 'off', 'aria-describedby': `${id}-help ${id}-error` };
  const input = (type, more = {}) => h('input', { type, ...common, ...more });
  const plain = (element) => ({ element, read: () => element.value });
  switch (field.type ?? 'text') {
    case 'textarea': return plain(h('textarea', { ...common, rows: field.rows ?? 4, maxlength: field.max, value: value ?? '' }));
    case 'select': {
      const options = field.options.map((o) => (Array.isArray(o) ? o : [o, o]));
      const element = h('select', common, options.map(([key, text]) => h('option', { value: key ?? '', selected: String(key ?? '') === String(value ?? '') }, text)));
      return { element, read: () => options[element.selectedIndex]?.[0] ?? null };
    }
    case 'checkbox': { const element = input('checkbox', { checked: Boolean(value) }); return { element, read: () => element.checked }; }
    case 'number': { const element = input('number', { min: field.min, max: field.max, step: 1, value: value ?? '' }); return { element, read: () => (element.value === '' ? null : Number(element.value)) }; }
    case 'date': { const element = input('date', { value: value ?? '' }); return { element, read: () => element.value || null }; }
    case 'datetime': { const element = input('datetime-local', { value: toField(value) }); return { element, read: () => fromField(element.value) }; }
    case 'secret': return { ...plain(input('password', { autocomplete: 'new-password', placeholder: value ? 'Stored. Leave empty to keep it.' : '' })), secret: true };
    case 'words': {
      const element = h('textarea', { ...common, rows: field.rows ?? 3, value: (value ?? []).join('\n') });
      return { element, read: () => element.value.split(/[\n;]/).map((x) => x.trim()).filter(Boolean) };
    }
    case 'country': {
      if (!countryOptions) { countryOptions = h('datalist', { id: 'countries' }, countryList().map((c) => h('option', { value: c.name }))); document.body.append(countryOptions); }
      return plain(input('text', { list: 'countries', value: countryName(value) }));
    }
    case 'money': case 'percent': case 'quantity': {
      const digits = field.type === 'money' ? digitsOf(field.currency()) : field.type === 'percent' ? 2 : 3;
      const show = (v) => (v === null || v === undefined ? '' : field.type === 'money' ? decimalText(v, digits) : decimalText(v, digits).replace(/\.?0+$/, ''));
      const element = input('text', { inputmode: 'decimal', value: show(value) });
      const read = () => (element.value.trim() === '' ? (field.required ? null : 0) : parseDecimal(element.value, digits, { grouping: field.type === 'money' }));
      const echo = h('span', { class: 'echo' });
      const update = () => { const v = read(); echo.textContent = field.type !== 'money' ? '' : Number.isNaN(v) ? 'Please write the amount like 1234.50' : v ? formatMoney(v, field.currency()) : ''; };
      element.addEventListener('input', update);
      update();
      return { element, extra: field.type === 'money' && echo, read };
    }
    default: return plain(input(field.type ?? 'text', { maxlength: field.max, value: value ?? '', ...(field.list && { list: field.list }) }));
  }
}

/** One labelled field. Returns the element, read() and problem(text). */
export function makeField(field, value) {
  const id = nextId();
  const c = control(field, value, id);
  const error = h('p', { class: 'error', id: `${id}-error` });
  const help = field.help && h('p', { class: 'help', id: `${id}-help` }, field.help);
  const label = h('label', { for: id }, field.label, field.optional && h('span', { class: 'muted' }, ' (optional)'));
  const element = field.type === 'checkbox'
    ? h('div', { class: 'field check wide' }, h('div', { class: 'line' }, c.element, label), help, error)
    : h('div', { class: `field${field.wide || ['textarea', 'words'].includes(field.type) ? ' wide' : ''}` }, label, field.before, c.element, c.extra, help, error);
  return {
    element, input: c.element, read: c.read, secret: c.secret,
    problem(text) {
      error.textContent = text ?? '';
      if (text) c.element.setAttribute('aria-invalid', 'true'); else c.element.removeAttribute('aria-invalid');
    },
  };
}

/**
 * A form with labels, help and errors at the fields. submit(values) may throw an ApiError whose
 * `fields` name the wrong entries. `track` asks before unsaved entries are lost.
 */
export function form({ fields, values = {}, submit, label = 'Save', track = true, extra = [], kind = 'main', after }) {
  const made = new Map(fields.filter((f) => f?.name).map((f) => [f.name, makeField(f, values[f.name] ?? f.value)]));
  const general = h('p', { class: 'error general', role: 'alert' });
  const send = h('button', { type: 'submit', class: kind }, label);
  const read = () => Object.fromEntries([...made].map(([name, f]) => [name, f.read()]));
  const element = h('form', { novalidate: true, class: 'form' }, h('div', { class: 'fields' }, fields.filter(Boolean).map((f) => (f.name ? made.get(f.name).element : f.element ?? h('h3', { class: 'wide' }, f.title)))), after, general, bar(send, ...extra));
  const show = (error) => {
    const known = Object.entries(error.fields ?? {}).filter(([name]) => made.has(name));
    for (const [name, text] of known) made.get(name).problem(text);
    general.textContent = known.length && known.length === Object.keys(error.fields).length && error.code === 'invalid' && known.every(([name]) => error.message.includes(`"${name.replace(/_/g, ' ')}"`)) ? 'Please correct the marked entries.' : error.message;
    (known.length ? made.get(known[0][0]).input : send).focus();
  };
  if (track) element.addEventListener('input', () => unsaved.add(element));
  element.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    for (const f of made.values()) f.problem('');
    general.textContent = '';
    const data = read();
    for (const [name, f] of made) {
      const field = fields.find((x) => x?.name === name);
      if (Number.isNaN(data[name])) return show({ fields: { [name]: 'is not a clear number' }, message: 'Please correct the marked entries.', code: 'form' });
      if (field.required && (data[name] === '' || data[name] === null)) return show({ fields: { [name]: 'is required' }, message: 'Please fill in the marked entries.', code: 'form' });
      if (f.secret && !data[name]) delete data[name];
    }
    send.disabled = true;
    try {
      unsaved.delete(element);
      await submit(data, element);
    } catch (error) {
      if (track) unsaved.add(element);
      if (error instanceof ApiError) { if (!error.signedOut) show(error); } else fail(error);
    } finally { send.disabled = false; }
  });
  return { element, read, field: (name) => made.get(name), show };
}

// Dialogs --------------------------------------------------------------------------------------
/** Opens a dialog. build(close) returns its content; the promise gives the value of close(value). */
export function dialog(title, build, { wide = false } = {}) {
  return new Promise((resolve) => {
    const id = nextId();
    let result;
    const element = h('dialog', { 'aria-labelledby': id, class: wide ? 'large' : null });
    const close = (value) => { result = value; element.close(); };
    add(element, id, title, close);
    const content = build(close);
    element.append(content instanceof Node ? content : h('div', content));
    element.addEventListener('close', () => { for (const f of element.querySelectorAll('form')) unsaved.delete(f); element.remove(); resolve(result); });
    document.body.append(element);
    element.showModal();
  });
}
function add(element, id, title, close) {
  element.append(h('header', h('h2', { id }, title), h('button', { type: 'button', class: 'quiet', on: { click: () => close() } }, 'Close')));
}
/** A form in a dialog. Resolves with the answer of submit, or undefined if closed. */
export const formDialog = (title, options) => dialog(title, (close) => {
  const f = form({ track: false, ...options, submit: async (values) => { const answer = await options.submit(values); close(answer ?? true); }, extra: [h('button', { type: 'button', on: { click: () => close() } }, 'Cancel')] });
  options.ready?.(f);
  return h('div', options.text && h('p', options.text), f.element);
}, options);
export const confirm = (title, text, label, { kind = 'main' } = {}) => dialog(title, (close) => h('div', [text].flat().map((t) => (t instanceof Node ? t : h('p', t))), bar(h('button', { type: 'button', class: kind, on: { click: () => close(true) } }, label), h('button', { type: 'button', on: { click: () => close(false) } }, 'Cancel'))));

/** A field that searches while typing and lets a person choose one result. */
export function picker({ label, search, show, onChoose, help }) {
  const id = nextId();
  const list = h('ul', { class: 'choices', id: `${id}-list` });
  const input = h('input', { type: 'search', id, autocomplete: 'off', 'aria-controls': `${id}-list` });
  let timer;
  let round = 0;
  const run = async () => {
    const mine = (round += 1);
    try {
      const items = await search(input.value.trim());
      if (mine !== round) return;
      replace(list, items.length ? items.map((item) => h('li', button(show(item), () => { replace(list); input.value = ''; return onChoose(item); }, { kind: 'choice' }))) : h('li', { class: 'muted' }, 'Nothing found.'));
    } catch (error) { fail(error); }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
  input.addEventListener('focus', () => { if (!list.childElementCount) run(); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') event.preventDefault(); });
  return h('div', { class: 'field wide picker' }, h('label', { for: id }, label), input, help && h('p', { class: 'help' }, help), list);
}

/** Filters above a list. Changes go into the address, so that "back" works. */
export function filters(fields, values, apply) {
  const made = fields.map((f) => [f.name, makeField(f, values[f.name])]);
  const send = () => apply(Object.fromEntries(made.map(([name, f]) => [name, f.read()])));
  let timer;
  const element = h('form', { class: 'filters', role: 'search', on: { submit: (event) => { event.preventDefault(); clearTimeout(timer); send(); } } }, made.map(([, f]) => f.element));
  element.addEventListener('change', (event) => { if (event.target.type !== 'search') send(); });
  element.addEventListener('input', (event) => { if (event.target.type === 'search') { clearTimeout(timer); timer = setTimeout(send, 400); } });
  return element;
}
