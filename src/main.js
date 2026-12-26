import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { AlreadyRunning } from './db/database.js';

const fail = (message, code = 1) => {
  process.stderr.write(`${message}\n`);
  process.exit(code);
};

let app;
try {
  app = createApp(loadConfig());
  await app.start();
} catch (error) {
  if (error instanceof AlreadyRunning) fail(error.message, 3);
  if (error.code === 'EADDRINUSE') fail(`The port ${error.port} is used by another program. Set the variable PORT to another number.`, 4);
  fail(error.message);
}
process.stdout.write(`Clientloom is running: ${app.url}\n`);

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 30_000).unref();
  await app.stop();
  process.exit(0);
}
app.onStopRequest(stop);
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('SIGBREAK', stop);
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (error) => {
    app.log.error('The program ends because of an unexpected error', { error });
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exit(1);
  });
}
