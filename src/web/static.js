import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { notFound } from '../core/errors.js';
import { Reply } from './server.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8' };

/** Pure modules that the interface shares with the program. Nothing else of the source is served. */
const SHARED = ['clock.js', 'timezone.js', 'money.js'];

/** Serves only files that existed in the folder at the start, so no path can lead outside. */
export function createStatic(root, core) {
  const files = new Map();
  const add = (address, full, type) => {
    const body = fs.readFileSync(full);
    files.set(address, { type, body, etag: `"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 20)}"` });
  };
  for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(entry.parentPath, entry.name);
    const type = TYPES[path.extname(full)];
    if (type) add(`/${path.relative(root, full).split(path.sep).join('/')}`, full, type);
  }
  for (const name of SHARED) add(`/src/core/${name}`, path.join(core, name), TYPES['.js']);
  return (pathname, req) => {
    const file = files.get(pathname === '/' ? '/index.html' : pathname);
    if (!file) throw notFound('This page');
    const headers = { 'Content-Type': file.type, ETag: file.etag, 'Cache-Control': 'no-cache' };
    return req.headers['if-none-match'] === file.etag ? new Reply(304, headers, undefined) : new Reply(200, headers, file.body);
  };
}
