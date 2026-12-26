import { MINUTE, iso, nowIso } from '../core/clock.js';
import { AppError, conflict, notFound } from '../core/errors.js';
import { shorten } from '../core/text.js';
import { JOBS } from './schedule.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const REASONS = {
  paused: 'All work is paused', switched_off: 'Sending is switched off', settings: 'Settings are missing', problem: 'The mail server has a problem', window: 'Outside the chosen hours', day_limit: 'Limit of the day reached', hour_limit: 'Limit of the hour reached',
  gap: 'Waiting between two messages', nothing: 'Nothing is due', unclear: 'One transfer is unclear', temporary: 'The server asked to try again later', permanent: 'One message was refused', refused: 'The server refused the content', server: 'The mail server has a problem', stopped: 'The program ends',
};

/** Starts each kind of work at its time. Work that did nothing leaves no entry in the log. */
export function createScheduler({ db, clock, log, schedule, research, sender, inbox, posts, reminders, maintenance }) {
  const running = new Map();
  let closed = false;
  let timer = null;

  db.run("UPDATE job_runs SET outcome = 'interrupted', ended_at = ?, detail = 'The program ended during this work.' WHERE outcome = 'running'", nowIso(clock));

  // Each job returns a sentence for the log, or null if there was nothing to do.
  const work = {
    async research(manual) {
      const repeats = manual ? 0 : research.queueRepeats();
      let done = 0;
      let failed = 0;
      while (!closed && !schedule.paused() && (manual || schedule.isOpen('research'))) {
        const result = await research.runNext();
        if (!result) break;
        if (result.ok) done += 1; else failed += 1;
      }
      return done + failed + repeats ? `${plural(done, 'website')} read, ${failed} failed${repeats ? `, ${repeats} due again` : ''}` : null;
    },
    async sending() {
      const result = await sender.sendNext();
      if (result.sent) return '1 message sent';
      return result.message_id || result.reason === 'problem' ? { text: `${REASONS[result.reason]}${result.detail ? `: ${result.detail}` : ''}`, quiet: result.reason === 'problem' } : { text: REASONS[result.reason] ?? 'Nothing sent', quiet: true };
    },
    async inbox() {
      const c = await inbox.run(() => closed || schedule.paused());
      if (!c) return { text: 'No mailbox is connected', quiet: true };
      const text = `${plural(c.read, 'new message')} looked at: ${plural(c.reply, 'reply', 'replies')}, ${plural(c.bounce, 'delivery failure')}, ${plural(c.absence, 'absence note')}, ${plural(c.unsubscribe, 'unsubscription')}${c.failed ? `, ${c.failed} not readable` : ''}`;
      return { text, quiet: !c.read };
    },
    publishing: () => posts.publishDue(),
    async reminders() {
      const n = reminders.run();
      return n ? `${plural(n, 'task')} created` : null;
    },
    maintenance: () => maintenance.run(),
  };

  function begin(name, manual) {
    const startedAt = nowIso(clock);
    db.run('UPDATE jobs SET last_run_at = ? WHERE name = ?', startedAt, name);
    const { id } = db.run("INSERT INTO job_runs (job, started_at, outcome, manual) VALUES (?, ?, 'running', ?)", name, startedAt, Number(manual));
    const task = (async () => {
      let outcome = 'ok';
      let result = null;
      try {
        result = await work[name](manual);
      } catch (error) {
        outcome = 'error';
        result = error instanceof AppError ? error.message : 'An unexpected error occurred. The details are in the log file.';
        if (!(error instanceof AppError)) log.error(`The job ${name} failed`, { error });
      }
      const { text, quiet = false } = typeof result === 'string' ? { text: result } : result ?? { text: 'Nothing to do', quiet: true };
      if (quiet && !manual && outcome === 'ok') db.run('DELETE FROM job_runs WHERE id = ?', id);
      else db.run('UPDATE job_runs SET ended_at = ?, outcome = ?, detail = ? WHERE id = ?', nowIso(clock), outcome, shorten(text, 500), id);
      return { outcome, text };
    })().finally(() => running.delete(name));
    running.set(name, task);
    return task;
  }

  function nextRun(job, paused) {
    if (paused || !job.enabled) return null;
    const last = job.last_run_at ? Date.parse(job.last_run_at) : 0;
    const from = last > clock.now() ? clock.now() : Math.max(clock.now(), last + job.interval_minutes * MINUTE);
    const at = schedule.nextOpen(job.name, from);
    return at && iso(at);
  }

  const api = {
    /** Starts everything that is due. Called by the timer; tests call it themselves. */
    tick() {
      if (closed || schedule.paused()) return [];
      const started = [];
      for (const name of Object.keys(JOBS)) {
        if (!work[name] || running.has(name)) continue;
        const job = schedule.get(name);
        const last = job.last_run_at ? Date.parse(job.last_run_at) : null;
        // A last run in the future comes from a clock that was set back.
        const due = last === null || last > clock.now() || clock.now() - last >= job.interval_minutes * MINUTE;
        if (job.enabled && due && schedule.isOpen(name)) started.push(begin(name, false));
      }
      return started;
    },
    /** On request of a person. Hours do not matter here, except for sending, which checks them itself. */
    start(name) {
      if (!work[name]) throw notFound('This job');
      if (closed || schedule.paused()) throw conflict('All work is paused. An administrator can switch it on again.');
      if (running.has(name)) return { started: false };
      begin(name, true);
      return { started: true };
    },
    waitFor: (name) => running.get(name) ?? Promise.resolve(null),
    working: () => [...running.keys()],
    idle: () => Promise.all(running.values()),
    status() {
      const paused = schedule.paused();
      return {
        paused, time_zone: schedule.zone(), now: nowIso(clock),
        jobs: schedule.all().filter((j) => work[j.name]).map((job) => ({
          ...job, running: running.has(job.name), next_run_at: nextRun(job, paused),
          last: db.get('SELECT started_at, ended_at, outcome, detail, manual FROM job_runs WHERE job = ? ORDER BY id DESC LIMIT 1', job.name) ?? null,
        })),
      };
    },
    runs({ job, offset, pageSize }) {
      const filter = job && JOBS[job] ? 'WHERE job = ?' : '';
      const params = filter ? [job] : [];
      return { items: db.all(`SELECT id, job, started_at, ended_at, outcome, detail, manual FROM job_runs ${filter} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, pageSize, offset).map((r) => ({ ...r, manual: Boolean(r.manual) })), total: db.get(`SELECT count(*) AS n FROM job_runs ${filter}`, ...params).n };
    },
    launch() {
      if (timer) return;
      timer = setInterval(() => { try { api.tick(); } catch (error) { log.error('The scheduler failed', { error }); } }, 10_000);
      api.tick();
    },
    async stop() {
      closed = true;
      clearInterval(timer);
      research.interrupt();
      inbox.stop();
      posts.stop();
      await Promise.all([sender.stop(), ...running.values()]);
    },
  };
  schedule.onPause(() => research.interrupt());
  return api;
}
