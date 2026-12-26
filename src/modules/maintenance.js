import { DAY, iso, nowIso } from '../core/clock.js';

/** Daily tidying: old sign-ins, logs and counters. */
export function createMaintenance({ db, clock, backup }) {
  return {
    async run() {
      const before = (days) => iso(clock.now() - days * DAY);
      db.tx(() => {
        db.run('DELETE FROM sessions WHERE expires_at < ?', nowIso(clock));
        db.run("DELETE FROM job_runs WHERE started_at < ? AND outcome <> 'running'", before(90));
        db.run('DELETE FROM send_log WHERE at < ?', before(8));
      });
      db.exec('PRAGMA optimize');
      return backup.daily() ? 'Backup created, old log entries removed' : 'Old log entries removed';
    },
  };
}
