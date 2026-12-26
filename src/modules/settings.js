import { nowIso } from '../core/clock.js';
import { invalid, notFound } from '../core/errors.js';
import { systemZone } from '../core/timezone.js';
import { bool, check, date, email, int, list, oneOf, str, url, zone } from '../core/validate.js';
import { SECRET_NAMES } from '../core/secrets.js';

const words = (max) => list(str(80), max);
const country = (value) => {
  const code = str(2)(value).toUpperCase();
  return /^([A-Z]{2})?$/.test(code) ? code : oneOf('a country code with two letters, such as DE')(code);
};
const host = (value) => {
  const text = str(253)(value).toLowerCase();
  return /^([a-z0-9]([a-z0-9.-]*[a-z0-9])?|\[?[0-9a-f:]+\]?)?$/.test(text) ? text : oneOf('a server name such as smtp.example.com')(text);
};
const LOOPBACK = /^(localhost|127(\.\d+){3}|\[?::1\]?)$/;

/** All settings by area: default values, rules, belonging secrets, joint checks. */
export const AREAS = {
  profile: {
    defaults: { company_name: '', offer: '', value_proposition: '', website: '', postal_address: '', sender_name: '', sender_email: null, reply_to: null },
    rules: {
      company_name: str(150), offer: str(300), value_proposition: str(1000, { lines: true }), website: url(), postal_address: str(300, { lines: true }),
      sender_name: str(100), sender_email: email(), reply_to: email(),
    },
  },
  ideal: {
    defaults: { industries: [], places: [], keywords: [], signals: [] },
    rules: { industries: words(30), places: words(50), keywords: words(50), signals: words(30) },
  },
  general: {
    defaults: { time_zone: systemZone(), currency: 'EUR', tax_bp: 0, proposal_days: 30, consent_countries: ['DE'] },
    rules: { time_zone: zone(), currency: (v) => (/^[A-Z]{3}$/.test(v) ? v : oneOf('a currency code such as EUR')(v)), tax_bp: int(0, 10000), proposal_days: int(1, 365), consent_countries: list(country, 60) },
  },
  research: {
    defaults: { delay_seconds: 3, max_pages: 8, again_days: 0, contact: '' },
    rules: { delay_seconds: int(1, 60), max_pages: int(1, 8), again_days: int(0, 365), contact: str(200) },
  },
  mail: {
    defaults: { host: '', port: 587, security: 'starttls', username: '', per_hour: 10, per_day: 30, gap_min: 2, gap_max: 6, public_url: '', footer_language: 'en' },
    rules: { host, port: int(1, 65535), security: oneOf('starttls', 'tls', 'none'), username: str(254), per_hour: int(1, 500), per_day: int(1, 5000), gap_min: int(0, 240), gap_max: int(0, 240), public_url: url({ httpsOnly: true }), footer_language: oneOf('en', 'de') },
    secrets: ['smtp_password'],
    serverSecret: 'smtp_password',
    joint(value) {
      if (value.gap_max < value.gap_min) throw invalid('The longest pause must not be shorter than the shortest one.', { gap_max: 'is shorter than the shortest pause' });
      if (value.public_url && (new URL(value.public_url).search || new URL(value.public_url).hash)) throw invalid('The public address must not contain ? or #.', { public_url: 'must not contain ? or #' });
    },
  },
  mailbox: {
    defaults: { enabled: false, host: '', port: 993, security: 'tls', username: '', folder: 'INBOX' },
    rules: { enabled: bool(), host, port: int(1, 65535), security: oneOf('tls', 'starttls', 'none'), username: str(254), folder: str(200, { required: true }) },
    secrets: ['imap_password'],
    serverSecret: 'imap_password',
    joint(value) {
      if (value.enabled && (!value.host || !value.username)) throw invalid('Server and user name are needed to read the mailbox.', { host: 'is required' });
    },
  },
  networks: {
    defaults: { linkedin_author: '', linkedin_version: '202611', linkedin_expires_on: null, instagram_user_id: '', instagram_version: 'v26.0', instagram_expires_on: null },
    rules: {
      linkedin_author: (v) => (/^(urn:li:(organization|person):[\w-]+)?$/.test(str(100)(v)) ? str(100)(v) : oneOf('an address such as urn:li:organization:12345')(v)),
      linkedin_version: (v) => (/^20\d{4}$/.test(v) ? v : oneOf('a version such as 202611')(v)),
      linkedin_expires_on: date(),
      instagram_user_id: (v) => (/^\d{0,40}$/.test(str(40)(v)) ? str(40)(v) : oneOf('a number')(v)),
      instagram_version: (v) => (/^v\d{1,3}\.\d$/.test(v) ? v : oneOf('a version such as v26.0')(v)),
      instagram_expires_on: date(),
    },
    secrets: ['linkedin_token', 'instagram_token'],
  },
  services: {
    defaults: { search_country: '', ai_enabled: true, ai_daily_limit: 50 },
    rules: { search_country: country, ai_enabled: bool(), ai_daily_limit: int(1, 1000) },
    secrets: ['brave_key', 'anthropic_key'],
  },
};

export function createSettings({ db, secrets, clock, audit }) {
  const listeners = [];
  const area = (name) => {
    if (!Object.hasOwn(AREAS, name)) throw notFound('This area of the settings');
    return AREAS[name];
  };
  function get(name) {
    const { defaults } = area(name);
    const row = db.get('SELECT value FROM settings WHERE area = ?', name);
    return { ...structuredClone(defaults), ...(row ? JSON.parse(row.value) : {}) };
  }

  return {
    get,
    /** Called with the area after each change. */
    onChange(listener) { listeners.push(listener); },
    secretState: () => Object.fromEntries(SECRET_NAMES.map((name) => [name, secrets.has(name)])),
    all() {
      return { areas: Object.fromEntries(Object.keys(AREAS).map((name) => [name, get(name)])), secrets: this.secretState(), protection: secrets.protection, secretsWereReset: secrets.wasReset };
    },
    update(user, name, input) {
      const definition = area(name);
      const { secrets: newSecrets = {}, ...fields } = input;
      const allowed = Object.fromEntries((definition.secrets ?? []).map((s) => [s, (v) => (v === null ? null : str(4000, { required: true })(v))]));
      const secretValues = check(allowed, newSecrets, { partial: true });
      const old = get(name);
      const next = { ...old, ...check(definition.rules, fields, { partial: true }) };
      if (next.security === 'none' && next.host && !LOOPBACK.test(next.host)) throw invalid('Without encryption only a server on this PC can be used. Choose STARTTLS or TLS.', { security: 'must be STARTTLS or TLS' });
      definition.joint?.(next);
      const secret = definition.serverSecret;
      if (secret && old.host && old.host !== next.host && secrets.has(secret) && secretValues[secret] === undefined) {
        throw invalid('The server has changed. Enter the password again, so that the old one is not sent to another server.', { [secret]: 'must be entered again' });
      }
      db.tx(() => {
        db.run('INSERT INTO settings (area, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (area) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', name, JSON.stringify(next), nowIso(clock));
        for (const [key, value] of Object.entries(secretValues)) {
          if (value === null) secrets.remove(key);
          else secrets.set(key, value);
        }
        audit.record(user, 'settings changed', { type: 'settings', detail: { area: name, fields: Object.keys(fields).filter((f) => JSON.stringify(old[f]) !== JSON.stringify(next[f])), secrets: Object.keys(secretValues) } });
        for (const listener of listeners) listener(name, next, old);
      });
      return { value: next, secrets: this.secretState() };
    },
  };
}
