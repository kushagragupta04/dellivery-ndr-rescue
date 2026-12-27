export const REASON = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', CUSTOMER_REFUSED: 'Refused',
  COD_NOT_READY: 'Cash not ready', FUTURE_DELIVERY_REQUESTED: 'Asked for later',
};
export const LANGUAGE = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' };
export const SOURCE = { web: 'Customers', demo: 'Demo chats', eval: 'Test hooks' };
export const STATUS = {
  attention: 'Needs attention', no_reply: 'No reply', human: 'With a person', waiting: 'Waiting for customer', recording: 'Recording in TMS',
  rescued: 'Rescued', returned: 'Return confirmed', opted_out: 'Opted out', closed: 'Closed',
};

/** One label and colour for a conversation, most urgent first. */
export function statusOf(c) {
  if (c.needs_attention?.startsWith('No reply')) return ['No reply', 'plain'];
  if (c.needs_attention) return ['Needs attention', 'warn'];
  if (c.handled_by === 'human') return ['With a person', 'info'];
  if (c.state === 'writing') return ['Recording', 'info'];
  if (c.outcome === 'opt_out') return ['Opted out', 'mute'];
  if (c.rescued) return ['Rescued', 'good'];
  if (c.outcome === 'rto') return ['Return confirmed', 'mute'];
  if (c.state === 'closed') return ['Closed', 'mute'];
  return [c.reminded_at ? 'Reminded' : 'Waiting', 'plain'];
}

const KIND = { reattempt: 'New delivery', address: 'Address update', 'payment-mode': 'Online payment', rto: 'Return', 'opt-out': 'Opt-out' };
export const kindOf = (k) => KIND[k] ?? k;
const words = (s) => String(s ?? '').replaceAll('_', ' ').replaceAll('+', ' + ');

/** A timeline event in plain words. */
export function eventText({ type, detail: d }) {
  const attempt = d.attempt > 1 ? ` (try ${d.attempt})` : '';
  const why = [d.http || null, d.error].filter(Boolean).join(' ');
  switch (type) {
    case 'conversation_started': return `Chat started: ${REASON[d.reason] ?? d.reason}`;
    case 'bot_message': return d.templates?.includes('reminder') ? 'Bot sent the one reminder' : `Bot replied (${words(d.templates?.join(', '))})`;
    case 'customer_message': {
      if (d.answeredBy === 'human') return 'Customer wrote; a person is handling this chat';
      const understood = Object.keys(d.understood ?? {}).join(', ');
      return `Customer wrote; read as: ${understood || 'nothing definite'}${d.readBy === 'model' ? ' (by the AI model)' : ''}`;
    }
    case 'outcome_confirmed': return `Confirmed: ${words(d.outcome)}${d.by ? `, by ${d.by}` : ', by the customer'}`;
    case 'write_queued': return `${kindOf(d.kind)} saved, ready to send to the TMS`;
    case 'write_confirmed': return `${kindOf(d.kind)} recorded in the TMS${attempt}${d.proof ? ', proved by reading it back' : ''}`;
    case 'write_unknown': return `${kindOf(d.kind)}: no clear answer from the TMS${attempt}, resending with the same key`;
    case 'write_rate_limited': return `${kindOf(d.kind)}: TMS asked us to slow down`;
    case 'write_rejected': return `${kindOf(d.kind)} refused by the TMS: ${why}`;
    case 'handed_to_ops': return `Handed to the desk: ${d.reason}`;
    case 'human_took_over': return `${d.by} took over`;
    case 'human_released': return `${d.by} gave the chat back to the bot`;
    case 'human_message': return `${d.by} sent a message`;
    case 'closed_by_ops': return `${d.by} closed the chat`;
    case 'blocked_opted_out': return 'No message sent: this customer has opted out';
    default: return `${words(type)}${d.kind ? `: ${kindOf(d.kind)}` : ''}${why ? ` (${why})` : ''}`;
  }
}

const ist = (options) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options });
const TIME = ist({ hour: 'numeric', minute: '2-digit' });
const STAMP = ist({ day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const time = (at) => TIME.format(new Date(at));
export const stamp = (at) => (at ? STAMP.format(new Date(at)) : 'Not yet');
export const count = (n) => new Intl.NumberFormat('en-IN').format(n ?? 0);
export const percent = (x) => (x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(x < 0.1 && x > 0 ? 1 : 0)}%`);
export const rupees = (x) => (x === null || x === undefined ? 'n/a' : `₹${x.toFixed(2)}`);
export function duration(s) {
  if (s === null || s === undefined) return 'n/a';
  if (s < 1) return 'under 1 sec';
  if (s < 90) return `${Math.round(s)} sec`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return s < 172800 ? `${(s / 3600).toFixed(1)} h` : `${(s / 86400).toFixed(1)} days`;
}
/** Today and the next three days in India, without Sundays. */
export function bookableDays() {
  const day = ist({ weekday: 'short', day: 'numeric', month: 'short' });
  return [0, 1, 2, 3].map((n) => new Date(Date.now() + n * 86400000)).map((d) => ({
    value: new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 10), label: day.format(d),
  })).filter((d) => !d.label.startsWith('Sun'));
}
