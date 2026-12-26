import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, HOUR, MINUTE } from '../../src/core/clock.js';
import { signedIn, tempDir, testApp, until } from '../support/helpers.js';
import { websites } from '../support/standins.js';

const job = (status, name) => status.jobs.find((j) => j.name === name);

test('jobs run at their days, hours and intervals and show the next run', async (t) => {
  const { app, clock, admin } = await signedIn(t);
  await admin.ok('PUT', '/api/settings/general', { time_zone: 'Europe/Berlin' });
  await admin.ok('PATCH', '/api/schedule/reminders', { days: [1, 3], start: '10:00', end: '12:00', interval_minutes: 60 });
  assert.equal((await admin.patch('/api/schedule/reminders', { start: '12:00' })).status, 400);
  assert.equal((await admin.patch('/api/schedule/reminders', { days: [] })).status, 400);
  assert.equal((await admin.patch('/api/schedule/nothing', { enabled: true })).status, 404);
  let runs = 0;
  app.reminders.run = () => { runs += 1; return 1; };
  // Monday 2 March 2026, 09:00 UTC is 10:00 in Berlin.
  const starts = [];
  for (; clock.now() < Date.parse('2026-03-05T00:00:00Z'); clock.advance(10 * MINUTE)) {
    const before = runs;
    await Promise.all(app.scheduler.tick());
    if (runs > before) starts.push(new Date(clock.now()).toISOString().slice(5, 16));
  }
  assert.deepEqual(starts, ['03-02T09:00', '03-02T10:00', '03-04T09:00', '03-04T10:00']);
  clock.set('2026-03-02T09:30:00.000Z');
  app.db.run("UPDATE jobs SET last_run_at = '2026-03-02T09:00:00.000Z' WHERE name = 'reminders'");
  const status = app.scheduler.status();
  assert.equal(job(status, 'reminders').next_run_at, '2026-03-02T10:00:00.000Z');
  assert.equal(job(status, 'reminders').last.outcome, 'ok');
  const { items } = app.scheduler.runs({ job: 'reminders', offset: 0, pageSize: 50 });
  assert.equal(items.length, 4);
  assert.equal(items[0].detail, '1 task created');
});

test('pause stops the work that is going on and prevents new work; only an administrator continues', async (t) => {
  let release;
  const web = await websites(t, { 'one.example': { '/': (e, res) => { release = res; } }, 'two.example': { '/': '<title>Two</title><p>x</p>' } });
  const { app, sales, admin } = await signedIn(t, { app: { testHosts: web.testHosts, sleep: async () => {} } });
  await sales.ok('POST', '/api/research/targets', { text: 'one.example two.example' });
  await sales.ok('POST', '/api/schedule/research/run');
  await until(() => release, 'the first website');
  assert.equal(job(await sales.ok('GET', '/api/schedule'), 'research').running, true);
  assert.equal((await sales.ok('POST', '/api/schedule/pause')).paused, true);
  await app.scheduler.waitFor('research');
  assert.deepEqual(app.db.all('SELECT status FROM research_targets').map((r) => r.status), ['waiting', 'waiting']);
  assert.deepEqual(app.scheduler.tick(), []);
  assert.equal((await sales.post('/api/schedule/research/run')).status, 409);
  assert.equal((await sales.post('/api/schedule/resume')).status, 403);
  assert.equal(job(await sales.ok('GET', '/api/schedule'), 'research').next_run_at, null);
  await admin.ok('POST', '/api/schedule/resume');
  web.testHosts.delete('one.example');
  app.db.run("DELETE FROM research_targets WHERE domain = 'one.example'");
  await sales.ok('POST', '/api/research/run');
  assert.equal((await app.scheduler.waitFor('research')).text, '1 website read, 0 failed');
});

test('after a restart interrupted work is marked and not started twice', async (t) => {
  const dataDir = tempDir();
  const first = testApp(t, { dataDir });
  first.db.run("INSERT INTO job_runs (job, started_at, outcome) VALUES ('reminders', '2026-03-02T08:59:00.000Z', 'running')");
  first.db.run("UPDATE jobs SET last_run_at = '2026-03-02T08:59:30.000Z'");
  const { clock } = first;
  await first.stop();
  const second = testApp(t, { dataDir, clock });
  assert.equal(second.db.get('SELECT outcome FROM job_runs').outcome, 'interrupted');
  assert.equal(second.scheduler.tick().length, 0);
  clock.advance(HOUR);
  assert.ok(second.scheduler.tick().length >= 3);
  await second.scheduler.idle();
});

test('an error in one job is logged and does not stop the others', async (t) => {
  const { app, clock } = await signedIn(t);
  app.reminders.run = () => { throw new Error('broken'); };
  await Promise.all(app.scheduler.tick());
  assert.equal(app.db.get("SELECT outcome FROM job_runs WHERE job = 'reminders'").outcome, 'error');
  assert.equal(app.db.get("SELECT outcome FROM job_runs WHERE job = 'maintenance'").outcome, 'ok');
  assert.equal(app.db.get("SELECT count(*) AS n FROM job_runs WHERE job = 'sending'").n, 0, 'work without result leaves no entry');
  clock.set('2026-03-01T09:00:00.000Z');
  assert.ok(app.scheduler.tick().length > 0, 'a clock that was set back does not block the jobs');
  await app.scheduler.idle();
});

test('reminders appear once each', async (t) => {
  const { app, clock, sales } = await signedIn(t);
  const firm = await sales.ok('POST', '/api/companies', { name: 'Firm' });
  const open = await sales.ok('POST', '/api/deals', { title: 'Open', company_id: firm.id });
  const planned = await sales.ok('POST', '/api/deals', { title: 'Planned', company_id: firm.id, next_step: 'Call', next_step_on: '2026-03-04' });
  const p = await sales.ok('POST', `/api/deals/${planned.id}/proposals`, { valid_until: '2026-03-06' });
  await sales.ok('POST', `/api/proposals/${p.id}/status`, { status: 'sent' });
  assert.equal(app.reminders.run(), 0);
  clock.advance(2 * DAY);
  assert.equal(app.reminders.run(), 3);
  assert.equal(app.reminders.run(), 0);
  const titles = app.tasks.list({ view: 'due' }).items.map((x) => [x.title, x.deal_id]);
  assert.deepEqual(titles, [['Decide the next step: Open', open.id], ['Call (Planned)', planned.id], ['Ask about proposal 2026-0001, valid until 2026-03-06', planned.id]]);
  app.db.run('UPDATE tasks SET done_at = ?', new Date(clock.now()).toISOString());
  clock.advance(DAY);
  assert.equal(app.reminders.run(), 0);
});
