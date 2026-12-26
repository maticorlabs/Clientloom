import fs from 'node:fs';
import path from 'node:path';
import { iso } from './clock.js';

const SECRET_FIELD = /pass|secret|token|authorization|cookie|api[-_]?key|csrf/i;
const EMAIL = /([\p{L}\p{N}._%+'-])[\p{L}\p{N}._%+'-]*@([\p{L}\p{N}.-]+\.[\p{L}]{2,})/gu;

/** Removes secrets and shortens addresses in anything that is written to the log. */
export function maskText(text) {
  return String(text)
    .replace(/sk-ant-[\w-]+/g, 'sk-ant-***')
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]+/gi, '$1 ***')
    .replace(/([?&](?:access_token|token|key|code)=)[^&\s"]+/gi, '$1***')
    .replace(/(\/u\/)[\w-]{16,}/g, '$1***')
    .replace(EMAIL, '$1***@$2');
}

export function maskValue(value, depth = 0) {
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Error) return maskText(`${value.name}: ${value.message}`);
  if (typeof value !== 'object') return maskText(value);
  if (depth > 4) return '…';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => maskValue(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_FIELD.test(k) ? '***' : maskValue(v, depth + 1)]));
}

/** Writes one JSON object per line and keeps one older file. */
export function createLog({ file, clock, maxBytes = 5 * 1024 * 1024, echo = false }) {
  if (file) fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = file && fs.existsSync(file) ? fs.statSync(file).size : 0;

  function write(level, message, fields = {}) {
    const line = `${JSON.stringify({ at: iso(clock.now()), level, message: maskText(message), ...maskValue(fields) })}\n`;
    if (echo) process.stdout.write(line);
    if (!file) return;
    try {
      if (size + line.length > maxBytes) {
        fs.renameSync(file, `${file}.1`);
        size = 0;
      }
      fs.appendFileSync(file, line);
      size += Buffer.byteLength(line);
    } catch {
      // A full disk must not stop the program because of the log.
    }
  }
  return {
    info: (message, fields) => write('info', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    error: (message, fields) => write('error', message, fields?.error?.stack ? { ...fields, stack: fields.error.stack } : fields),
  };
}
