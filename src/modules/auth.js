import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { DAY, HOUR, iso, MINUTE, nowIso } from '../core/clock.js';
import { conflict, forbidden, invalid, notFound, tooMany, unauthenticated } from '../core/errors.js';
import { randomToken, safeEqual, sha256 } from '../core/text.js';
import { bool, check, email, oneOf, str } from '../core/validate.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'clientloom';
const IDLE = 12 * HOUR;
const LONGEST = 30 * DAY;
const FREE_ATTEMPTS = 5;

export async function hashPassword(password, cost = 2 ** 15) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, 32, { N: cost, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  return `scrypt$${cost}$8$1$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [, cost, r, p, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: +cost, r: +r, p: +p, maxmem: 256 * 1024 * 1024 });
  return crypto.timingSafeEqual(actual, expected);
}

const publicUser = ({ id, email: address, name, role, active, last_login_at }) => ({ id, email: address, name, role, active: Boolean(active), last_login_at });

function checkPassword(value) {
  if (typeof value !== 'string' || value.length < 10) throw invalid('The password needs at least 10 characters.', { password: 'needs at least 10 characters' });
  if (value.length > 200) throw invalid('The password must not be longer than 200 characters.', { password: 'is too long' });
  if (new Set(value).size < 4) throw invalid('The password consists of too few different characters.', { password: 'is too simple' });
  return value;
}

export function createAuth({ db, clock, audit, passwordCost }) {
  const failures = new Map();
  let dummy;
  const hash = (password) => hashPassword(password, passwordCost);
  const userById = (id) => db.get('SELECT * FROM users WHERE id = ?', id);
  const otherAdmins = (id) => db.get("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?", id).n;

  function openSession(user) {
    const token = randomToken();
    const now = clock.now();
    db.run('DELETE FROM sessions WHERE expires_at < ?', iso(now));
    db.run('INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', sha256(token), user.id, randomToken(), iso(now), iso(now), iso(now + IDLE));
    return token;
  }

  /** Password checks run one after the other, so each one sees the failures before it. */
  let last = Promise.resolve();
  let waiting = 0;
  function inTurn(work) {
    if (waiting >= 50) throw tooMany('Too many people are signing in at the moment. Please try again.');
    waiting += 1;
    const result = last.then(work).finally(() => { waiting -= 1; });
    last = result.catch(() => {});
    return result;
  }
  function waitingTime(address) {
    const entry = failures.get(address);
    return entry ? entry.until - clock.now() : 0;
  }
  function countFailure(address) {
    if (failures.size > 10_000) failures.clear();
    const count = (failures.get(address)?.count ?? 0) + 1;
    const pause = count < FREE_ATTEMPTS ? 0 : Math.min(15 * MINUTE, MINUTE * 2 ** (count - FREE_ATTEMPTS));
    failures.set(address, { count, until: clock.now() + pause });
  }

  return {
    setupRequired: () => db.get('SELECT count(*) AS n FROM users').n === 0,

    async setup(input) {
      if (!this.setupRequired()) throw conflict('The administrator already exists. Please sign in.');
      const { password, ...rest } = input;
      const data = check({ name: str(100, { required: true }), email: email({ required: true }) }, rest);
      const stored = await hash(checkPassword(password));
      return db.tx(() => {
        // Asked again, because another request may have finished while the password was calculated.
        if (!this.setupRequired()) throw conflict('The administrator already exists. Please sign in.');
        const { id } = db.run("INSERT INTO users (email, name, role, password_hash, created_at, last_login_at) VALUES (?, ?, 'admin', ?, ?, ?)", data.email, data.name, stored, nowIso(clock), nowIso(clock));
        const user = userById(id);
        audit.record(user, 'administrator created', { type: 'user', id });
        return { user: publicUser(user), token: openSession(user) };
      });
    },

    login: (input) => inTurn(async () => {
      const address = String(input.email ?? '').trim().toLowerCase().slice(0, 254);
      const password = typeof input.password === 'string' ? input.password.slice(0, 200) : '';
      const wait = waitingTime(address);
      if (wait > 0) throw tooMany(`Too many wrong attempts. Please wait ${Math.ceil(wait / MINUTE)} minute${wait > MINUTE ? 's' : ''}.`);
      const user = db.get('SELECT * FROM users WHERE email = ?', address);
      // The same work for unknown addresses, so the time does not reveal which exist.
      dummy ??= await hash('no such user');
      const right = await verifyPassword(password, user?.password_hash ?? dummy);
      if (!user || !right || !user.active) {
        countFailure(address);
        throw unauthenticated('The e-mail address or the password is not right.');
      }
      failures.delete(address);
      db.run('UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(clock), user.id);
      return { user: publicUser(user), token: openSession(user) };
    }),

    logout: (session) => db.run('DELETE FROM sessions WHERE token_hash = ?', session.token_hash),

    /** Finds the user of a request through the cookie. */
    identify(req) {
      const token = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{20,100})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
      if (!token) return null;
      const session = db.get('SELECT * FROM sessions WHERE token_hash = ?', sha256(token));
      const now = clock.now();
      if (!session || session.expires_at < iso(now) || Date.parse(session.created_at) + LONGEST < now) return null;
      const user = userById(session.user_id);
      if (!user?.active) return null;
      // Questions that an open page asks by itself do not keep somebody signed in.
      if (!req.headers['x-background'] && now - Date.parse(session.last_seen_at) > MINUTE) db.run('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?', iso(now), iso(now + IDLE), session.token_hash);
      return { user: publicUser(user), session };
    },

    /** Checks sign-in, request token and role for a route. */
    guard(req, route) {
      const found = this.identify(req);
      if (route.role === 'open') return found ?? { user: null, session: null };
      if (!found) throw unauthenticated();
      if (!['GET', 'HEAD'].includes(req.method) && !safeEqual(req.headers['x-csrf-token'] ?? '', found.session.csrf_token)) throw forbidden('The page is out of date. Please load it again.');
      if (route.role === 'admin' && found.user.role !== 'admin') throw forbidden('Only an administrator can do this.');
      return found;
    },

    cookie: (token, secure) => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? LONGEST / 1000 : 0}${secure ? '; Secure' : ''}`,

    async changePassword(user, session, { old_password, password }) {
      await inTurn(async () => {
        if (waitingTime(user.email) > 0) throw tooMany('Too many wrong attempts. Please wait some minutes.');
        if (await verifyPassword(String(old_password ?? '').slice(0, 200), userById(user.id).password_hash)) return;
        countFailure(user.email);
        throw invalid('The current password is not right.', { old_password: 'is not right' });
      });
      const stored = await hash(checkPassword(password));
      db.tx(() => {
        db.run('UPDATE users SET password_hash = ? WHERE id = ?', stored, user.id);
        db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', user.id, session.token_hash);
        audit.record(user, 'own password changed', { type: 'user', id: user.id });
      });
    },

    listUsers: () => db.all('SELECT * FROM users ORDER BY name COLLATE NOCASE').map(publicUser),

    async createUser(actor, input) {
      const { password, ...rest } = input;
      const data = check({ name: str(100, { required: true }), email: email({ required: true }), role: oneOf('admin', 'sales') }, rest);
      const stored = await hash(checkPassword(password));
      return db.tx(() => {
        if (db.get('SELECT 1 AS x FROM users WHERE email = ?', data.email)) throw conflict('A user with this e-mail address already exists.');
        const { id } = db.run('INSERT INTO users (email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?)', data.email, data.name, data.role, stored, nowIso(clock));
        audit.record(actor, 'user created', { type: 'user', id, detail: { role: data.role } });
        return publicUser(userById(id));
      });
    },

    async updateUser(actor, id, input) {
      const { password, ...rest } = input;
      const data = check({ name: str(100, { required: true }), role: oneOf('admin', 'sales'), active: bool() }, rest, { partial: true });
      const stored = password === undefined ? null : await hash(checkPassword(password));
      return db.tx(() => {
        const user = userById(id);
        if (!user) throw notFound('This user');
        const next = { name: data.name ?? user.name, role: data.role ?? user.role, active: data.active === undefined ? user.active : Number(data.active) };
        if (user.role === 'admin' && user.active && (next.role !== 'admin' || !next.active) && otherAdmins(id) === 0) throw conflict('This is the last active administrator. Make somebody else an administrator first.');
        db.run('UPDATE users SET name = ?, role = ?, active = ?, password_hash = ? WHERE id = ?', next.name, next.role, next.active, stored ?? user.password_hash, id);
        if (!next.active || stored || next.role !== user.role) db.run('DELETE FROM sessions WHERE user_id = ?', id);
        audit.record(actor, 'user changed', { type: 'user', id, detail: { role: next.role, active: Boolean(next.active), password: Boolean(stored) } });
        return publicUser(userById(id));
      });
    },
  };
}
