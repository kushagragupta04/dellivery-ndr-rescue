import { createVault } from '../src/crypto.js';
import { openDb } from '../src/db.js';
import { createOutbox, enqueueWrites } from '../src/outbox/worker.js';
import { createTenants } from '../src/tenants.js';
import { makeNdr, startFakeTms } from './fake-tms.js';

export const vault = createVault('test-secret-test-secret');
const fastLimits = { perMinute: 600000, burst: 1000 };

export async function coreRig({ count = 1, fault, outbox: outboxOptions, timeoutMs = 150 } = {}) {
  const ndrs = Array.from({ length: count }, () => makeNdr());
  const tms = await startFakeTms({ ndrs, fault });
  const db = await openDb();
  const tenantsFor = () => createTenants({
    db, vault, baseUrl: tms.url, limits: fastLimits, client: { timeoutMs, retryBaseMs: 2 },
  });
  const tenants = tenantsFor();
  const { id: tenantId } = await tenants.register('key-under-test');
  const newOutbox = (opts) => createOutbox({ db, tenants: tenantsFor(), retryBaseMs: 2, ...outboxOptions, ...opts });

  async function decide(ndr, writes, version = 1, conversationId) {
    await db.query(
      `insert into shipments (tenant_id, awb, ndr_id, brand, reason_code) values ($1,$2,$3,$4,$5)
       on conflict do nothing`, [tenantId, ndr.awb, ndr.ndr_id, ndr.brand, ndr.reason_code]);
    const id = conversationId ?? (await db.query(
      `insert into conversations (tenant_id, awb, channel) values ($1,$2,'web') returning id`, [tenantId, ndr.awb])).rows[0].id;
    await db.tx((tx) => enqueueWrites(tx, { tenantId, awb: ndr.awb, conversationId: id, version, writes }));
    return id;
  }
  return { ndrs, tms, db, tenants, tenantId, newOutbox, decide, close: async () => { await tms.close(); await db.close(); } };
}
