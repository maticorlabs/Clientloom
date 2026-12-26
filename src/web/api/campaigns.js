import { idParam } from '../../core/validate.js';
import { PLACEHOLDERS } from '../../modules/mail/compose.js';
import { PRESETS } from '../../modules/mail/smtp.js';

/** Campaigns, sending and the do-not-contact list. Approving is for administrators only. */
export function register(router, { campaigns, sender, smtp, suppression }) {
  const at = (params) => idParam(params.id);
  router.add('GET', '/api/campaigns', 'user', () => campaigns.list());
  router.add('POST', '/api/campaigns', 'user', ({ user, body }) => campaigns.create(user, body));
  router.add('GET', '/api/campaigns/placeholders', 'user', () => ({ items: Object.entries(PLACEHOLDERS).map(([name, label]) => ({ name, label })) }));
  router.add('GET', '/api/campaigns/:id', 'user', ({ params }) => campaigns.get(at(params)));
  router.add('PATCH', '/api/campaigns/:id', 'user', ({ params, body }) => campaigns.update(at(params), body));
  router.add('DELETE', '/api/campaigns/:id', 'user', ({ user, params }) => campaigns.remove(user, at(params)));
  router.add('POST', '/api/campaigns/:id/copy', 'user', ({ user, params }) => campaigns.copy(user, at(params)));
  router.add('PUT', '/api/campaigns/:id/steps', 'user', ({ params, body }) => campaigns.setSteps(at(params), body));
  router.add('GET', '/api/campaigns/:id/recipients', 'user', ({ params, query }) => campaigns.recipients(at(params), query));
  router.add('POST', '/api/campaigns/:id/recipients', 'user', ({ params, body }) => campaigns.addRecipients(at(params), body));
  router.add('POST', '/api/campaigns/:id/recipients/remove', 'user', ({ params, body }) => campaigns.removeRecipients(at(params), body));
  router.add('GET', '/api/campaigns/:id/messages', 'user', ({ params, query }) => campaigns.messages(at(params), query));
  router.add('GET', '/api/campaigns/:id/review', 'user', ({ params }) => campaigns.review(at(params)));
  router.add('POST', '/api/campaigns/:id/preview', 'user', ({ params, body }) => campaigns.preview(at(params), body));
  router.add('POST', '/api/campaigns/:id/test', 'user', ({ user, params, body }) => campaigns.test(user, at(params), body));
  router.add('POST', '/api/campaigns/:id/approve', 'admin', ({ user, params, body }) => campaigns.approve(user, at(params), body));
  router.add('POST', '/api/campaigns/:id/pause', 'user', ({ user, params }) => campaigns.pause(user, at(params)));
  router.add('POST', '/api/campaigns/:id/resume', 'admin', ({ user, params }) => campaigns.resume(user, at(params)));
  router.add('POST', '/api/messages/:id/resolve', 'admin', ({ user, params, body }) => campaigns.resolve(user, at(params), body));

  router.add('GET', '/api/sending', 'user', () => sender.status());
  router.add('POST', '/api/sending/retry', 'admin', () => { sender.clearProblem(); return sender.status(); });
  router.add('GET', '/api/mail/presets', 'admin', () => ({ items: PRESETS }));
  router.add('POST', '/api/mail/test', 'admin', () => smtp.test());

  router.add('GET', '/api/suppression', 'user', ({ query }) => suppression.list(query));
  router.add('POST', '/api/suppression', 'user', ({ user, body }) => suppression.add(user, body));
  router.add('DELETE', '/api/suppression/:id', 'admin', ({ user, params, body }) => suppression.remove(user, at(params), body));
}
