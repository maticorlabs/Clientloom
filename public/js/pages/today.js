import { api } from '../api.js';
import { h } from '../dom.js';
import { number, when } from '../format.js';
import { JOB } from '../labels.js';
import { bar, button, confirm, empty, link, message, note, section } from '../ui.js';
import { taskList } from './tasks.js';

const loadSample = (ctx) => button('Load sample data', async () => {
  if (!(await confirm('Load sample data?', 'Six invented companies with contacts, a campaign, deals and posts are added. They are marked "Sample", nothing is ever sent to them, and you can remove them again at any time.', 'Load sample data'))) return;
  await api.post('/api/sample');
  message('The sample data are loaded.');
  await ctx.refresh();
});

function checklist(ctx, items) {
  const needed = items.filter((i) => !i.optional);
  const open = needed.filter((i) => !i.done);
  const row = (i) => h('li', { class: i.done ? 'done' : i === open[0] ? 'next' : 'open' }, h('span', { class: 'knot' }), h('span', { class: 'word' },
    i.done || (i.admin && !ctx.admin) ? i.text : h('a', { href: i.href }, i.text), i.optional && h('span', { class: 'muted' }, ' (optional)'), i.done && h('span', { class: 'muted' }, ' – done'), !i.done && i.admin && !ctx.admin && h('span', { class: 'muted' }, ' – an administrator does this')));
  return section('First steps', h('p', { class: 'muted' }, `${needed.length - open.length} of ${needed.length} done. Open the steps one after the other.`), h('ol', { class: 'thread down' }, items.map(row)));
}

async function render(ctx) {
  const [data, schedule] = await Promise.all([api.get('/api/today'), api.get('/api/schedule')]);
  const steps = data.checklist.filter((i) => !i.optional).some((i) => !i.done);
  const nothing = data.week.companies + data.week.messages + data.week.replies + data.week.open_deals === 0;
  const next = schedule.jobs.filter((j) => ['research', 'sending', 'inbox', 'publishing'].includes(j.name));
  return {
    title: 'Today',
    node: h('div', { class: 'stack' },
      data.sample && note(['This program contains sample data. ', ctx.admin ? button('Remove sample data', async () => {
        if (!(await confirm('Remove sample data?', 'All invented companies, contacts, deals and posts are removed. Your own entries stay.', 'Remove sample data', { kind: 'danger' }))) return;
        const { kept } = await api.del('/api/sample');
        message(kept ? `The sample data are removed. ${number(kept)} sample companies stay, because you added something to them.` : 'The sample data are removed.');
        await ctx.refresh();
      }, { kind: 'quiet' }) : 'An administrator can remove them.']),
      steps && checklist(ctx, data.checklist),
      section('Needs your decision', data.decisions.length
        ? h('ul', { class: 'rows' }, data.decisions.map((d) => h('li', { class: d.urgent ? 'urgent' : null }, h('a', { href: d.href }, d.text))))
        : h('p', { class: 'muted' }, 'Nothing is waiting for you.')),
      h('div', { class: 'columns' },
        section('Tasks for today', data.tasks.items.length ? taskList(ctx, data.tasks.items) : h('p', { class: 'muted' }, 'No task is due.'), bar(link('All tasks', '#/tasks', 'textlink'), data.tasks.total > data.tasks.items.length && h('span', { class: 'muted' }, `${number(data.tasks.total)} are due`))),
        section('Next runs', h('dl', { class: 'facts tight' }, next.map((j) => h('div', h('dt', JOB[j.name]), h('dd', j.running ? 'running now' : j.next_run_at ? when(j.next_run_at) : schedule.paused ? 'paused' : 'switched off')))),
          data.sending.due > 0 && h('p', { class: 'muted' }, `${number(data.sending.due)} messages are due.`), bar(link('Schedule', '#/schedule', 'textlink')))),
      section('The last seven days', nothing && !data.sample && ctx.admin
        ? empty('There is nothing to count yet. If you only want to look around, load the sample data.', loadSample(ctx))
        : h('dl', { class: 'numbers' }, [['companies added', data.week.companies], ['messages sent', data.week.messages], ['replies', data.week.replies], ['open deals', data.week.open_deals]].map(([name, n]) => h('div', h('dt', name), h('dd', number(n)))))),
      data.next_posts.length > 0 && section('Next posts', h('ul', { class: 'rows' }, data.next_posts.map((p) => h('li', h('a', { href: `#/content/${p.id}` }, p.topic || p.text.slice(0, 80)), h('span', { class: 'muted' }, ` ${when(p.planned_at)}, ${p.status === 'approved' ? 'approved' : 'waits for approval'}`)))))),
  };
}
export const routes = [{ path: '/today', nav: 'today', render }];
