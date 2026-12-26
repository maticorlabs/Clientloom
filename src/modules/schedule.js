import { conflict, notFound } from '../core/errors.js';
import { isWindowOpen, nextWindowOpen, systemZone } from '../core/timezone.js';
import { bool, check, int, list, time } from '../core/validate.js';
import { invalid } from '../core/errors.js';

const ALL = [1, 2, 3, 4, 5, 6, 7];
/** The kinds of work and when they run if nobody changes it. */
export const JOBS = {
  research: { days: ALL, start: '00:00', end: '24:00', interval: 5 },
  sending: { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', interval: 1 },
  inbox: { days: ALL, start: '00:00', end: '24:00', interval: 5 },
  publishing: { days: ALL, start: '00:00', end: '24:00', interval: 1 },
  reminders: { days: ALL, start: '06:00', end: '22:00', interval: 60 },
  maintenance: { days: ALL, start: '00:00', end: '24:00', interval: 1440 },
};

/** Days, hours and intervals of the jobs, and the switch that pauses everything. */
export function createSchedule({ db, clock, settings, audit }) {
  for (const [name, d] of Object.entries(JOBS)) {
    db.run('INSERT INTO jobs (name, enabled, days, start_time, end_time, interval_minutes) VALUES (?, 1, ?, ?, ?, ?) ON CONFLICT DO NOTHING', name, JSON.stringify(d.days), d.start, d.end, d.interval);
  }
  const listeners = [];
  const zone = () => settings.get('general').time_zone || systemZone();
  function get(name) {
    const row = db.get('SELECT * FROM jobs WHERE name = ?', name) ?? (() => { throw notFound('This job'); })();
    return { name, enabled: Boolean(row.enabled), days: JSON.parse(row.days), start: row.start_time, end: row.end_time, interval_minutes: row.interval_minutes, last_run_at: row.last_run_at };
  }
  const paused = () => Boolean(db.get("SELECT 1 AS x FROM internal WHERE name = 'paused'"));
  return {
    get, paused, zone,
    onPause(listener) { listeners.push(listener); },
    all: () => Object.keys(JOBS).map(get),
    isOpen: (name) => isWindowOpen(get(name), clock.now(), zone()),
    nextOpen: (name, from = clock.now()) => nextWindowOpen(get(name), from, zone()),
    update(user, name, input) {
      const old = get(name);
      const data = check({ enabled: bool(), days: list(int(1, 7), 7, { min: 1 }), start: time(), end: time({ midnight: true }), interval_minutes: int(1, 1440) }, input, { partial: true });
      const next = { ...old, ...data };
      if (next.end <= next.start) throw invalid('The end must be later than the start on the same day.', { end: 'must be later than the start' });
      db.run('UPDATE jobs SET enabled = ?, days = ?, start_time = ?, end_time = ?, interval_minutes = ? WHERE name = ?', Number(next.enabled), JSON.stringify([...next.days].sort()), next.start, next.end, next.interval_minutes, name);
      audit.record(user, 'schedule changed', { type: 'job', detail: { job: name, fields: Object.keys(data) } });
      return get(name);
    },
    /** Everybody may stop everything; only an administrator starts it again. */
    pause(user) {
      if (paused()) throw conflict('All work is already paused.');
      db.run("INSERT INTO internal (name, value) VALUES ('paused', '1')");
      audit.record(user, 'all work paused');
      for (const listener of listeners) listener();
    },
    resume(user) {
      db.run("DELETE FROM internal WHERE name = 'paused'");
      audit.record(user, 'work continued');
    },
  };
}
