// Used by start.cmd: prepares the first start, runs the program in the background, opens the browser.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, PROGRAM_ROOT } from './config.js';

const say = (text) => process.stdout.write(`${text}\n`);
const major = Number(process.versions.node.split('.')[0]);
if (major < 24) {
  say(`Clientloom needs Node.js 24 or newer. Installed is ${process.versions.node}. You find it at https://nodejs.org/`);
  process.exit(1);
}

const lockFile = path.join(PROGRAM_ROOT, 'package-lock.json');
const installed = path.join(PROGRAM_ROOT, 'node_modules', '.package-lock.json');
if (!fs.existsSync(installed) || fs.statSync(installed).mtimeMs < fs.statSync(lockFile).mtimeMs - 1000) {
  say('The first start loads some packages. This takes a few minutes and needs the internet.');
  const result = spawnSync('npm', ['ci', '--omit=dev', '--no-fund', '--no-audit'], { cwd: PROGRAM_ROOT, stdio: 'inherit', shell: true });
  if (result.status !== 0) {
    say('The packages could not be loaded. Check the internet connection and start again.');
    process.exit(1);
  }
  fs.utimesSync(installed, new Date(), new Date());
}

const config = loadConfig();
const runFile = path.join(config.dataDir, 'run.json');

async function runningUrl() {
  try {
    const { url } = JSON.parse(fs.readFileSync(runFile, 'utf8'));
    const answer = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2000) });
    return (await answer.json()).status === 'ok' ? url : null;
  } catch {
    return null;
  }
}

let url = await runningUrl();
if (!url) {
  fs.mkdirSync(path.join(config.dataDir, 'logs'), { recursive: true });
  const outputFile = path.join(config.dataDir, 'logs', 'start.log');
  const output = fs.openSync(outputFile, 'w');
  const child = spawn(process.execPath, [path.join(PROGRAM_ROOT, 'src', 'main.js')], { cwd: PROGRAM_ROOT, detached: true, windowsHide: true, stdio: ['ignore', output, output] });
  let ended = false;
  child.on('exit', () => { ended = true; });
  child.unref();
  say('Clientloom is starting …');
  for (let i = 0; i < 240 && !url && !ended; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    url = await runningUrl();
  }
  if (!url) {
    say(`Clientloom could not start:\n${fs.readFileSync(outputFile, 'utf8')}`);
    process.exit(1);
  }
}
say(`Clientloom is running: ${url}`);
if (process.env.CLIENTLOOM_NO_BROWSER !== '1') {
  if (process.platform === 'win32') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
  else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}
process.exit(0);
