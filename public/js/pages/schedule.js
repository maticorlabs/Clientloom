import { api, query } from '../api.js';
import { h } from '../dom.js';
import { when } from '../format.js';
import { JOB, JOB_HELP, OUTCOME, TONE, WEEKDAY } from '../labels.js';
import { button, empty, formDialog, message, note, pager, section, table, tag } from '../ui.js';

const daysText = (days) => (days.length === 7 ? 'every day' : days.join() === '1,2,3,4,5' ? 'Monday to Friday' : days.map((d) => WEEKDAY[d]).join(', '));
const every = (minutes) => (minutes === 1 ? 'every minute' : minutes === 60 ? 'every hour' : minutes === 1440 ? 'once a day' : minutes % 60 ? `every ${minutes} minutes` : `every ${minutes / 60} hours`);

async function change(ctx, job) {
  const saved = await formDialog(`${JOB[job.name]}: when`, {
    fields: [{ name: 'enabled', label: 'Switched on', type: 'checkbox' }, { title: 'On these days' }, ...[1, 2, 3, 4, 5, 6, 7].map((d) => ({ name: `day${d}`, label: ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][d], type: 'checkbox' })),
      { name: 'start', label: 'From', required: true, max: 5, placeholder: '09:00' }, { name: 'end', label: 'Until', required: true, max: 5, placeholder: '17:00', help: '24:00 means the end of the day.' },
      { name: 'interval_minutes', label: 'Look for work every … minutes', type: 'number', min: 1, max: 1440, required: true, help: job.name === 'sending' ? 'The pauses between messages are set under Settings, Mail.' : null }],
    values: { ...job, ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [`day${d}`, job.days.includes(d)])) },
    submit: (v) => api.patch(`/api/schedule/${job.name}`, { enabled: v.enabled, start: v.start, end: v.end, interval_minutes: v.interval_minutes, days: [1, 2, 3, 4, 5, 6, 7].filter((d) => v[`day${d}`]) }),
  });
  if (saved) { message('The schedule is saved.'); await ctx.refresh(); }
}

async function render(ctx) {
  const [data, runs] = await Promise.all([api.get('/api/schedule'), api.get(`/api/schedule/runs${query({ job: ctx.query.job, page: ctx.query.page, pageSize: 20 })}`)]);
  let shown = JSON.stringify(data.jobs);
  ctx.every(4000, async () => {
    const next = JSON.stringify((await api.get('/api/schedule', { background: true })).jobs);
    if (next !== shown && ctx.isCurrent() && !document.querySelector('dialog')) { shown = next; await ctx.refresh(); }
  });
  const again = () => ctx.refresh();
  window.addEventListener('clientloom:state', again);
  ctx.onLeave(() => window.removeEventListener('clientloom:state', again));
  return {
    title: 'Schedule',
    node: h('div', { class: 'stack' }, data.paused && note('All automatic work is paused. Nothing is read, sent or published until an administrator continues.', 'weld'),
      section('Automatic work', h('p', { class: 'muted' }, `Times are in the zone ${data.time_zone}. The program works only while it is running on this PC.`), table([
        { label: 'Work', render: (j) => [JOB[j.name], h('div', { class: 'muted small' }, JOB_HELP[j.name])] },
        { label: 'When', render: (j) => (j.enabled ? `${daysText(j.days)}, ${j.start === '00:00' && j.end === '24:00' ? 'all day' : `${j.start} to ${j.end}`}, ${every(j.interval_minutes)}` : tag('Switched off')) },
        { label: 'Next', render: (j) => (j.running ? tag('Running', 'woad') : j.next_run_at ? when(j.next_run_at) : '–') },
        { label: 'Last result', render: (j) => j.last && [tag(OUTCOME[j.last.outcome], TONE[j.last.outcome]), ` ${when(j.last.started_at)} `, h('span', { class: 'muted' }, j.last.detail)] },
        { label: '', render: (j) => h('div', { class: 'row-actions' }, !j.running && !data.paused && button('Run now', async () => { await api.post(`/api/schedule/${j.name}/run`); message(`${JOB[j.name]} has started.`); await ctx.refresh(); }, { kind: 'quiet', name: `Run ${JOB[j.name]} now` }), ctx.admin && button('Change', () => change(ctx, j), { kind: 'quiet', name: `Change times of ${JOB[j.name]}` })) },
      ], data.jobs, { label: 'Automatic work' })),
      section('Log', h('nav', { class: 'chips', 'aria-label': 'Kind of work' }, [['', 'All'], ...Object.entries(JOB)].map(([key, label]) => h('a', { href: `#/schedule${query({ job: key })}`, 'aria-current': (ctx.query.job ?? '') === key ? 'true' : null }, label))),
        runs.items.length ? [table([
          { label: 'Started', render: (r) => when(r.started_at) }, { label: 'Work', render: (r) => [JOB[r.job], r.manual && h('span', { class: 'muted' }, ' by hand')] }, { label: 'Result', render: (r) => tag(OUTCOME[r.outcome], TONE[r.outcome]) }, { label: 'Details', render: (r) => r.detail },
        ], runs.items, { label: 'Log' }), pager(runs, (page) => `#/schedule${query({ job: ctx.query.job, page })}`)] : empty('Nothing has been recorded yet. Runs without anything to do are not listed.'))),
  };
}
export const routes = [{ path: '/schedule', nav: 'schedule', render }];
