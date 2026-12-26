import { idParam, pageOf } from '../../core/validate.js';
import { Reply } from '../server.js';

/** Schedule, replies and personal data. */
export function register(router, { schedule, scheduler, replies, inbox, privacy }) {
  router.add('GET', '/api/schedule', 'user', () => scheduler.status());
  router.add('GET', '/api/schedule/runs', 'user', ({ query }) => ({ ...scheduler.runs({ ...pageOf(query), job: query.job }), ...pageOf(query) }));
  router.add('PATCH', '/api/schedule/:job', 'admin', ({ user, params, body }) => schedule.update(user, params.job, body));
  router.add('POST', '/api/schedule/pause', 'user', ({ user }) => { schedule.pause(user); return scheduler.status(); });
  router.add('POST', '/api/schedule/resume', 'admin', ({ user }) => { schedule.resume(user); return scheduler.status(); });
  router.add('POST', '/api/schedule/:job/run', 'user', ({ params }) => scheduler.start(params.job));

  router.add('GET', '/api/replies', 'user', ({ query }) => replies.list(query));
  router.add('POST', '/api/replies', 'user', ({ user, body }) => replies.record(user, body));
  router.add('PATCH', '/api/replies/:id', 'user', ({ params, body }) => replies.update(idParam(params.id), body));
  router.add('POST', '/api/mailbox/test', 'admin', () => inbox.test());

  // Addresses are sent in the body, so that they never stand in a web address.
  router.add('POST', '/api/privacy/find', 'admin', ({ body }) => privacy.find(body));
  router.add('POST', '/api/privacy/export', 'admin', ({ user, body }) => new Reply(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="personal-data.json"', 'Cache-Control': 'no-store' }, JSON.stringify(privacy.export(user, body), null, 2)));
  router.add('POST', '/api/privacy/delete', 'admin', ({ user, body }) => privacy.delete(user, body));
}
