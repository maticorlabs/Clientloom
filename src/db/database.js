import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { countryName } from '../core/countries.js';
import { fold } from '../core/text.js';
import { migrations as allMigrations } from './migrations.js';

export class AlreadyRunning extends Error {
  constructor(dataDir) {
    super(`Clientloom is already running with the data folder ${dataDir}.`);
    this.name = 'AlreadyRunning';
  }
}

/** Holds an exclusive transaction on a small file. The operating system ends it with the process. */
export function lockInstance(dataDir) {
  const lock = new DatabaseSync(path.join(dataDir, 'instance.lock.db'), { timeout: 200 });
  try {
    lock.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    if (/locked|busy/i.test(error.message)) throw new AlreadyRunning(dataDir);
    throw error;
  }
  return () => lock.close();
}

/** Thin layer over node:sqlite: cached statements, spread parameters, nested transactions. */
export function wrap(raw) {
  const cache = new Map();
  const prepare = (sql) => {
    let statement = cache.get(sql);
    if (!statement) {
      statement = raw.prepare(sql);
      if (cache.size > 500) cache.clear();
      cache.set(sql, statement);
    }
    return statement;
  };
  let depth = 0;
  return {
    raw,
    get: (sql, ...params) => prepare(sql).get(...params),
    all: (sql, ...params) => prepare(sql).all(...params),
    run(sql, ...params) {
      const { changes, lastInsertRowid } = prepare(sql).run(...params);
      return { changes: Number(changes), id: Number(lastInsertRowid) };
    },
    exec: (sql) => raw.exec(sql),
    /** Runs a synchronous function in a transaction; inner calls become savepoints. */
    tx(work) {
      const name = `sp${depth}`;
      raw.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`);
      depth += 1;
      try {
        const result = work();
        if (result instanceof Promise) throw new Error('A transaction must not wait for anything outside the database.');
        depth -= 1;
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`);
        return result;
      } catch (error) {
        if (depth > 0) depth -= 1;
        try {
          raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`);
        } catch {
          // SQLite has already ended the transaction.
        }
        throw error;
      }
    },
    close: () => raw.close(),
  };
}

export const schemaVersion = (db) => db.get('PRAGMA user_version').user_version;

export function migrate(db, { migrations = allMigrations, beforeChange } = {}) {
  const current = schemaVersion(db);
  if (current > migrations.length) {
    throw new Error(`The data was written by a newer version of Clientloom (${current}); this program knows version ${migrations.length}. Please start the newer program.`);
  }
  if (current === migrations.length) return 0;
  if (current > 0) beforeChange?.(current);
  for (let i = current; i < migrations.length; i += 1) {
    db.tx(() => {
      db.exec(migrations[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
  return migrations.length - current;
}

export function openDatabase(dataDir, options = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const raw = new DatabaseSync(path.join(dataDir, 'clientloom.db'), { timeout: 5000 });
  // LIKE of SQLite knows only the letters of English.
  raw.function('fold', { deterministic: true }, fold);
  raw.function('country_name', { deterministic: true }, (code) => countryName(code ?? ''));
  const db = wrap(raw);
  try {
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = ${options.fastWrites ? 'OFF' : 'FULL'}; PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF; PRAGMA secure_delete = ON;`);
    migrate(db, {
      ...options,
      beforeChange(version) {
        const folder = path.join(dataDir, 'backups');
        fs.mkdirSync(folder, { recursive: true });
        const target = path.join(folder, `before-version-${version + 1}-${Date.now()}.db`);
        raw.prepare('VACUUM INTO ?').run(target);
      },
    });
  } catch (error) {
    raw.close();
    throw error;
  }
  return db;
}
