import { api, query } from '../api.js';
import { h } from '../dom.js';
import { day, today } from '../format.js';
import { bar, button, confirm, empty, form, formDialog, message, pager, sampleTag, section, tabs } from '../ui.js';

const people = async () => (await api.get('/api/people')).items;
/** A user who may no longer sign in stays in the choice as long as something is assigned to them. */
export const withPresent = (users, id, name) => (id && !users.some((u) => u.id === id) ? [...users, { id, name: `${name} (locked)` }] : users);
const taskFields = (users, t = {}) => [
  { name: 'title', label: 'What is to be done?', required: true, max: 300, wide: true }, { name: 'due_on', label: 'Day', type: 'date', optional: true },
  { name: 'assignee_id', label: 'Who', type: 'select', options: [[null, 'Everybody'], ...withPresent(users, t.assignee_id, t.assignee_name).map((u) => [u.id, u.name])] },
];
export async function newTask(ctx, more = {}) {
  const users = await people();
  if (await formDialog('New task', { fields: taskFields(users), values: { due_on: today(), assignee_id: ctx.user.id }, label: 'Create task', submit: (values) => api.post('/api/tasks', { ...values, ...more }) })) { message('The task is created.'); await ctx.refresh(); }
}

/** Tasks with a box to tick them off. Also used on other pages. */
export function taskList(ctx, items) {
  return h('ul', { class: 'rows tasks' }, items.map((t) => {
    const id = `task-${t.id}`;
    const box = h('input', { type: 'checkbox', id, checked: Boolean(t.done_at), on: { change: async () => {
      box.disabled = true;
      try { await api.patch(`/api/tasks/${t.id}`, { done: box.checked }); message(box.checked ? 'Done.' : 'The task is open again.'); await ctx.refresh(); } catch (error) { box.checked = !box.checked; box.disabled = false; message(error.message, 'bad'); }
    } } });
    return h('li', { class: t.done_at ? 'finished' : null }, box, h('label', { for: id }, t.title), h('span', { class: 'muted' },
      t.due_on && h('span', { class: t.overdue ? 'late' : null }, ` ${t.overdue ? 'overdue since ' : ''}${day(t.due_on)}`), t.company_name && [' · ', h('a', { href: `#/companies/${t.company_id}` }, t.company_name)], t.deal_title && [' · ', h('a', { href: `#/pipeline/${t.deal_id}` }, t.deal_title)], t.assignee_name && ` · ${t.assignee_name}`), sampleTag(t),
    ctx.path === '/tasks' && h('span', { class: 'end' }, button('Change', async () => {
      const users = await people();
      if (await formDialog('Change task', { fields: taskFields(users, t), values: t, submit: (values) => api.patch(`/api/tasks/${t.id}`, values) })) await ctx.refresh();
    }, { kind: 'quiet', name: `Change task ${t.title}` }), button('Delete', async () => {
      if (await confirm('Delete task?', `"${t.title}" is deleted.`, 'Delete task', { kind: 'danger' })) { await api.del(`/api/tasks/${t.id}`); await ctx.refresh(); }
    }, { kind: 'quiet', name: `Delete task ${t.title}` })));
  }));
}

const VIEWS = { due: 'Overdue and today', later: 'Later', done: 'Done' };
async function render(ctx) {
  const view = Object.hasOwn(VIEWS, ctx.query.view ?? '') ? ctx.query.view : 'due';
  const mine = ctx.query.mine === '1';
  const [data, users] = await Promise.all([api.get(`/api/tasks${query({ view, page: ctx.query.page, assignee_id: mine ? ctx.user.id : '' })}`), people()]);
  const add = form({ fields: taskFields(users), values: { due_on: data.today, assignee_id: ctx.user.id }, label: 'Create task', submit: async (values) => { await api.post('/api/tasks', values); message('The task is created.'); await ctx.refresh(); } });
  return {
    title: 'Tasks',
    node: h('div', { class: 'stack' }, tabs(Object.entries(VIEWS).map(([key, label]) => ({ key, label, href: `#/tasks${query({ view: key, mine })}` })), view),
      section(null, bar(h('a', { href: `#/tasks${query({ view, mine: !mine })}`, class: 'textlink' }, mine ? 'Show the tasks of everybody' : 'Show only my tasks')),
        data.items.length ? taskList(ctx, data.items) : empty({ due: 'No task is due. Replies and next steps create tasks by themselves.', later: 'No task is planned for later.', done: 'No task is done yet.' }[view]), data.total > data.pageSize && pager(data, (page) => `#/tasks${query({ view, mine, page })}`)),
      section('New task', add.element)),
  };
}
export const routes = [{ path: '/tasks', nav: 'tasks', render }];
