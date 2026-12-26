import { log } from '../safety/log.js';
import { saveNdr } from '../shipments.js';

/**
 * Reads the open NDR feed one page at a time and opens a chat for each failure
 * we have not seen. The page number is saved, so a restart carries on where it
 * stopped. The feed is not in time order, so every page is read on every round.
 */
export function createPoller({ db, tenantId, client, conversations }) {
  let running = false;

  return async function pollOnce() {
    if (running) return null;
    running = true;
    try {
      const { rows: [{ sync_page: page }] } = await db.query('select sync_page from tenants where id = $1', [tenantId]);
      const feed = await client.listNdrs({ page });
      const events = feed?.data ?? [];
      const { rows } = await db.query(
        `select ndr_id from conversations where tenant_id = $1 and channel <> 'eval' and ndr_id = any($2)`,
        [tenantId, events.map((e) => e.ndr_id)]);
      const known = new Set(rows.map((r) => r.ndr_id));
      let opened = 0;
      for (const ndr of events.filter((e) => !known.has(e.ndr_id))) {
        try {
          await saveNdr(db, tenantId, ndr);
          const { isNew } = await conversations.open({ tenantId, awb: ndr.awb, channel: 'web' });
          if (isNew) opened++;
        } catch (err) {
          // One bad event must not block the other 49; the next round tries it again.
          log('error', 'could not open chat', { awb: ndr.awb, error: err.message });
        }
      }
      const next = events.length ? feed.next_page ?? 1 : 1;
      await db.query('update tenants set sync_page = $2, synced_at = now() where id = $1', [tenantId, next]);
      return { page, next, opened };
    } finally {
      running = false;
    }
  };
}
