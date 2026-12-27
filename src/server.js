import { createModel } from './agent/model.js';
import { createApp } from './app.js';
import { createVault } from './crypto.js';
import { openDb } from './db.js';
import { createPoller } from './jobs/poller.js';
import { createReminders } from './jobs/reminders.js';
import { log } from './safety/log.js';

const env = process.env;
const production = env.NODE_ENV === 'production';
const db = await openDb({ url: env.DATABASE_URL, dataDir: env.DATABASE_URL ? undefined : './tmp/db' });
const reminderMs = Number(env.REMINDER_MINUTES || 240) * 60000;
const { app, conversations, outbox, tenants, setLiveTenant } = createApp({
  db,
  vault: createVault(env.APP_SECRET),
  tmsBaseUrl: env.TMS_BASE_URL,
  evalHooks: env.EVAL_HOOKS_ENABLED === 'true',
  contact: env.OPS_CONTACT || undefined,
  model: env.GEMINI_API_KEY ? createModel({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || undefined }) : null,
  login: { secret: env.APP_SECRET, user: env.CONSOLE_USER || 'desk', password: env.CONSOLE_PASSWORD, secure: production, showTestLogin: env.SHOW_TEST_LOGIN === 'true' },
  reminderMs,
});

const timers = [];
/** Runs a job on a timer. A run that is still going is never started twice, and an error never stops the timer. */
function every(ms, name, job) {
  let busy = false;
  timers.push(setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await job(); } catch (err) { log('error', `${name} failed`, { error: err.message }); } finally { busy = false; }
  }, ms));
}
every(2000, 'outbox sweep', () => outbox.sweep());
every(30000, 'reminders', createReminders({ db, conversations }));
if (env.TMS_API_KEY) {
  const tenant = await tenants.register(env.TMS_API_KEY);
  setLiveTenant(tenant);
  // One page every 8 seconds is about 7 of the 30 requests a minute, and reads all 2,000 NDRs in under 6 minutes.
  if (env.POLL_ENABLED !== 'false') every(8000, 'NDR poll', createPoller({ db, tenantId: tenant.id, client: tenant.client, conversations }));
}

const server = app.listen(env.PORT || 3000, () => log('info', 'listening', { port: env.PORT || 3000, model: env.GEMINI_API_KEY ? 'on' : 'off' }));

process.on('SIGTERM', () => {
  timers.forEach(clearInterval);
  server.close(() => db.close().finally(() => process.exit(0)));
});
