import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createConversations } from './agent/conversations.js';
import { createReader } from './agent/reader.js';
import { createDesk } from './ops/desk.js';
import { createViews } from './ops/views.js';
import { createOutbox } from './outbox/worker.js';
import { createPincodes } from './pincodes.js';
import { createAuth } from './routes/auth.js';
import { chatRoutes } from './routes/chat.js';
import { consoleRoutes } from './routes/console.js';
import { evalRoutes } from './routes/eval.js';
import { log } from './safety/log.js';
import { createTenants } from './tenants.js';

const WEB = fileURLToPath(new URL('../web/dist/', import.meta.url));

/** Wires the service together. Tests pass their own database, clock and TMS address. */
export function createApp({
  db, vault, tmsBaseUrl, evalHooks, contact = 'support@dellivery.example', limits, tmsClient, outboxOptions,
  now, model, settleMs, reminderMs, policyFor, login = {},
}) {
  const tenants = createTenants({ db, vault, baseUrl: tmsBaseUrl, limits, client: tmsClient });
  let outbox;
  const conversations = createConversations({
    db, vault, tenants, isServiceable: createPincodes({ db }), outbox: () => outbox, contact, now, settleMs, reminderMs, policyFor,
    read: createReader({ db, model }),
  });
  outbox = createOutbox({
    db, tenants, ...outboxOptions, onSettled: (row) => conversations.finish(row.conversation_id, row.version),
  });
  // The tenant whose NDR feed we poll. server.js sets it from TMS_API_KEY.
  let live = null;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // the host's load balancer sits in front
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '32kb' }));
  app.get('/healthz', async (_req, res) => { await db.query('select 1'); res.json({ ok: true }); });
  if (evalHooks) app.use('/api/eval', evalRoutes({ conversations, tenants }));
  app.use('/api/console', consoleRoutes({
    auth: createAuth(login), views: createViews({ db }), desk: createDesk({ db, conversations, outbox }), tenantId: () => live?.id ?? null,
  }));
  app.use('/api', chatRoutes({ db, conversations, tenant: () => live }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  app.use(express.static(WEB, { index: false, maxAge: '1h' }));
  app.get(/^\/(?:console|chat\/[\w-]+)?$/, (_req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(WEB, 'index.html'));
  });
  app.use((_req, res) => res.status(404).type('text').send('Not found'));
  app.use((err, req, res, _next) => {
    if (err.type?.startsWith('entity.')) return res.status(400).json({ error: 'Invalid JSON body' });
    log('error', 'request failed', { path: req.route?.path ?? 'unknown', error: err.message });
    return res.status(500).json({ error: 'Something went wrong' });
  });
  return { app, conversations, outbox, tenants, setLiveTenant: (tenant) => { live = tenant; } };
}
