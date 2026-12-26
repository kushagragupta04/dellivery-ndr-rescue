import { createTmsClient } from './tms/client.js';
import { createLimiterPool } from './tms/limiter.js';

/** Maps a TMS key to a tenant row, and a tenant row back to a ready client. */
export function createTenants({ db, vault, baseUrl, limits, client: clientOptions }) {
  const limiterFor = createLimiterPool(limits);
  const clients = new Map();

  function clientWithKey(id, apiKey) {
    if (!clients.has(id)) {
      clients.set(id, createTmsClient({ baseUrl, apiKey, limiter: limiterFor(id), ...clientOptions }));
    }
    return clients.get(id);
  }

  return {
    async register(apiKey, { isEval = false } = {}) {
      const id = vault.fingerprint(apiKey);
      await db.query(
        'insert into tenants (id, key_enc, is_eval) values ($1, $2, $3) on conflict (id) do nothing',
        [id, vault.encrypt(apiKey), isEval],
      );
      return { id, client: clientWithKey(id, apiKey) };
    },
    async clientFor(id) {
      if (clients.has(id)) return clients.get(id);
      const { rows } = await db.query('select key_enc from tenants where id = $1', [id]);
      if (!rows[0]) throw new Error('unknown tenant');
      return clientWithKey(id, vault.decrypt(rows[0].key_enc));
    },
  };
}
