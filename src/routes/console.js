import { Router } from 'express';
import { DeskError } from '../ops/desk.js';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const FILTERS = ['status', 'reason', 'language', 'brand', 'source', 'replied', 'q'];
const filters = (query) => Object.fromEntries(FILTERS.map((k) => [k, typeof query[k] === 'string' ? query[k].slice(0, 80) : '']));

/** The ops console's API. Everything below `requireLogin` needs the session cookie. */
export function consoleRoutes({ auth, views, desk, tenantId }) {
  const router = Router();
  router.post('/login', auth.login);
  router.post('/logout', auth.logout);
  router.get('/test-login', auth.testLogin);
  router.use(auth.requireLogin);
  router.param('id', (req, res, next, id) => (UUID.test(id) ? next() : res.status(404).json({ error: 'Unknown conversation' })));

  router.get('/me', (req, res) => res.json({ user: req.deskUser }));
  router.get('/options', async (_req, res) => res.json(await views.options()));
  router.get('/health', async (_req, res) => res.json(await views.health(tenantId())));
  router.get('/metrics', async (req, res) => res.json(await views.metrics(filters(req.query))));
  router.get('/conversations', async (req, res) => {
    const page = Math.min(1000, Math.max(1, Math.trunc(Number(req.query.page)) || 1));
    res.json(await views.list(filters(req.query), page));
  });
  router.get('/conversations/:id', async (req, res) => {
    const found = await views.detail(req.params.id);
    return found ? res.json(found) : res.status(404).json({ error: 'Unknown conversation' });
  });

  const action = (run) => async (req, res) => {
    try {
      await run(req.params.id, req.deskUser, req.body ?? {});
      return res.json(await views.detail(req.params.id));
    } catch (err) {
      if (err instanceof DeskError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
  };
  router.post('/conversations/:id/takeover', action(desk.takeOver));
  router.post('/conversations/:id/release', action(desk.release));
  router.post('/conversations/:id/resolve', action(desk.resolve));
  router.post('/conversations/:id/actions', action(desk.act));
  router.post('/conversations/:id/messages', action((id, by, { text }) => {
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw new DeskError('Write a message of up to 1,000 characters.', 400);
    return desk.send(id, by, text.trim());
  }));
  return router;
}
