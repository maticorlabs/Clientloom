import crypto from 'node:crypto';
import { nameKey, normaliseEmail, randomToken } from '../core/text.js';

/**
 * Turns addresses into values that cannot be read but can be compared. The random part
 * lies in the database, so that a backup on another PC still knows suppressed addresses.
 */
export function createIdentity({ db }) {
  db.run("INSERT INTO internal (name, value) VALUES ('address_key', ?) ON CONFLICT (name) DO NOTHING", randomToken());
  const key = db.get("SELECT value FROM internal WHERE name = 'address_key'").value;
  const hash = (text) => crypto.createHmac('sha256', key).update(text).digest('hex');
  return {
    hashEmail: (address) => hash(normaliseEmail(address) ?? String(address).normalize('NFC').trim().toLowerCase()),
    /** For people without an address who asked for deletion: name and website together. */
    hashPerson: (name, domain) => hash(`person:${nameKey(name)}|${domain ?? ''}`),
  };
}
