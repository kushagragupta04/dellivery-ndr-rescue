import { createApp } from './app.js';
import { createVault } from './crypto.js';
import { openDb } from './db.js';
import { log } from './safety/log.js';

const env = process.env;
const db = await openDb({ url: env.DATABASE_URL, dataDir: env.DATABASE_URL ? undefined : './tmp/db' });
const { app, outbox } = createApp({
  db,
  vault: createVault(env.APP_SECRET),
  tmsBaseUrl: env.TMS_BASE_URL,
  evalHooks: env.EVAL_HOOKS_ENABLED === 'true',
  contact: env.OPS_CONTACT,
});

const sweeper = setInterval(() => outbox.sweep().catch((err) => log('error', 'sweep failed', { error: err.message })), 2000);
const server = app.listen(env.PORT || 3000, () => log('info', 'listening', { port: env.PORT || 3000 }));

process.on('SIGTERM', () => {
  clearInterval(sweeper);
  server.close(() => db.close().finally(() => process.exit(0)));
});
