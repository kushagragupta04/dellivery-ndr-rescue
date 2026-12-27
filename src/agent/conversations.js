import { allowedLanguage, brandPolicy } from '../brands.js';
import { enqueueWrites } from '../outbox/worker.js';
import { getShipment, saveNdr } from '../shipments.js';
import { addEvent } from '../timeline.js';
import { decide, openConversation, replyParams } from './decide.js';
import { readWithRules } from './rules.js';
import { closing, render } from './templates/index.js';

const CITY_LANGUAGE = {
  Chennai: 'ta', Coimbatore: 'ta', Bengaluru: 'en', Hyderabad: 'en', Pune: 'en',
  Lucknow: 'hi', Patna: 'hi', Jaipur: 'hi', Delhi: 'hinglish', Mumbai: 'hinglish',
};
const openingLanguage = (s) => s.customer.preferred_language ?? CITY_LANGUAGE[s.address.city] ?? 'en';

export class NotFound extends Error {}

/** Why a silent customer goes to the desk. The console keeps these apart from chats that need help now. */
export const NO_REPLY = 'No reply after one reminder';

/**
 * Runs conversations: loads state, asks `decide` what a message means, and saves
 * the result. The web chat and the eval hooks both come through here.
 */
export function createConversations({ db, vault, tenants, isServiceable, outbox, read = async (text) => readWithRules(text), now = () => new Date(), contact, settleMs = 20000, reminderMs = 4 * 3600000, policyFor = brandPolicy }) {
  // One message at a time per conversation, so a double "yes" is handled in order.
  const tails = new Map();
  function inOrder(id, work) {
    const run = (tails.get(id) ?? Promise.resolve()).then(work, work);
    const tail = run.catch(() => {});
    tails.set(id, tail);
    tail.then(() => { if (tails.get(id) === tail) tails.delete(id); });
    return run;
  }

  const load = async (q, id) => (await q.query('select * from conversations where id = $1', [id])).rows[0] ?? null;
  const event = (q, c, type, detail) => addEvent(q, { tenantId: c.tenant_id, awb: c.awb, conversationId: c.id, type, detail });

  async function say(q, c, shipment, language, replies) {
    if (!replies.length) return;
    const { tone } = policyFor(shipment.brand);
    const texts = replies.map((reply) => {
      const params = replyParams(reply, { shipment, contact, tone, renderPart: (key, p) => render(key, language, p) });
      return render(reply[0], language, params);
    });
    // No cheerful sign-off on a cancelled order.
    if (replies.some(([key]) => key.startsWith('done_') && key !== 'done_rto')) texts.push(closing(language, tone));
    await q.query('insert into messages (conversation_id, role, text) values ($1, $2, $3)', [c.id, 'bot', texts.filter(Boolean).join(' ')]);
    await event(q, c, 'bot_message', { templates: replies.map((x) => x[0]), language });
  }

  async function start({ tenantId, client, awb, channel }) {
    const page = await client.findNdr(awb);
    const ndr = page?.data?.find((n) => n.awb === awb);
    if (!ndr) throw new NotFound('No NDR for this AWB');
    await saveNdr(db, tenantId, ndr);
    return open({ tenantId, awb, channel });
  }

  /** Opens a conversation on a shipment we already hold. */
  async function open({ tenantId, awb, channel }) {
    const shipment = await getShipment(db, tenantId, awb);
    const optedOut = await isOptedOut(tenantId, shipment, channel);
    const policy = policyFor(shipment.brand);
    const first = openConversation(shipment, policy);
    const language = allowedLanguage(policy, openingLanguage(shipment));
    const id = await db.tx(async (tx) => {
      const { rows } = await tx.query(
        `insert into conversations (tenant_id, awb, channel, state, language, draft, outcome, first_message_at, reminder_due_at, ndr_id)
         values ($1,$2,$3,$4,$5,$6,$7, case when $8 then null else now() end,
                 case when $8 then null else now() + $9 * interval '1 millisecond' end, $10)
         on conflict do nothing returning *`,
        [tenantId, awb, channel, optedOut ? 'closed' : first.state, language, JSON.stringify(first.draft),
          optedOut ? 'opt_out' : null, optedOut, reminderMs, shipment.ndr_id],
      );
      const c = rows[0];
      if (!c) return null; // the poller or another request already opened this one
      await event(tx, c, optedOut ? 'blocked_opted_out' : 'conversation_started', { reason: shipment.reason_code, channel });
      if (!optedOut) await say(tx, c, shipment, language, [[first.key]]);
      return c.id;
    });
    const conversationId = id ?? (await db.query(
      `select id from conversations where tenant_id = $1 and awb = $2 and ndr_id = $3 and channel <> 'eval'`,
      [tenantId, awb, shipment.ndr_id])).rows[0].id;
    return { conversationId, isNew: Boolean(id), messages: await botMessagesAfter(conversationId, 0) };
  }

  /**
   * We never message a phone that has opted out. Test chats (eval and demo) are
   * blocked only if that shipment opted out, because sandbox shipments share phones.
   */
  async function isOptedOut(tenantId, shipment, channel, q = db) {
    const { rows } = channel !== 'web'
      ? await q.query(`select 1 from conversations where tenant_id = $1 and awb = $2 and outcome = 'opt_out' limit 1`, [tenantId, shipment.awb])
      : await q.query('select 1 from opt_outs where tenant_id = $1 and phone_hash = $2', [tenantId, vault.fingerprint(String(shipment.customer.phone ?? shipment.awb))]);
    return rows.length > 0;
  }

  async function botMessagesAfter(conversationId, messageId) {
    const { rows } = await db.query(
      `select text from messages where conversation_id = $1 and role = 'bot' and id > $2 order by id`, [conversationId, messageId]);
    return rows.map((r) => ({ text: r.text }));
  }

  /** Handles one customer message and returns the replies, after any TMS write has settled. */
  const receive = (conversationId, text) => inOrder(conversationId, async () => {
    const c = await load(db, conversationId);
    if (!c) throw new NotFound('Unknown conversation');
    const shipment = await getShipment(db, c.tenant_id, c.awb);
    const { rows: [message] } = await db.query(
      `insert into messages (conversation_id, role, text) values ($1, 'customer', $2) returning id`, [c.id, text]);

    if (c.outcome === 'opt_out' || (await isOptedOut(c.tenant_id, shipment, c.channel))) return []; // never again, whatever arrives
    const reading = await read(text, { conversation: c, shipment });
    if (c.handled_by === 'human' && !reading.stop) {
      await event(db, c, 'customer_message', { answeredBy: 'human' });
      return [];
    }
    const policy = policyFor(shipment.brand);
    const language = allowedLanguage(policy, reading.language ?? c.language);

    let result;
    if (c.state === 'writing' && !reading.stop) {
      result = { state: 'writing', draft: c.draft, replies: [['still_recording']] };
    } else {
      const client = await tenants.clientFor(c.tenant_id);
      result = await decide({
        conversation: c, shipment, policy, text, reading, now: now(),
        isServiceable: (pincode) => isServiceable(client, pincode),
      });
    }

    const version = result.writes ? c.version + 1 : c.version;
    await db.tx(async (tx) => {
      const waiting = result.state === 'collecting' || result.state === 'awaiting_yes';
      await tx.query(
        `update conversations set state = $2, draft = $3, language = $4, version = $5,
           outcome = coalesce($6, case when $2 = 'closed' then outcome end),
           needs_attention = coalesce($7, needs_attention), updated_at = now(),
           reminder_due_at = case when $8 then now() + $9 * interval '1 millisecond' end
         where id = $1`,
        [c.id, result.state, JSON.stringify(result.draft), language, version, result.outcome ?? null,
          result.attention ?? null, waiting, reminderMs],
      );
      const { yes, no, day, slot, cancel, prepaid, stop, abusive, discount, offTopic } = reading;
      await event(tx, c, 'customer_message', {
        understood: Object.fromEntries(Object.entries({ yes, no, day, slot, cancel, prepaid, stop, abusive, discount, offTopic }).filter(([, v]) => v)),
        readBy: reading.by ?? 'rules',
        next: result.state,
      });
      if (result.attention) await event(tx, c, 'handed_to_ops', { reason: result.attention });
      if (result.writes) {
        await event(tx, c, 'outcome_confirmed', { outcome: result.outcome, version });
        await enqueueWrites(tx, { tenantId: c.tenant_id, awb: c.awb, conversationId: c.id, version, writes: result.writes });
      }
      if (result.outcome === 'opt_out') {
        await tx.query('insert into opt_outs (tenant_id, phone_hash) values ($1, $2) on conflict do nothing',
          [c.tenant_id, vault.fingerprint(String(shipment.customer.phone ?? shipment.awb))]);
      }
      await say(tx, c, shipment, language, result.replies);
    });

    if (result.writes) {
      const { settled } = await outbox().settle(c.id, version, settleMs);
      if (settled) await finish(c.id, version);
      else if (result.state === 'writing') await say(db, c, shipment, language, [['still_recording']]);
    }
    return botMessagesAfter(c.id, message.id);
  });

  /**
   * Closes a decision once all its writes have settled and tells the customer.
   * The message handler and the background worker may both call this; the row
   * lock and the state check let only one of them act.
   */
  async function finish(conversationId, version) {
    await db.tx(async (tx) => {
      const { rows: [c] } = await tx.query('select * from conversations where id = $1 for update', [conversationId]);
      if (!c || c.version !== version || c.resolved_version === version) return;
      const { rows: writes } = await tx.query(
        'select kind, status, last_error, payload from outbox where conversation_id = $1 and version = $2 order by step', [conversationId, version]);
      if (!writes.length || writes.some((w) => ['pending', 'sending', 'unknown'].includes(w.status))) return;
      const shipment = await getShipment(tx, c.tenant_id, c.awb);
      const failed = writes.find((w) => w.status !== 'confirmed');
      const isOptOut = c.outcome === 'opt_out';
      const next = failed ? recover(failed, c, isOptOut) : {
        state: 'closed', draft: { ...c.draft, pending: null, asked: null },
        replies: isOptOut ? [] : writes.map((w) => [{ 'payment-mode': 'done_prepaid' }[w.kind] ?? `done_${w.kind}`, w.kind === 'reattempt' ? w.payload : {}]),
      };
      await tx.query(
        `update conversations set state = $2, draft = $3, needs_attention = $4, resolved_version = $5, updated_at = now(),
           outcome = case when $6 then outcome end, reminder_due_at = null,
           resolved_at = case when $6 and $4::text is null then coalesce(resolved_at, now()) else resolved_at end
         where id = $1`,
        [c.id, next.state, JSON.stringify(next.draft), next.attention ?? null, version, !failed || isOptOut],
      );
      if (next.attention) await event(tx, c, 'handed_to_ops', { reason: next.attention });
      // A person in charge asks their own questions, but a recorded result is always confirmed.
      if (c.handled_by === 'bot' || !failed) await say(tx, c, shipment, c.language, next.replies);
    });
  }

  /** The TMS refused a write: ask again where the customer can fix it, otherwise hand over. */
  function recover(failed, c, isOptOut) {
    const draft = { ...c.draft, pending: null };
    if (isOptOut) return { state: 'closed', draft, replies: [], attention: 'Opt-out not confirmed by the TMS' };
    if (failed.last_error === 'NOT_SERVICEABLE') {
      return { state: 'collecting', draft: { ...draft, asked: 'pincode' }, replies: [['unserviceable', { pincode: failed.payload.pincode }]] };
    }
    if (['SUNDAY', 'BAD_DATE', 'BAD_SLOT'].includes(failed.last_error)) {
      return { state: 'collecting', draft: { ...draft, asked: 'day', date: null }, replies: [['ask_day']] };
    }
    return { state: 'handed_over', draft, replies: [['handover']], attention: `TMS write not confirmed (${failed.kind})` };
  }

  /**
   * Called when a customer has been quiet too long. The first time it sends the
   * one reminder; the second time it hands the chat to the ops team.
   */
  const followUp = (conversationId) => inOrder(conversationId, () => db.tx(async (tx) => {
    const { rows: [c] } = await tx.query(
      `select * from conversations where id = $1 and reminder_due_at <= now() and handled_by = 'bot'
         and state in ('collecting','awaiting_yes') for update`, [conversationId]);
    if (!c) return null;
    const shipment = await getShipment(tx, c.tenant_id, c.awb);
    if (await isOptedOut(c.tenant_id, shipment, c.channel, tx)) {
      await tx.query(`update conversations set state = 'closed', outcome = 'opt_out', reminder_due_at = null, updated_at = now() where id = $1`, [c.id]);
      await event(tx, c, 'blocked_opted_out');
      return 'opted_out';
    }
    if (c.reminded_at) {
      await tx.query(`update conversations set state = 'handed_over', needs_attention = $2, reminder_due_at = null, updated_at = now() where id = $1`, [c.id, NO_REPLY]);
      await event(tx, c, 'handed_to_ops', { reason: NO_REPLY });
      return 'handed_over';
    }
    await tx.query(
      `update conversations set reminded_at = now(), reminder_due_at = now() + $2 * interval '1 millisecond', updated_at = now() where id = $1`,
      [c.id, reminderMs]);
    await say(tx, c, shipment, c.language, [['reminder']]);
    return 'reminded';
  }));

  return { start, open, receive, finish, followUp, inOrder, event, isOptedOut, settleMs, now };
}
