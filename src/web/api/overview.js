import { Reply } from '../server.js';

/** Today, figures, sample data and backups. */
export function register(router, { dashboard, sample, backup, schedule, scheduler }) {
  router.add('GET', '/api/today', 'user', () => dashboard.today());
  // Asked regularly by every open page: only what the frame of the page shows.
  router.add('GET', '/api/state', 'user', () => ({ paused: schedule.paused(), working: scheduler.working(), ...dashboard.badges() }));
  router.add('GET', '/api/figures', 'user', ({ query }) => dashboard.figures(query));

  router.add('GET', '/api/sample', 'user', () => sample.status());
  router.add('POST', '/api/sample', 'admin', ({ user }) => sample.load(user));
  router.add('DELETE', '/api/sample', 'admin', ({ user }) => sample.remove(user));

  router.add('GET', '/api/backups', 'admin', () => backup.list());
  router.add('POST', '/api/backups', 'admin', ({ user }) => backup.create(user));
  router.add('POST', '/api/backups/renew', 'admin', ({ user }) => backup.renew(user));
  router.add('GET', '/api/backups/:name', 'admin', ({ user, params }) => new Reply(200, { 'Content-Type': 'application/vnd.sqlite3', 'Content-Disposition': `attachment; filename="${/^[\w.-]+$/.test(params.name) ? params.name : 'backup'}"`, 'Cache-Control': 'no-store' }, backup.read(user, params.name)));
}
