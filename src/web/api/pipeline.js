import { idParam } from '../../core/validate.js';
import { proposalPage } from '../print.js';
import { Reply } from '../server.js';

/** Deals and proposals. */
export function register(router, { deals, proposals, settings }) {
  router.add('GET', '/api/deals', 'user', ({ query }) => deals.board(query));
  router.add('POST', '/api/deals', 'user', ({ user, body }) => deals.create(user, body));
  router.add('GET', '/api/deals/:id', 'user', ({ params }) => deals.get(idParam(params.id)));
  router.add('PATCH', '/api/deals/:id', 'user', ({ params, body }) => deals.update(idParam(params.id), body));
  router.add('DELETE', '/api/deals/:id', 'user', ({ user, params }) => deals.remove(user, idParam(params.id)));
  router.add('POST', '/api/deals/:id/stage', 'user', ({ user, params, body }) => deals.move(user, idParam(params.id), body));
  router.add('POST', '/api/deals/:id/proposals', 'user', ({ params, body }) => proposals.create(idParam(params.id), body));

  router.add('GET', '/api/proposals/:id', 'user', ({ params }) => proposals.get(idParam(params.id)));
  router.add('PATCH', '/api/proposals/:id', 'user', ({ params, body }) => proposals.update(idParam(params.id), body));
  router.add('POST', '/api/proposals/:id/copy', 'user', ({ params }) => proposals.copy(idParam(params.id)));
  router.add('POST', '/api/proposals/:id/status', 'user', ({ user, params, body }) => proposals.setStatus(user, idParam(params.id), body));
  router.add('GET', '/print/proposals/:id', 'user', ({ params }) => new Reply(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, proposalPage(proposals.get(idParam(params.id)), settings.get('profile'))));
}
