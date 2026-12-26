// Sets a new password for a user when nobody can sign in any more.
// Use: stop the program, then run  node src/reset-password.js name@example.com
import { loadConfig } from './config.js';
import { systemClock } from './core/clock.js';
import { randomToken } from './core/text.js';
import { AlreadyRunning, lockInstance, openDatabase } from './db/database.js';
import { hashPassword } from './modules/auth.js';
import { createAudit } from './modules/audit.js';

const address = String(process.argv[2] ?? '').trim().toLowerCase();
const { dataDir } = loadConfig();
try {
  if (!address) throw new Error('Please add the e-mail address of the user.');
  const release = lockInstance(dataDir);
  const db = openDatabase(dataDir);
  const user = db.get('SELECT id FROM users WHERE email = ?', address);
  if (!user) throw new Error('There is no user with this e-mail address.');
  const password = randomToken(12);
  const stored = await hashPassword(password);
  db.tx(() => {
    db.run('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?', stored, user.id);
    db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
    createAudit({ db, clock: systemClock }).record(null, 'password reset at the PC', { type: 'user', id: user.id });
  });
  db.close();
  release();
  process.stdout.write(`New password: ${password}\nPlease sign in and change it.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof AlreadyRunning ? 'Please end Clientloom with stop.cmd first.' : error.message}\n`);
  process.exit(1);
}
