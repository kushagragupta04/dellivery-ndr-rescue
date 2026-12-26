import express from 'express';
import { createConversations } from './agent/conversations.js';
import { createOutbox } from './outbox/worker.js';
import { createPincodes } from './pincodes.js';
import { evalRoutes } from './routes/eval.js';
import { log } from './safety/log.js';
import { createTenants } from './tenants.js';

/** Wires the service together. Tests pass their own database, clock and TMS address. */
export function createApp({ db, vault, tmsBaseUrl, evalHooks, contact = 'support@dellivery.example', limits, tmsClient, outboxOptions, now, read, settleMs }) {
  const tenants = createTenants({ db, vault, baseUrl: tmsBaseUrl, limits, client: tmsClient });
  let outbox;
  const conversations = createConversations({
    db, vault, tenants, isServiceable: createPincodes({ db }), outbox: () => outbox, contact, now, read, settleMs,
  });
  outbox = createOutbox({
    db, tenants, ...outboxOptions, onSettled: (row) => conversations.finish(row.conversation_id, row.version),
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));
  app.get('/healthz', async (_req, res) => { await db.query('select 1'); res.json({ ok: true }); });
  if (evalHooks) app.use('/api/eval', evalRoutes({ conversations, tenants }));
  app.use((err, req, res, _next) => {
    if (err.type?.startsWith('entity.')) return res.status(400).json({ error: 'Invalid JSON body' });
    log('error', 'request failed', { path: req.route?.path ?? 'unknown', error: err.message });
    return res.status(500).json({ error: 'Something went wrong' });
  });
  return { app, conversations, outbox, tenants };
}
