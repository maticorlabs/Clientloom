import { idParam } from '../../core/validate.js';

/** Posts for LinkedIn and Instagram, and drafts by Claude. Drafts are returned, never stored. */
export function register(router, { posts, ai }) {
  const at = (params) => idParam(params.id);
  router.add('GET', '/api/posts', 'user', ({ query }) => posts.list(query));
  router.add('POST', '/api/posts', 'user', ({ user, body }) => posts.create(user, body));
  router.add('GET', '/api/posts/ideas', 'user', () => posts.ideas());
  router.add('GET', '/api/posts/limits', 'user', () => posts.limits());
  router.add('GET', '/api/posts/:id', 'user', ({ params }) => posts.get(at(params)));
  router.add('PATCH', '/api/posts/:id', 'user', ({ params, body }) => posts.update(at(params), body));
  router.add('DELETE', '/api/posts/:id', 'user', ({ user, params }) => posts.remove(user, at(params)));
  router.add('POST', '/api/posts/:id/copy', 'user', ({ user, params, body }) => posts.copy(user, at(params), body));
  router.add('POST', '/api/posts/:id/approve', 'admin', ({ user, params, body }) => posts.approve(user, at(params), body));
  router.add('POST', '/api/posts/:id/withdraw', 'user', ({ user, params }) => posts.withdraw(user, at(params)));
  router.add('POST', '/api/posts/:id/published', 'user', ({ user, params, body }) => posts.markPublished(user, at(params), body));
  router.add('POST', '/api/posts/:id/resolve', 'admin', ({ user, params, body }) => posts.resolve(user, at(params), body));

  router.add('GET', '/api/ai', 'user', () => ai.status());
  for (const kind of ['summary', 'message', 'post', 'reply']) router.add('POST', `/api/ai/${kind}`, 'user', ({ body }) => ai[kind](body));
}
