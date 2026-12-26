import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';

const file = path.join(loadConfig().dataDir, 'run.json');
if (!fs.existsSync(file)) {
  process.stdout.write('Clientloom is not running.\n');
  process.exit(0);
}
const { url, stopToken } = JSON.parse(fs.readFileSync(file, 'utf8'));
try {
  const answer = await fetch(`${url}/api/stop`, { method: 'POST', headers: { 'X-Stop-Token': stopToken }, signal: AbortSignal.timeout(5000) });
  if (!answer.ok) throw new Error(`The program answered ${answer.status}.`);
  for (let i = 0; i < 100 && fs.existsSync(file); i += 1) await new Promise((r) => setTimeout(r, 200));
  process.stdout.write(fs.existsSync(file) ? 'Clientloom is finishing its current work and will end by itself.\n' : 'Clientloom has ended.\n');
} catch (error) {
  if (error.cause?.code === 'ECONNREFUSED') {
    fs.rmSync(file, { force: true });
    process.stdout.write('Clientloom was not running any more.\n');
  } else {
    process.stderr.write(`Clientloom could not be stopped: ${error.message}\n`);
    process.exit(1);
  }
}
