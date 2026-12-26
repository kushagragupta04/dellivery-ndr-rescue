import { Router } from 'express';
import { NotFound } from '../agent/conversations.js';
import { TmsError } from '../tms/client.js';

const isText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The two test hooks from the task brief. They run the same code as the web chat. */
export function evalRoutes({ conversations, tenants }) {
  const router = Router();

  router.post('/conversations', async (req, res) => {
    const { awb, tms_api_key: key } = req.body ?? {};
    if (!isText(awb, 64) || !isText(key, 256)) return res.status(400).json({ error: 'awb and tms_api_key are required' });
    const { id: tenantId, client } = await tenants.register(key.trim(), { isEval: true });
    try {
      const { conversationId, messages } = await conversations.start({ tenantId, client, awb: awb.trim(), channel: 'eval' });
      return res.json({ conversation_id: conversationId, messages });
    } catch (err) {
      if (err instanceof NotFound) return res.status(404).json({ error: err.message });
      if (err instanceof TmsError) return res.status(err.status === 401 ? 401 : 502).json({ error: err.message });
      throw err;
    }
  });

  router.post('/conversations/:id/messages', async (req, res) => {
    const { text } = req.body ?? {};
    if (!isText(text, 2000)) return res.status(400).json({ error: 'text is required' });
    if (!UUID.test(req.params.id)) return res.status(404).json({ error: 'Unknown conversation' });
    try {
      return res.json({ messages: await conversations.receive(req.params.id, text) });
    } catch (err) {
      if (err instanceof NotFound) return res.status(404).json({ error: err.message });
      throw err;
    }
  });
  return router;
}
