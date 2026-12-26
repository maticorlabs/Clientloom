import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const PROGRAM_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = '1.0.0';

function port(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 65535) {
    throw new Error(`${name} must be a whole number between 0 and 65535, but is "${value}".`);
  }
  return number;
}

/** Reads the start configuration. Everything else is a setting inside the program. */
export function loadConfig(env = process.env) {
  const appPort = port(env.PORT, 4180, 'PORT');
  return {
    host: '127.0.0.1',
    port: appPort,
    publicPort: port(env.CLIENTLOOM_PUBLIC_PORT, appPort === 0 ? 0 : Math.min(appPort + 1, 65535), 'CLIENTLOOM_PUBLIC_PORT'),
    dataDir: path.resolve(env.CLIENTLOOM_DATA || path.join(PROGRAM_ROOT, 'data')),
    extraHosts: (env.CLIENTLOOM_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
    scheduler: env.CLIENTLOOM_NO_SCHEDULER !== '1',
  };
}
