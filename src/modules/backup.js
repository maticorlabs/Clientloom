import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DAY, iso } from '../core/clock.js';
import { AppError, notFound } from '../core/errors.js';

const KEEP = 10;
const NAME = /^clientloom-\d{8}-\d{6}\.sqlite$/;

/** Complete copies of the database in the folder "backups" of the data folder. */
export function createBackup({ config, db, clock, audit, log }) {
  const folder = path.join(config.dataDir, 'backups');
  const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => NAME.test(f)).sort().reverse() : []);
  const timeOf = (name) => name.replace(/^clientloom-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.sqlite$/, '$1-$2-$3T$4:$5:$6.000Z');

  function create() {
    fs.mkdirSync(folder, { recursive: true });
    const name = `clientloom-${iso(clock.now()).slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.sqlite`;
    const target = path.join(folder, name);
    if (fs.existsSync(target)) return name;
    // Only a complete and checked copy gets its final name.
    const draft = `${target}.part`;
    fs.rmSync(draft, { force: true });
    try {
      db.raw.prepare('VACUUM INTO ?').run(draft);
      const copy = new DatabaseSync(draft, { readOnly: true });
      const result = copy.prepare('PRAGMA quick_check').get();
      copy.close();
      if (Object.values(result)[0] !== 'ok') throw new Error('The copy is damaged.');
      fs.renameSync(draft, target);
    } catch (error) {
      fs.rmSync(draft, { force: true });
      log.error('The backup failed', { error });
      throw new AppError(500, 'backup', 'The backup could not be created. Is there enough free space on the disk?');
    }
    for (const old of files().slice(KEEP)) fs.rmSync(path.join(folder, old), { force: true });
    return name;
  }
  const api = {
    list: () => ({ folder, keep: KEEP, items: files().map((name) => ({ name, created_at: timeOf(name), size: fs.statSync(path.join(folder, name)).size })) }),
    create(user) {
      const name = create();
      audit.record(user, 'backup created', { type: 'backup' });
      return { name, ...api.list() };
    },
    /** After a deletion of personal data: the older copies still contain them. */
    renew(user) {
      const old = files();
      const name = create();
      for (const file of old) if (file !== name) fs.rmSync(path.join(folder, file), { force: true });
      audit.record(user, 'older backups deleted', { type: 'backup', detail: { deleted: old.filter((f) => f !== name).length } });
      return { name, ...api.list() };
    },
    read(user, name) {
      if (!files().includes(name)) throw notFound('This backup');
      audit.record(user, 'backup downloaded', { type: 'backup' });
      return fs.readFileSync(path.join(folder, name));
    },
    /** Used by the daily job. */
    daily() {
      const [latest] = files();
      if (latest && clock.now() - Date.parse(timeOf(latest)) < 0.8 * DAY) return false;
      create();
      return true;
    },
  };
  return api;
}
