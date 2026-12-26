import http from 'node:http';
import { AppError, forbidden, notFound, invalid } from '../core/errors.js';
import { randomToken } from '../core/text.js';

const ROLES = ['open', 'user', 'admin'];
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

/** A finished answer that is not JSON, for example a file. */
export class Reply {
  constructor(status, headers, body) {
    this.status = status;
    this.headers = headers;
    this.body = body;
  }
}

export async function readBody(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) throw new AppError(413, 'too_large', `The data is larger than ${Math.round(limit / 1024)} KB.`);
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > limit) throw new AppError(413, 'too_large', `The data is larger than ${Math.round(limit / 1024)} KB.`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Small router. A route without a role is a mistake and stops the start. */
export function createRouter() {
  const routes = [];
  return {
    routes,
    add(method, path, role, handler, options = {}) {
      if (!ROLES.includes(role)) throw new Error(`Route ${method} ${path} has no valid role.`);
      const names = [];
      const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, name) => { names.push(name); return '([^/]+)'; })}$`);
      routes.push({ method, path, role, handler, names, pattern, options });
    },
    find(method, pathname) {
      let known = false;
      for (const route of routes) {
        const match = route.pattern.exec(pathname);
        if (!match) continue;
        known = true;
        if (route.method !== method) continue;
        const params = {};
        route.names.forEach((name, i) => {
          try { params[name] = decodeURIComponent(match[i + 1]); } catch { params[name] = ''; }
        });
        return { route, params };
      }
      return { known };
    },
  };
}

export function hostName(header) {
  const text = String(header ?? '').toLowerCase();
  const match = /^(\[[0-9a-f:]+\]|[^:]+)(?::\d+)?$/.exec(text);
  return match ? match[1] : '';
}

/**
 * Creates the listener of the interface.
 * guard(req, route) checks sign-in, role and request token and returns {user, session}.
 */
export function createWebServer({ router, guard, serveStatic, extraHosts = [], log }) {
  const hosts = new Set(['127.0.0.1', 'localhost', '[::1]', ...extraHosts]);

  async function handle(req, res) {
    const host = hostName(req.headers.host);
    if (!hosts.has(host)) throw new AppError(403, 'wrong_host', 'This address is not served here.');
    if (!URL.canParse(req.url, 'http://localhost')) throw invalid('This address is not valid.');
    const url = new URL(req.url, 'http://localhost');
    const changing = !['GET', 'HEAD'].includes(req.method);
    if (changing) {
      const origin = req.headers.origin;
      if (origin) {
        let originHost = '';
        try { originHost = new URL(origin).host.toLowerCase(); } catch { /* 'null' or damaged */ }
        if (originHost !== String(req.headers.host).toLowerCase()) throw forbidden('The request came from another website and was refused.');
      }
    }
    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/print/')) {
      if (changing) throw new AppError(405, 'method', 'This is not possible here.');
      return serveStatic(url.pathname, req);
    }
    const { route, params, known } = router.find(req.method, url.pathname);
    if (!route) throw known ? new AppError(405, 'method', 'This is not possible here.') : notFound('This address');
    const access = await guard(req, route);
    let body;
    if (changing) {
      const data = await readBody(req, route.options.limit ?? 256 * 1024);
      if (data.length) {
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new AppError(415, 'type', 'The data must be sent as JSON.');
        try { body = JSON.parse(data.toString('utf8')); } catch { throw invalid('The data is not valid JSON.'); }
      }
      if (body !== undefined && (body === null || typeof body !== 'object' || Array.isArray(body))) throw invalid('The data must be an object.');
    }
    const result = await route.handler({ req, params, query: Object.fromEntries(url.searchParams), body: body ?? {}, ...access });
    if (result instanceof Reply) return result;
    return new Reply(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(access?.headers ?? {}) }, JSON.stringify(result ?? { ok: true }));
  }

  const server = http.createServer(async (req, res) => {
    let reply;
    try {
      reply = await handle(req, res);
    } catch (error) {
      reply = errorReply(error, log, req);
    }
    if (res.destroyed) return;
    if (!req.complete) res.setHeader('Connection', 'close');
    res.writeHead(reply.status, { ...SECURITY_HEADERS, ...reply.headers });
    res.end(req.method === 'HEAD' ? undefined : reply.body);
  });
  server.requestTimeout = 60_000;
  server.headersTimeout = 20_000;
  return server;
}

export function errorReply(error, log, req) {
  let known = error;
  if (!(error instanceof AppError)) {
    if (error?.code === 'ECONNRESET' || error?.message === 'aborted') return new Reply(400, {}, '');
    const number = randomToken(6);
    log.error('Unexpected error', { number, method: req.method, path: req.url.split('?')[0], error });
    known = new AppError(500, 'internal', `Something went wrong here. The details are in the log under the number ${number}.`);
  }
  const { code, message, fields, details } = known;
  return new Reply(known.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ error: { code, message, fields, details } }));
}

export function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
}

export function closeServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeIdleConnections();
    setTimeout(() => server.closeAllConnections(), 1500).unref();
  });
}
