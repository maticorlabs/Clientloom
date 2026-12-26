import fs from 'node:fs';
import path from 'node:path';
import { PROGRAM_ROOT, VERSION } from './config.js';
import { systemClock } from './core/clock.js';
import { forbidden } from './core/errors.js';
import { defaultKeyStore } from './core/keystore.js';
import { createLog } from './core/log.js';
import { createSecrets } from './core/secrets.js';
import { randomToken, safeEqual } from './core/text.js';
import { lockInstance, openDatabase } from './db/database.js';
import { closeServer, createRouter, createWebServer, listen } from './web/server.js';
import { createPublicServer } from './web/public.js';
import { createStatic } from './web/static.js';
import { createAudit } from './modules/audit.js';
import { createAuth } from './modules/auth.js';
import { createSettings } from './modules/settings.js';
import { createIdentity } from './modules/identity.js';
import { createScoring } from './modules/scoring.js';
import { createCompanies } from './modules/companies.js';
import { createContacts } from './modules/contacts.js';
import { createDuplicates } from './modules/duplicates.js';
import { createTasks } from './modules/tasks.js';
import { createTransfer } from './modules/transfer.js';
import { createDeals } from './modules/deals.js';
import { createProposals } from './modules/proposals.js';
import { createFetcher } from './modules/research/fetch.js';
import { createResearch } from './modules/research/agent.js';
import { createSearch } from './modules/research/brave.js';
import { createInbox } from './modules/mail/inbox.js';
import { createReplies } from './modules/mail/replies.js';
import { createAi } from './modules/ai.js';
import { createNetworks } from './modules/content/networks.js';
import { createPosts } from './modules/content/posts.js';
import { createReminders } from './modules/reminders.js';
import { createBackup } from './modules/backup.js';
import { createDashboard } from './modules/dashboard.js';
import { createSample } from './modules/sample.js';
import { createPrivacy } from './modules/privacy.js';
import { createMaintenance } from './modules/maintenance.js';
import { createScheduler } from './modules/scheduler.js';
import { createSchedule } from './modules/schedule.js';
import { createSuppression } from './modules/suppression.js';
import { createSmtp } from './modules/mail/smtp.js';
import { createCampaigns } from './modules/campaigns.js';
import { createSender } from './modules/mail/sender.js';
import { register as registerAccount } from './web/api/account.js';
import { register as registerCustomers } from './web/api/customers.js';
import { register as registerOverview } from './web/api/overview.js';
import { register as registerPipeline } from './web/api/pipeline.js';
import { register as registerCampaigns } from './web/api/campaigns.js';
import { register as registerContent } from './web/api/content.js';
import { register as registerSchedule } from './web/api/schedule.js';
import { register as registerResearch } from './web/api/research.js';

const ENDPOINTS = { brave: 'https://api.search.brave.com', linkedin: 'https://api.linkedin.com', instagram: 'https://graph.instagram.com', anthropic: 'https://api.anthropic.com' };
const wait = (ms, signal) => new Promise((resolve) => {
  const end = () => { clearTimeout(timer); signal?.removeEventListener('abort', end); resolve(); };
  const timer = setTimeout(end, ms);
  signal?.addEventListener('abort', end);
  if (signal?.aborted) end();
});

/**
 * Puts all parts together. `options` is used by tests only: clock, keyStore, fastWrites, passwordCost, sleep, random, testHosts
 * (names that lead to stand-ins on 127.0.0.1), endpoints (addresses of stand-ins) and
 * allowReservedAddresses (recipients under .example).
 * Nothing in the settings, the environment or a request can set them.
 */
