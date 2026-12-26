import { Router } from 'express';
import { TmsError } from '../tms/client.js';
import { createRateLimit } from '../safety/rate.js';
import { saveNdr } from '../shipments.js';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY', 'FUTURE_DELIVERY_REQUESTED'];
const LANGUAGES = ['en', 'hi', 'ta'];

/**
 * The customer's side. The chat link holds a random id, like the link in an SMS,
 * and shows only what that customer needs: no phone and no full name.
 */
export function chatRoutes({ db, conversations, tenant }) {
  const router = Router();
  const perChat = createRateLimit({ max: 20, windowMs: 60000 });
  const demoPerIp = createRateLimit({ max: 15, windowMs: 3600000 });
  const demoAll = createRateLimit({ max: 200, windowMs: 24 * 3600000 });

  router.param('id', async (req, res, next, id) => {
    const { rows } = UUID.test(id)
      ? await db.query(
        `select c.id, c.state, c.handled_by, c.language, s.brand, s.items->0->>'name' as item, right(c.awb, 4) as awb_end
         from conversations c join shipments s on s.tenant_id = c.tenant_id and s.awb = c.awb
         where c.id = $1 and c.channel <> 'eval'`, [id])
      : { rows: [] };
    if (!rows[0]) return res.status(404).json({ error: 'This chat link is not valid.' });
    req.chat = rows[0];
    return next();
  });

  router.get('/chat/:id', async (req, res) => {
    const { rows } = await db.query('select id, role, text, at from messages where conversation_id = $1 order by id', [req.chat.id]);
    res.json({ ...req.chat, messages: rows });
  });

  router.post('/chat/:id/messages', async (req, res) => {
    const { text } = req.body ?? {};
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) return res.status(400).json({ error: 'Write a message of up to 1,000 characters.' });
    if (!perChat(req.chat.id)) return res.status(429).json({ error: 'Too many messages. Please wait a minute.' });
    return res.json({ messages: await conversations.receive(req.chat.id, text.trim()) });
  });

  /** Lets a visitor try the bot: makes a fresh failed delivery in the TMS sandbox and opens its chat. */
  router.post('/demo', async (req, res) => {
    const { reason, language } = req.body ?? {};
    if (!REASONS.includes(reason) || !LANGUAGES.includes(language)) return res.status(400).json({ error: 'Pick a reason and a language.' });
    const { id: tenantId, client } = tenant() ?? {};
    if (!client) return res.status(503).json({ error: 'The TMS sandbox is not connected on this server.' });
    if (!demoPerIp(req.ip) || !demoAll('all')) return res.status(429).json({ error: 'Demo limit reached. Please try again later.' });
    try {
      const made = await client.createTestNdr({ reason_code: reason, language, customer_name: 'Demo Customer' });
      const ndr = (await client.findNdr(made.awb))?.data?.find((n) => n.awb === made.awb);
      if (!ndr) throw new TmsError('the new shipment is not in the feed yet');
      await saveNdr(db, tenantId, ndr);
      const { conversationId } = await conversations.open({ tenantId, awb: ndr.awb, channel: 'demo' });
      return res.json({ id: conversationId });
    } catch (err) {
      if (err instanceof TmsError) return res.status(502).json({ error: 'The TMS sandbox did not answer. Please try again.' });
      throw err;
    }
  });
  return router;
}
