import { api } from '../api.js';
import { h, replace } from '../dom.js';
import { number, plural } from '../format.js';
import { LEGAL, LEGAL_HELP } from '../labels.js';
import { bar, button, empty, fail, form, link, section, table } from '../ui.js';

const FIELD = { company_name: 'Company', website: 'Website', industry: 'Industry', city: 'City', country: 'Country', address: 'Address', company_phone: 'Telephone of the company', tags: 'Tags', description: 'Description', full_name: 'Name of the person', first_name: 'First name', last_name: 'Last name', role: 'Role', email: 'E-mail', phone: 'Telephone of the person' };

/** Reads UTF-8, and the usual Windows encoding if the file is not valid UTF-8. */
export function decode(buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { return new TextDecoder('windows-1252').decode(buffer); }
}

async function render(ctx) {
  const area = h('div', { class: 'stack' });
  const errors = (list, count) => count > 0 && h('details', { open: count <= 10 }, h('summary', `${plural(count, 'line')} cannot be used`), h('ul', list.map((e) => h('li', `Line ${e.line}: ${e.reason}`))));

  async function preview(text, name, mapping) {
    const p = await api.post('/api/import/preview', { text, ...(mapping && { mapping }) });
    const columns = [[null, 'Not used'], ...p.header.map((t, i) => [i, t || `Column ${i + 1}`])];
    const selects = Object.fromEntries(p.fields.map((f) => [f, h('select', { id: `map-${f}`, on: { change: () => preview(text, name, Object.fromEntries(p.fields.map((x) => [x, columns[selects[x].selectedIndex][0]]).filter(([, v]) => v !== null))).catch(fail) } }, columns.map(([v, t]) => h('option', { selected: (p.mapping[f] ?? null) === v }, t)))]));
    const run = p.valid > 0 && form({
      label: `Import ${plural(p.valid, 'line')}`, fields: [{ name: 'source', label: 'Where does this list come from?', required: true, max: 200, wide: true, placeholder: 'Visitors of our stand at the trade fair 2026', help: 'This is stored with every contact and stands below the messages of a campaign, because people should know it.' }, { name: 'legal_basis', label: 'Legal basis for all contacts', type: 'select', options: Object.entries(LEGAL), help: LEGAL_HELP }, { name: 'legal_note', label: 'Note', max: 500, help: 'For consent: when and how was it given?' }],
      values: { legal_basis: 'undecided' },
      submit: async (values) => {
        const r = await api.post('/api/import', { text, mapping: p.mapping, ...values });
        replace(area, section('Import finished', h('dl', { class: 'numbers' }, [['new companies', r.companies_created], ['known companies', r.companies_known], ['new contacts', r.contacts_created], ['known contacts', r.contacts_known]].map(([t, n]) => h('div', h('dt', t), h('dd', number(n))))), errors(r.errors, r.error_count), bar(link('Show companies', '#/companies', 'button main'), link('Show contacts', '#/contacts'))));
      },
    });
    replace(area, section(`Columns of ${name}`, h('p', { class: 'muted' }, 'Choose for each kind of information the column of your file. Company, website or e-mail is needed.'), h('div', { class: 'fields' }, p.fields.map((f) => h('div', { class: 'field' }, h('label', { for: `map-${f}` }, FIELD[f]), selects[f])))),
      section('Preview', p.sample.length ? table([{ label: 'Company', render: (s) => s.company.name }, { label: 'Website', render: (s) => s.company.website }, { label: 'Country', render: (s) => s.company.country }, { label: 'Contact', render: (s) => s.contact && [s.contact.first_name, s.contact.last_name].filter(Boolean).join(' ') }, { label: 'Role', render: (s) => s.contact?.role }, { label: 'E-mail', render: (s) => s.contact?.email }], p.sample, { label: 'Preview' }) : empty(p.usable ? 'No line can be used.' : 'Assign the company, the website or the e-mail address first.'), errors(p.errors, p.error_count)),
      run && section('Import', run.element));
  }
  const file = h('input', { type: 'file', id: 'file', accept: '.csv,.txt,text/csv', on: { change: async () => {
    const chosen = file.files[0];
    if (!chosen) return;
    try {
      if (chosen.size > 5 * 1024 * 1024) throw Object.assign(new Error(), { text: 'The file is larger than 5 MB. Please divide it.' });
      await preview(decode(await chosen.arrayBuffer()), chosen.name);
    } catch (error) { replace(area, section(null, empty(error.text ?? error.message))); }
  } } });
  return { title: 'Import from a file', node: h('div', { class: 'stack' }, section('Choose a file', h('p', 'A CSV file with one line per company or contact and headings in the first line. Excel saves such files with "Save as", "CSV UTF-8".'), h('div', { class: 'field' }, h('label', { for: 'file' }, 'CSV file'), file), h('p', { class: 'muted small' }, 'Known companies and contacts are not created twice. Empty fields of known companies are filled in.')), area, bar(button('Back', () => ctx.go('#/companies'), { kind: 'quiet' }))) };
}
export const routes = [{ path: '/import', nav: 'companies', render }];
