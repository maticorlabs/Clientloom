import { forbidden } from '../../core/errors.js';
import { idParam, pageOf } from '../../core/validate.js';
import { hostName, Reply } from '../server.js';

/** Sign-in, users, settings and audit log. */
export function register(router, { auth, settings, audit, config, version }) {
  const secure = (req) => config.extraHosts.includes(hostName(req.headers.host));
  const withCookie = (req, token, data) => new Reply(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': auth.cookie(token, secure(req)) }, JSON.stringify(data));

  router.add('GET', '/api/session', 'open', ({ user, session }) => {
    if (!user) return { user: null, setupRequired: auth.setupRequired(), version };
    const { time_zone, currency, tax_bp, consent_countries } = settings.get('general');
    return { user, csrf: session.csrf_token, setupRequired: false, version, company: settings.get('profile').company_name, general: { time_zone, currency, tax_bp, consent_countries } };
  });
  // Only somebody at this PC becomes the first administrator, nobody who comes through a proxy.
  const remote = (req) => secure(req) || ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'via'].some((name) => req.headers[name]);
  router.add('POST', '/api/setup', 'open', async ({ req, body }) => {
    if (remote(req)) throw forbidden('The first administrator can be created only at the PC on which the program runs.');
    const { user, token } = await auth.setup(body);
    return withCookie(req, token, { user });
  });
  router.add('POST', '/api/login', 'open', async ({ req, body }) => {
    const { user, token } = await auth.login(body);
    return withCookie(req, token, { user });
  });
  router.add('POST', '/api/logout', 'user', ({ req, session }) => {
    auth.logout(session);
    return withCookie(req, '', { ok: true });
  });
  router.add('POST', '/api/password', 'user', ({ user, session, body }) => auth.changePassword(user, session, body));

  router.add('GET', '/api/users', 'admin', () => ({ items: auth.listUsers() }));
  router.add('POST', '/api/users', 'admin', ({ user, body }) => auth.createUser(user, body));
  router.add('PATCH', '/api/users/:id', 'admin', ({ user, params, body }) => auth.updateUser(user, idParam(params.id), body));
  // Names for the choice of a responsible person; without addresses.
  router.add('GET', '/api/people', 'user', () => ({ items: auth.listUsers().filter((u) => u.active).map(({ id, name }) => ({ id, name })) }));

  router.add('GET', '/api/settings', 'admin', () => settings.all());
  router.add('PUT', '/api/settings/:area', 'admin', ({ user, params, body }) => settings.update(user, params.area, body));
  router.add('GET', '/api/audit', 'admin', ({ query }) => {
    const page = pageOf(query);
    return { ...audit.list(page), page: page.page, pageSize: page.pageSize };
  });
}
