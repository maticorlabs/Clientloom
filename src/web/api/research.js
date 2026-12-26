import { idParam } from '../../core/validate.js';

/** Queue of websites and search for companies. */
export function register(router, { research, search, scheduler }) {
  router.add('GET', '/api/research/targets', 'user', ({ query }) => research.list(query));
  router.add('POST', '/api/research/targets', 'user', ({ user, body }) => {
    const { origin, ...input } = body;
    return research.add(user, input, { origin: origin === 'search' ? 'search' : 'typed' });
  }, { limit: 1024 * 1024 });
  router.add('POST', '/api/research/targets/:id/again', 'user', ({ params }) => research.again(idParam(params.id)));
  router.add('DELETE', '/api/research/targets/:id', 'user', ({ params }) => research.remove(idParam(params.id)));
  router.add('POST', '/api/research/search', 'user', ({ body }) => search(body));
  // A person may start reading at once; the answer does not wait for the end.
  router.add('POST', '/api/research/run', 'user', () => ({ ...scheduler.start('research'), waiting: research.waiting() }));
}
