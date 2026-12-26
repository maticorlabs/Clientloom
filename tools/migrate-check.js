// Creates a new database, applies all migrations, opens it again and checks it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrations } from '../src/db/migrations.js';
import { openDatabase, schemaVersion } from '../src/db/database.js';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'clientloom-migrate-'));
try {
  openDatabase(folder).close();
  const db = openDatabase(folder);
  const version = schemaVersion(db);
  const check = db.get('PRAGMA integrity_check').integrity_check;
  const broken = db.all('PRAGMA foreign_key_check').length;
  const tables = db.get("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").n;
  db.close();
  if (version !== migrations.length || check !== 'ok' || broken) throw new Error(`Version ${version}, check ${check}, ${broken} broken references`);
  process.stdout.write(`Migrations applied: ${version}. Tables: ${tables}. Integrity: ${check}.\n`);
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
