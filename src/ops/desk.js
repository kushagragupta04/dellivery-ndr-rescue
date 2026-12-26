import { bookingProblem, SLOTS } from '../agent/dates.js';
import { enqueueWrites } from '../outbox/worker.js';
import { findPromise } from '../safety/promises.js';
import { getShipment } from '../shipments.js';

/** A request the desk should see explained, not a crash. */
export class DeskError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}

const MESSAGES = {
  past: 'That slot has already passed.', too_far: 'Bookings go up to 3 days ahead.', sunday: 'There is no delivery on Sundays.',
};

/** What a person on the NDR desk can do to a conversation. */
export function createDesk({ db, conversations, outbox }) {
  const { inOrder, event } = conversations;

  /** Runs `work` on a fresh copy of the row, in turn with the customer's own messages. */
  const onChat = (id, work) => inOrder(id, async () => {
    const { rows: [c] } = await db.query('select * from conversations where id = $1', [id]);
    if (!c) throw new DeskError('Unknown conversation', 404);
    return work(c, await getShipment(db, c.tenant_id, c.awb));
  });
  const mustBeHuman = (c) => { if (c.handled_by !== 'human') throw new DeskError('Take over the chat first.'); };

  const takeOver = (id, by) => onChat(id, (c) => db.tx(async (tx) => {
    if (c.handled_by === 'human') return;
    await tx.query(`update conversations set handled_by = 'human', reminder_due_at = null, updated_at = now() where id = $1`, [id]);
    await event(tx, c, 'human_took_over', { by });
  }));

  /** Gives the chat back to the bot, which picks up from what is already known. */
  const release = (id, by) => onChat(id, (c) => db.tx(async (tx) => {
    mustBeHuman(c);
    await tx.query(
      `update conversations set handled_by = 'bot', needs_attention = null, updated_at = now(),
         state = case when state = 'handed_over' then 'collecting' else state end where id = $1`, [id]);
    await event(tx, c, 'human_released', { by });
  }));

  const send = (id, by, text) => onChat(id, async (c, shipment) => {
    mustBeHuman(c);
    if (c.outcome === 'opt_out' || (await conversations.isOptedOut(c.tenant_id, shipment, c.channel))) {
      throw new DeskError('This customer opted out. We may not message them again.');
    }
    const promise = findPromise(text);
    if (promise) throw new DeskError('Not sent: this reads like a promise of a refund, discount or free delivery.', 422);
    await db.tx(async (tx) => {
      await tx.query(`insert into messages (conversation_id, role, text) values ($1, 'human', $2)`, [id, text]);
      await tx.query('update conversations set updated_at = now() where id = $1', [id]);
      await event(tx, c, 'human_message', { by });
    });
  });

  /** Books a re-attempt or confirms a return for the customer, through the same outbox as the bot. */
  const act = (id, by, { kind, date, slot }) => onChat(id, async (c, shipment) => {
    mustBeHuman(c);
    if (c.state === 'writing') throw new DeskError('An earlier update is still being recorded.');
    let write;
    if (kind === 'reattempt') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !SLOTS.includes(slot)) throw new DeskError('Pick a day and a slot.', 400);
      const problem = bookingProblem(date, slot, conversations.now());
      if (problem) throw new DeskError(MESSAGES[problem], 422);
      if (c.outcome === 'rto') throw new DeskError('This order is already confirmed as a return.');
      write = { kind, payload: { date, slot } };
    } else if (kind === 'rto') {
      const notOrdered = /not ordered/i.test(shipment.courier_remark ?? '');
      write = { kind, payload: { reason: notOrdered ? 'Customer says not ordered' : 'Customer refused' } };
    } else throw new DeskError('Unknown action', 400);

    const version = c.version + 1;
    await db.tx(async (tx) => {
      await tx.query(`update conversations set state = 'writing', version = $2, outcome = $3, updated_at = now() where id = $1`, [id, version, kind]);
      await event(tx, c, 'outcome_confirmed', { outcome: kind, version, by });
      await enqueueWrites(tx, { tenantId: c.tenant_id, awb: c.awb, conversationId: id, version, writes: [write] });
    });
    const { settled } = await outbox.settle(id, version, conversations.settleMs);
    if (settled) await conversations.finish(id, version);
  });

  /** Closes a chat the desk has dealt with outside the TMS. It does not count as rescued. */
  const resolve = (id, by) => onChat(id, (c) => db.tx(async (tx) => {
    if (c.state === 'writing') throw new DeskError('An update is still being recorded.');
    await tx.query(
      `update conversations set state = 'closed', outcome = coalesce(outcome, 'closed_by_ops'), handled_by = 'bot',
         needs_attention = null, reminder_due_at = null, resolved_at = coalesce(resolved_at, now()), updated_at = now() where id = $1`, [id]);
    await event(tx, c, 'closed_by_ops', { by });
  }));

  return { takeOver, release, send, act, resolve };
}
