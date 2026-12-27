import { NO_REPLY } from '../agent/conversations.js';
import { COSTS, costInr } from './costs.js';

export const maskPhone = (phone) => (phone ? `••••••${String(phone).slice(-4)}` : null);

// A rescue is a fix the customer confirmed and the TMS recorded: a new visit, a
// corrected address or online payment. A confirmed return is resolved, not rescued.
const RESCUED = `(c.resolved_at is not null and c.resolved_version is not null and c.outcome ~ '(reattempt|address|prepaid)')`;
const STATUS = {
  // Both go to the desk. A silent customer can wait; the rest need help now.
  attention: `c.needs_attention is not null and c.needs_attention <> '${NO_REPLY}'`,
  no_reply: `c.needs_attention = '${NO_REPLY}'`,
  human: `c.handled_by = 'human'`,
  waiting: `c.state in ('collecting','awaiting_yes') and c.handled_by = 'bot'`,
  recording: `c.state = 'writing'`,
  rescued: RESCUED,
  returned: `c.outcome = 'rto' and c.resolved_at is not null`,
  opted_out: `c.outcome = 'opt_out'`,
  closed: `c.state = 'closed'`,
};
const REPLIED = `exists (select 1 from messages m where m.conversation_id = c.id and m.role = 'customer')`;

/** Turns the console's filters into SQL. Values always travel as parameters. */
function where(f) {
  const parts = ['true'];
  const params = [];
  const add = (sql, value) => { params.push(value); parts.push(sql.replaceAll('?', `$${params.length}`)); };
  if (STATUS[f.status]) parts.push(`(${STATUS[f.status]})`);
  if (f.reason) add('s.reason_code = ?', f.reason);
  if (f.language) add('c.language = ?', f.language);
  if (f.brand) add('s.brand = ?', f.brand);
  if (f.source) add('c.channel = ?', f.source);
  if (f.replied === 'yes') parts.push(REPLIED);
  if (f.q) add('(c.awb ilike ? or s.ndr_id ilike ?)', `%${f.q.replace(/[\\%_]/g, '\\$&')}%`);
  return { sql: parts.join(' and '), params };
}
const FROM = 'from conversations c join shipments s on s.tenant_id = c.tenant_id and s.awb = c.awb';

