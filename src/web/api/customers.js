import { notFound } from '../../core/errors.js';
import { idParam } from '../../core/validate.js';
import { Reply } from '../server.js';

/** Companies, contacts, notes, duplicates, tasks, import and export. */
export function register(router, { companies, contacts, duplicates, tasks, transfer }) {
  router.add('GET', '/api/companies', 'user', ({ query }) => companies.list(query));
  router.add('POST', '/api/companies', 'user', ({ body }) => companies.create(body));
  router.add('GET', '/api/companies/:id', 'user', ({ params }) => companies.get(idParam(params.id)));
  router.add('PATCH', '/api/companies/:id', 'user', ({ params, body }) => companies.update(idParam(params.id), body));
  router.add('DELETE', '/api/companies/:id', 'user', ({ user, params }) => companies.remove(user, idParam(params.id)));
  router.add('GET', '/api/tags', 'user', () => ({ items: companies.tags() }));

  router.add('GET', '/api/contacts', 'user', ({ query }) => contacts.list(query));
  router.add('POST', '/api/contacts', 'user', ({ body }) => contacts.create(body));
  router.add('POST', '/api/contacts/legal', 'user', ({ user, body }) => contacts.setLegalBasis(user, body));
  router.add('GET', '/api/contacts/:id', 'user', ({ params }) => contacts.get(idParam(params.id)));
  router.add('PATCH', '/api/contacts/:id', 'user', ({ params, body }) => contacts.update(idParam(params.id), body));
  router.add('DELETE', '/api/contacts/:id', 'user', ({ user, params }) => contacts.remove(user, idParam(params.id)));

  router.add('POST', '/api/notes', 'user', ({ user, body }) => companies.addNote(user, body));
  router.add('DELETE', '/api/notes/:id', 'user', ({ user, params }) => companies.removeNote(user, idParam(params.id)));

  router.add('GET', '/api/duplicates', 'user', () => duplicates.list());
  router.add('POST', '/api/duplicates/distinct', 'user', ({ body }) => duplicates.markDistinct(idParam(body.a), idParam(body.b)));
  router.add('POST', '/api/duplicates/merge', 'user', ({ user, body }) => duplicates.merge(user, idParam(body.keep), idParam(body.remove)));

  router.add('GET', '/api/tasks', 'user', ({ query }) => tasks.list(query));
  router.add('POST', '/api/tasks', 'user', ({ body }) => tasks.create(body));
  router.add('PATCH', '/api/tasks/:id', 'user', ({ params, body }) => tasks.update(idParam(params.id), body));
  router.add('DELETE', '/api/tasks/:id', 'user', ({ params }) => tasks.remove(idParam(params.id)));

  const large = { limit: 12 * 1024 * 1024 };
  router.add('POST', '/api/import/preview', 'user', ({ body }) => transfer.preview(body), large);
  router.add('POST', '/api/import', 'user', ({ user, body }) => transfer.run(user, body), large);
  router.add('GET', '/api/export/:kind', 'user', ({ user, params }) => {
    if (!['companies', 'contacts'].includes(params.kind)) throw notFound('This export');
    return new Reply(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="clientloom-${params.kind}.csv"`, 'Cache-Control': 'no-store' }, transfer.export(user, params.kind));
  });
}
