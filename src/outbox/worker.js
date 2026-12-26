import { backoff } from '../tms/client.js';
import { addEvent } from '../timeline.js';
import { isFinished, shipmentShows } from './intent.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Stops waiting after `ms`. The attempt itself carries on in the background. */
function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, ms), 'timeout'); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

const SETTLED = new Set(['confirmed', 'rejected', 'needs_human']);

/**
 * Saves the writes for one confirmed decision. Call it inside the transaction
 * that saves the decision, so both exist or neither does. The unique constraint
 * on (conversation, version, step) makes a second call for the same decision a no-op.
 */
export async function enqueueWrites(tx, { tenantId, awb, conversationId, version, writes }) {
  for (const [i, { kind, payload }] of writes.entries()) {
    const { rows } = await tx.query(
      `insert into outbox (tenant_id, awb, conversation_id, version, step, kind, payload)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (conversation_id, version, step) do nothing returning id`,
      [tenantId, awb, conversationId, version, i + 1, kind, JSON.stringify(payload)],
    );
    if (rows[0]) {
      await addEvent(tx, {
        tenantId, awb, conversationId, type: 'write_queued', detail: { kind, version, step: i + 1 },
      });
    }
  }
}

/** The only code in the service that writes to the TMS. */
export function createOutbox({ db, tenants, onSettled = async () => {}, maxAttempts = 6, retryBaseMs = 600, claimTimeoutMs = 30000, freshMs = 600000 }) {
  /** Takes the row for this worker, or returns null if it is not due or not next. */
  async function claim(id) {
    const { rows } = await db.query(
      `update outbox o set status = 'sending', claimed_at = now(), attempts = attempts + 1
       where o.id = $1
         and ((o.status in ('pending','unknown') and o.next_attempt_at <= now())
              or (o.status = 'sending' and o.claimed_at < now() - $2 * interval '1 millisecond'))
         and not exists (select 1 from outbox p where p.conversation_id = o.conversation_id
                         and p.status <> 'confirmed'
                         and (p.version = o.version and p.step < o.step
                              or p.version < o.version and p.status in ('pending','sending','unknown')))
       returning o.*, (select fetched_at from shipments s
                       where s.tenant_id = o.tenant_id and s.awb = o.awb) as ndr_fetched_at`,
      [id, claimTimeoutMs],
    );
    return rows[0] ?? null;
  }

  async function finish(row, status, type, detail = {}, retryInMs = 0) {
    await db.tx(async (tx) => {
      await tx.query(
        `update outbox set status = $2, last_error = $3, claimed_at = null,
           next_attempt_at = now() + $4 * interval '1 millisecond',
           attempts = attempts - $5,
           confirmed_at = case when $2 = 'confirmed' then now() end
         where id = $1`,
        [row.id, status, detail.error ?? null, Math.round(retryInMs), type === 'write_rate_limited' ? 1 : 0],
      );
      if (status === 'rejected' || status === 'needs_human') {
        // A later step must not run on top of a step that failed.
        await tx.query(
          `update outbox set status = 'needs_human', last_error = 'earlier step failed'
           where conversation_id = $1 and version = $2 and step > $3 and status = 'pending'`,
          [row.conversation_id, row.version, row.step],
        );
      }
      await addEvent(tx, {
        tenantId: row.tenant_id, awb: row.awb, conversationId: row.conversation_id,
        type, detail: { kind: row.kind, version: row.version, attempt: row.attempts, ...detail },
      });
    });
    if (SETTLED.has(status)) await onSettled({ ...row, status });
    return status;
  }

  const readShipment = (client, awb) => client.getShipment(awb).catch(() => null);

  /** Runs one attempt for one row and saves what was learned. */
  async function attempt(id) {
    const row = await claim(id);
    if (!row) return null;
    const client = await tenants.clientFor(row.tenant_id);

    const isStale = !row.ndr_fetched_at || Date.now() - new Date(row.ndr_fetched_at).getTime() > freshMs;
    if (row.attempts === 1 && isStale && row.kind !== 'opt-out') {
      const now = await readShipment(client, row.awb);
      if (now && isFinished(now) && !shipmentShows(row.kind, row.payload, now)) {
        return finish(row, 'needs_human', 'write_blocked', { error: 'shipment already finished' });
      }
    }

    const res = await client.write(row.awb, row.kind, row.payload, row.idempotency_key);
    const detail = { http: res.status, error: res.body?.error?.code ?? res.error };

    if (res.result === 'ok') return finish(row, 'confirmed', 'write_confirmed', { http: res.status });
    if (res.result === 'limited') return finish(row, 'pending', 'write_rate_limited', detail, res.retryAfterMs);
    if (res.body?.error?.code === 'OPTED_OUT') return finish(row, 'rejected', 'write_refused_opted_out', detail);
    if (res.result === 'rejected') return finish(row, 'rejected', 'write_rejected', detail);
    if (res.result === 'auth') return finish(row, 'needs_human', 'write_unauthorized', detail);
    if (res.result === 'unknown' && row.attempts < maxAttempts) {
      return finish(row, 'unknown', 'write_unknown', detail, backoff(row.attempts, retryBaseMs));
    }

    // A conflict, or no resends left: the shipment itself is the last word.
    const now = await readShipment(client, row.awb);
    return shipmentShows(row.kind, row.payload, now)
      ? finish(row, 'confirmed', 'write_confirmed', { ...detail, proof: 'read back' })
      : finish(row, 'needs_human', 'write_unresolved', detail);
  }

  /** Works through one decision until every write is settled or time runs out. */
  async function settle(conversationId, version, deadlineMs = 20000) {
    const stopAt = Date.now() + deadlineMs;
    for (;;) {
      const { rows } = await db.query(
        `select id, status, kind, last_error, greatest(0, extract(epoch from next_attempt_at - now()) * 1000)::float as wait_ms
         from outbox where conversation_id = $1 and version = $2 order by step`,
        [conversationId, version],
      );
      const next = rows.find((r) => !SETTLED.has(r.status));
      if (!next) return { settled: true, writes: rows };
      if (Date.now() >= stopAt) return { settled: false, writes: rows };
      const left = stopAt - Date.now();
      if (next.wait_ms > 0) await sleep(Math.min(next.wait_ms + 1, left));
      const result = await withDeadline(attempt(next.id), stopAt - Date.now());
      if (result === null) await sleep(Math.min(25, left)); // another worker holds it
    }
  }

  /** Background sweep: retries and rows left behind by a restart. */
  async function sweep(limit = 20) {
    const { rows } = await db.query(
      `select id from outbox
       where (status in ('pending','unknown') and next_attempt_at <= now())
          or (status = 'sending' and claimed_at < now() - $1 * interval '1 millisecond')
       order by id limit $2`,
      [claimTimeoutMs, limit],
    );
    await Promise.all(rows.map((r) => attempt(r.id)));
    return rows.length;
  }

  return { attempt, settle, sweep };
}