export function createViews({ db }) {
  async function list(filters, page = 1, perPage = 30) {
    const w = where(filters);
    const [{ rows }, { rows: [{ total }] }] = await Promise.all([
      db.query(
        `select c.id, c.awb, c.channel, c.state, c.language, c.outcome, c.handled_by, c.needs_attention, c.reminded_at,
                c.updated_at, c.resolved_at, s.brand, s.reason_code, s.customer->>'name' as customer, ${RESCUED} as rescued,
                last.text as last_text, last.role as last_role
         ${FROM}
         left join lateral (select text, role from messages m where m.conversation_id = c.id order by m.id desc limit 1) last on true
         where ${w.sql}
         order by coalesce(${STATUS.attention}, false) desc, c.updated_at desc, c.id
         limit ${perPage} offset ${(page - 1) * perPage}`, w.params),
      db.query(`select count(*)::int as total ${FROM} where ${w.sql}`, w.params),
    ]);
    return { page, perPage, total, conversations: rows };
  }

  async function detail(id) {
    const { rows: [c] } = await db.query('select * from conversations where id = $1', [id]);
    if (!c) return null;
    const [{ rows: [s] }, messages, timeline, writes, model] = await Promise.all([
      db.query('select * from shipments where tenant_id = $1 and awb = $2', [c.tenant_id, c.awb]),
      db.query('select id, role, text, at from messages where conversation_id = $1 order by id', [id]),
      db.query('select id, type, detail, at, conversation_id = $3 as this_chat from timeline where tenant_id = $1 and awb = $2 order by id', [c.tenant_id, c.awb, id]),
      db.query('select kind, payload, status, attempts, last_error, version, step, confirmed_at from outbox where conversation_id = $1 order by version, step', [id]),
      db.query('select model, masked_prompt, ok, ms, at from llm_calls where conversation_id = $1 order by id', [id]),
    ]);
    return {
      conversation: {
        id: c.id, awb: c.awb, channel: c.channel, state: c.state, language: c.language, outcome: c.outcome,
        handled_by: c.handled_by, needs_attention: c.needs_attention, reminded_at: c.reminded_at,
        reminder_due_at: c.reminder_due_at, created_at: c.created_at, resolved_at: c.resolved_at,
      },
      shipment: {
        ndr_id: s.ndr_id, brand: s.brand, reason_code: s.reason_code, courier_remark: s.courier_remark, attempt_no: s.attempt_no,
        attempted_at: s.attempted_at, payment_mode: s.payment_mode, cod_amount: s.cod_amount, items: s.items, address: s.address,
        customer: { name: s.customer.name, phone: maskPhone(s.customer.phone) },
      },
      messages: messages.rows, timeline: timeline.rows, writes: writes.rows, model_calls: model.rows,
    };
  }

  async function metrics(filters) {
    const w = where(filters);
    const [{ rows: [m] }, { rows: [u] }] = await Promise.all([
      db.query(
        `select count(*) filter (where c.first_message_at is not null)::int as contacted,
                count(*) filter (where ${REPLIED})::int as replied,
                count(*) filter (where c.resolved_at is not null)::int as resolved,
                count(*) filter (where ${RESCUED})::int as rescued,
                count(*) filter (where ${STATUS.returned})::int as returned,
                count(*) filter (where ${STATUS.opted_out})::int as opted_out,
                count(*) filter (where ${STATUS.attention})::int as needs_attention,
                count(*) filter (where ${STATUS.no_reply})::int as no_reply,
                count(*) filter (where ${STATUS.human})::int as with_human,
                percentile_cont(0.5) within group (order by extract(epoch from c.resolved_at - c.first_message_at))
                  filter (where c.resolved_at is not null)::float as median_resolve_s,
                percentile_cont(0.5) within group (order by extract(epoch from c.first_message_at - s.attempted_at))
                  filter (where c.first_message_at is not null)::float as median_contact_s,
                count(*) filter (where c.first_message_at - s.attempted_at <= interval '30 minutes')::int as contacted_in_30m,
                greatest(1, extract(epoch from now() - min(c.created_at)) / 86400)::float as days
         ${FROM} where ${w.sql}`, w.params),
      db.query(
        `select coalesce(sum(l.tokens_in),0)::int as tokens_in, coalesce(sum(l.tokens_out),0)::int as tokens_out, count(l.id)::int as calls,
                (select count(*)::int from messages m join conversations c on c.id = m.conversation_id
                   join shipments s on s.tenant_id = c.tenant_id and s.awb = c.awb where m.role <> 'customer' and ${w.sql}) as messages
         ${FROM} join llm_calls l on l.conversation_id = c.id where ${w.sql}`, w.params),
    ]);
    const cost = costInr({ tokensIn: u.tokens_in, tokensOut: u.tokens_out, messages: u.messages, days: m.days });
    const share = (a, b) => (b ? a / b : null);
    return {
      ...m,
      rescued_of_contacted: share(m.rescued, m.contacted),
      rescued_of_replied: share(m.rescued, m.replied),
      cost_inr: cost,
      cost_per_rescue_inr: share(cost.model + cost.channel, m.rescued),
      model_calls: u.calls,
      assumptions: COSTS,
    };
  }

  async function options() {
    const { rows } = await db.query('select distinct brand from shipments order by brand');
    return { brands: rows.map((r) => r.brand) };
  }

  /** Is the feed being read, and is anything stuck? */
  async function health(tenantId) {
    const { rows: [t] } = await db.query('select sync_page, synced_at from tenants where id = $1', [tenantId]);
    const { rows: [o] } = await db.query(`select count(*)::int as open_writes from outbox where status in ('pending','sending','unknown')`);
    return { sync_page: t?.sync_page ?? null, synced_at: t?.synced_at ?? null, ...o };
  }

  return { list, detail, metrics, options, health };
}