export function createApp(config, options = {}) {
  const clock = options.clock ?? systemClock;
  fs.mkdirSync(config.dataDir, { recursive: true });
  const releaseLock = lockInstance(config.dataDir);
  const log = createLog({ file: path.join(config.dataDir, 'logs', 'clientloom.log'), clock });
  let db;
  let secrets;
  try {
    db = openDatabase(config.dataDir, { fastWrites: options.fastWrites });
    secrets = createSecrets({ db, keyStore: options.keyStore ?? defaultKeyStore(config.dataDir), clock, log });
  } catch (error) {
    db?.close();
    releaseLock();
    throw error;
  }

  const audit = createAudit({ db, clock });
  const settings = createSettings({ db, secrets, clock, audit });
  const auth = createAuth({ db, clock, audit, passwordCost: options.passwordCost });
  const services = { config, version: VERSION, clock, db, log, secrets, audit, settings, auth };
  // Each part receives all parts created before it.
  const add = (name, create) => { services[name] = create(services); };
  services.endpoints = { ...ENDPOINTS, ...options.endpoints };
  services.sleep = options.sleep ?? wait;
  services.fetchOnce = options.fetchOnce ?? createFetcher({ testHosts: options.testHosts ?? null });
  services.random = options.random;
  services.allowReservedAddresses = options.allowReservedAddresses === true;
  services.publicPage = { port: null, error: null };
  add('identity', createIdentity);
  add('scoring', createScoring);
  add('companies', createCompanies);
  add('contacts', createContacts);
  add('duplicates', createDuplicates);
  add('tasks', createTasks);
  add('transfer', createTransfer);
  add('research', createResearch);
  add('search', createSearch);
  add('deals', createDeals);
  add('proposals', createProposals);
  add('schedule', createSchedule);
  add('suppression', createSuppression);
  add('smtp', createSmtp);
  add('campaigns', createCampaigns);
  add('sender', createSender);
  add('replies', createReplies);
  add('inbox', createInbox);
  add('networks', createNetworks);
  add('posts', createPosts);
  add('ai', createAi);
  add('reminders', createReminders);
  add('backup', createBackup);
  add('privacy', createPrivacy);
  add('maintenance', createMaintenance);
  add('scheduler', createScheduler);
  add('dashboard', createDashboard);
  add('sample', createSample);

  const stopToken = randomToken();
  let requestStop = () => {};
  const router = createRouter();
  router.add('GET', '/api/health', 'open', () => ({ status: 'ok', version: VERSION }));
  router.add('POST', '/api/stop', 'open', ({ req }) => {
    if (!safeEqual(req.headers['x-stop-token'] ?? '', stopToken)) throw forbidden('Only stop.cmd on this PC can do this.');
    setImmediate(() => requestStop());
    return { ok: true };
  });

  registerAccount(router, services);
  registerCustomers(router, services);
  registerResearch(router, services);
  registerPipeline(router, services);
  registerCampaigns(router, services);
  registerSchedule(router, services);
  registerContent(router, services);
  registerOverview(router, services);

  const server = createWebServer({ router, guard: (req, route) => auth.guard(req, route), serveStatic: createStatic(path.join(PROGRAM_ROOT, 'public'), path.join(PROGRAM_ROOT, 'src/core')), extraHosts: config.extraHosts, log });
  const publicServer = createPublicServer(services);
  const runFile = path.join(config.dataDir, 'run.json');

  return {
    ...services, router,
    onStopRequest(handler) { requestStop = handler; },
    async start() {
      const port = await listen(server, config.port, config.host);
      this.url = `http://${config.host}:${port}`;
      try {
        services.publicPage.port = await listen(publicServer, config.publicPort, config.host);
      } catch (error) {
        // The interface still works; campaigns stay stopped until the reason is removed.
        services.publicPage.error = `Port ${config.publicPort} for the unsubscribe page is used by another program.`;
        log.error('The unsubscribe page could not be opened', { port: config.publicPort, error });
      }
      fs.writeFileSync(runFile, JSON.stringify({ url: this.url, pid: process.pid, stopToken }), { mode: 0o600 });
      log.info('Started', { url: this.url, version: VERSION });
      if (config.scheduler) services.scheduler.launch();
      return this.url;
    },
    async stop() {
      await Promise.all([closeServer(server), closeServer(publicServer)]);
      await services.scheduler.stop();
      fs.rmSync(runFile, { force: true });
      log.info('Stopped');
      db.close();
      releaseLock();
    },
  };
}
