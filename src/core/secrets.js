import crypto from 'node:crypto';
import { nowIso } from './clock.js';
import { KeyUnreadable } from './keystore.js';

export const SECRET_NAMES = ['smtp_password', 'imap_password', 'linkedin_token', 'instagram_token', 'brave_key', 'anthropic_key'];

/** Stores passwords and keys encrypted with AES-256-GCM. The name is part of the check. */
export function createSecrets({ db, keyStore, clock, log }) {
  let key;
  let reset = false;
  try {
    key = keyStore.load();
  } catch (error) {
    if (!(error instanceof KeyUnreadable)) throw error;
    // After moving the data to another PC everything else remains usable.
    log.warn('The stored passwords and keys cannot be read on this PC and were removed. Enter them again in the settings.');
    keyStore.reset();
    key = keyStore.load();
    db.run('DELETE FROM secrets');
    reset = true;
  }

  const known = (name) => {
    if (!SECRET_NAMES.includes(name)) throw new Error(`Unknown secret ${name}`);
    return name;
  };

  return {
    protection: keyStore.kind,
    wasReset: reset,
    set(name, value) {
      known(name);
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(name));
      const data = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
      const packed = ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
      db.run('INSERT INTO secrets (name, ciphertext, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at', known(name), packed, nowIso(clock));
    },
    get(name) {
      const row = db.get('SELECT ciphertext FROM secrets WHERE name = ?', known(name));
      if (!row) return null;
      const [version, iv, tag, data] = row.ciphertext.split('.');
      if (version !== 'v1') throw new Error('Unknown format of a stored secret');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(name));
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
    },
    has: (name) => Boolean(db.get('SELECT 1 AS found FROM secrets WHERE name = ?', known(name))),
    remove: (name) => db.run('DELETE FROM secrets WHERE name = ?', known(name)),
  };
}
