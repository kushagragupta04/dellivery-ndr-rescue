import { cityFor, mergeLine, parseAddress } from './address.js';
import { bookingProblem, defaultBooking, nearestBooking, resolveDay } from './dates.js';

const NEEDS = { line1: /house number/i, landmark: /landmark/i, pincode: /pincode/i };
/** Which part of the address the courier said was wrong or missing. */
export const addressGap = (remark) => Object.keys(NEEDS).find((k) => NEEDS[k].test(remark ?? '')) ?? null;

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const addressText = (a) => [a.line1, a.landmark, a.city, a.pincode].filter(Boolean).join(', ');

/** The first message, and what a plain "yes" to it would mean. */
export function openConversation(shipment, policy) {
  const reason = shipment.reason_code;
  if (reason === 'COD_NOT_READY') {
    return policy.allow.prepaid
      ? { key: 'open_COD_NOT_READY', state: 'awaiting_yes', draft: { pending: { prepaid: true } } }
      : { key: 'open_COD_NOT_READY_cash', state: 'collecting', draft: { asked: 'day' } };
  }
  if (reason === 'ADDRESS_ISSUE') {
    const gap = addressGap(shipment.courier_remark);
    return { key: gap ? `open_ADDRESS_ISSUE_${gap}` : 'open_ADDRESS_ISSUE', state: 'collecting', draft: { asked: 'address' } };
  }
  if (reason === 'CUSTOMER_REFUSED') return { key: 'open_CUSTOMER_REFUSED', state: 'collecting', draft: { asked: 'still_want' } };
  return { key: `open_${reason}`, state: 'collecting', draft: { asked: 'day' } };
}

/** The read-back for a pending decision: everything that will be written, in one sentence. */
const readBack = (pending) => ['confirm', { pending }];

/** The TMS writes for a confirmed decision. The address goes first, so a new booking uses it. */
export function writesFor(pending, shipment) {
  if (pending.rto) {
    const reason = /not ordered/i.test(shipment.courier_remark ?? '') ? 'Customer says not ordered' : 'Customer refused';
    return [{ kind: 'rto', payload: { reason } }];
  }
  return [
    pending.address && { kind: 'address', payload: pending.address },
    pending.prepaid && { kind: 'payment-mode', payload: { mode: 'prepaid' } },
    pending.reattempt && { kind: 'reattempt', payload: pending.reattempt },
  ].filter(Boolean);
}

/**
 * Decides what one customer message means for this delivery.
 * It reads and returns plain data: no database, no TMS write, no model. The only
 * lookup is `isServiceable(pincode)`, passed in by the caller.
 */
export async function decide({ conversation, shipment, policy, text, reading: r, now, isServiceable }) {
  const d = structuredClone(conversation.draft);
  const before = d.pending ?? null;
  const go = (state, replies, extra = {}) => ({ state, draft: d, replies, ...extra });
  const propose = (pending, ...first) => {
    d.pending = pending;
    d.asked = null;
    d.confused = 0;
    return go('awaiting_yes', [...first, readBack(pending)]);
  };
  const ask = (asked, ...replies) => {
    d.pending = null;
    d.asked = asked;
    return go('collecting', replies);
  };
  const handOver = (reason, key = 'handover') => {
    d.pending = null;
    return go('handed_over', [[key]], { attention: reason });
  };

  if (r.stop) return go('closed', [['opt_out']], { outcome: 'opt_out', writes: [{ kind: 'opt-out', payload: {} }] });
  if (r.wrongPerson) return go('closed', [['wrong_person']], { outcome: 'wrong_person', attention: 'Wrong number' });
  if (r.human) return handOver('Customer asked for a person');

  // --- What the message asks for ------------------------------------------
  const parsed = parseAddress(text);
  const expectsAddress = ['address', 'line1', 'landmark', 'pincode'].includes(d.asked);
  // While an address is being read back, "no, flat 303" corrects it.
  const correctsAddress = Boolean((before?.address || (d.asked === 'change' && d.address)) && !r.yes);
  const hasAddress = parsed.pincode || parsed.badPincode || parsed.landmark || (parsed.line1 && (r.address || expectsAddress || correctsAddress));
  const isPlain = !r.yes && !r.no && !r.day && !r.slot && !r.discount && !r.cancel && !r.abusive && !r.offTopic;
  const answersPart = isPlain && parsed.leftover && ['line1', 'landmark'].includes(d.asked);
  const wantsAddress = Boolean(hasAddress || answersPart || (r.address && !r.yes));
  const wantsVisit = Boolean(r.day || r.slot);
  const wantsReturn = r.cancel && !(r.day && r.slot);
  const wantsAnything = wantsAddress || wantsVisit || wantsReturn || r.prepaid;

  if (conversation.state === 'closed' && !wantsAnything) {
    const silent = r.abusive || ['closed_politely', 'wrong_person'].includes(conversation.outcome);
    return go('closed', silent ? [] : [['thanks']]);
  }
  // The live TMS lets a re-attempt undo a confirmed return, so a person decides.
  if (conversation.outcome === 'rto' && wantsAnything) return handOver('Customer changed their mind after the return was confirmed');

  if (r.received && !wantsVisit) return go('closed', [['received']], { outcome: 'says_received', attention: 'Customer says the parcel was already received' });
  // "Yes, return it" answers our question; it is not a second request.
  if (wantsReturn && before?.rto && r.yes) return commit(before);
  if (wantsReturn) return policy.allow.rto ? propose({ rto: true }) : handOver('Customer wants to cancel; this brand does not allow it in chat');
  if (r.discount) return ask('visit_or_return', ['no_promise']);

  if (wantsAddress && !policy.allow.address) return handOver('Address change; this brand does not allow it in chat');
  if (wantsVisit && !policy.allow.reattempt) return handOver('New delivery day; this brand does not allow it in chat');

  const next = before && !before.rto ? { ...before } : {};
  const notes = [];

  if (wantsAddress) {
    const a = { ...d.address };
    if (parsed.line1) a.line1 = mergeLine(a.line1, parsed.line1);
    if (parsed.landmark) a.landmark = parsed.landmark;
    if (answersPart) a[d.asked] = parsed.leftover;
    if (parsed.pincode) a.pincode = parsed.pincode;
    d.address = a;
    if (parsed.badPincode) return ask('pincode', ['bad_pincode', { pincode: parsed.badPincode }]);

    const gap = addressGap(shipment.courier_remark);
    const line1 = a.line1 ?? (gap === 'line1' ? null : shipment.address.line1);
    const pincode = a.pincode ?? (gap === 'pincode' || a.line1 ? null : shipment.address.pincode);
    if (!line1) return ask('line1', ['ask_line1']);
    if (!pincode) return ask('pincode', ['ask_pincode']);
    if (a.pincode && (await isServiceable(a.pincode)) === false) {
      d.address = { ...a, pincode: undefined };
      d.unserved = (d.unserved ?? 0) + 1;
      return d.unserved > 1 ? handOver('No serviceable pincode') : ask('pincode', ['unserviceable', { pincode: a.pincode }]);
    }
    if (!a.landmark && !d.askedLandmark) {
      d.askedLandmark = true;
      return ask('landmark', ['ask_landmark']);
    }
    next.address = { line1, landmark: a.landmark ?? '', city: cityFor(pincode, shipment.address.city), pincode };
  }

  if (r.prepaid) {
    if (policy.allow.prepaid) next.prepaid = true;
    else notes.push(['prepaid_not_allowed']);
  }

  if (wantsVisit) {
    if (r.day) d.date = resolveDay(r.day, now);
    if (r.slot) d.slot = r.slot;
    if (!d.date) return ask('day', ...notes, ['ask_day']);
    const problem = bookingProblem(d.date, d.slot, now);
    if (problem) {
      const nearest = nearestBooking(d.date, d.slot ?? 'evening', now);
      if (!nearest) return handOver('No bookable slot');
      notes.push([`problem_${problem}`]);
      d.date = nearest.date;
    }
    if (!d.slot) return ask('slot', ...notes, ['ask_slot', { date: d.date }]);
    next.reattempt = { date: d.date, slot: d.slot };
    // Naming a day instead of answering our online-payment offer turns the offer down.
    if (!r.prepaid && !d.choseOnline) delete next.prepaid;
  }
  if (r.prepaid) d.choseOnline = true;

  if (wantsAnything && Object.keys(next).length) {
    if (r.yes && same(next, before) && !notes.length) return commit(before);
    return propose(next, ...notes);
  }
  if (notes.length) return ask('day', ...notes, ['ask_day']);

  // --- A bare yes, no, or something else ----------------------------------
  function commit(pending) {
    const outcome = Object.keys(pending).join('+');
    d.pending = pending;
    return go('writing', [], { outcome, writes: writesFor(pending, shipment) });
  }

  if (r.yes) {
    if (before) return commit(before);
    if (d.asked === 'still_want') return ask('day', ['ask_day']);
    if (d.asked === 'slot' && d.date) return propose({ reattempt: nearestBooking(d.date, 'evening', now) });
    if (expectsAddress) return ask(d.asked, [d.asked === 'address' ? 'ask_line1' : `ask_${d.asked}`]);
    const booking = defaultBooking(now);
    Object.assign(d, booking);
    return propose({ reattempt: booking });
  }
  if (r.abusive) return go('closed', [['abuse']], { outcome: 'closed_politely' });
  if (r.no) {
    if (d.asked === 'still_want') return policy.allow.rto ? propose({ rto: true }) : handOver('Customer refused the order');
    if (d.asked === 'landmark' && d.address) {
      // "No landmark" is an answer: go on without one.
      return decide({ conversation: { ...conversation, draft: { ...d, asked: null } }, shipment, policy, text: 'address', reading: { address: true }, now, isServiceable });
    }
    if (before) return before.rto || before.prepaid ? ask('day', ['ask_day']) : ask('change', ['what_to_change']);
    return ask('day', ['ask_day']);
  }

  d.confused = (d.confused ?? 0) + 1;
  if (d.confused > 3) return handOver('The bot did not understand');
  const lead = r.offTopic || !before ? ['off_topic'] : ['clarify_yes'];
  if (before) return go('awaiting_yes', [lead, readBack(before)]);
  const again = { still_want: 'still_want', slot: 'ask_slot', line1: 'ask_line1', address: 'ask_line1', landmark: 'ask_landmark', pincode: 'ask_pincode' }[d.asked] ?? 'ask_day';
  return go('collecting', [lead, again === 'ask_slot' ? [again, { date: d.date }] : [again]]);
}

/** Turns a reply into its template key and the values that template needs. */
export function replyParams([key, params = {}], { shipment, contact, tone, renderPart }) {
  const base = { brand: shipment.brand, item: shipment.items?.[0]?.name ?? 'order', contact, tone, ...params };
  if (!params.pending) return base;
  const p = params.pending;
  const parts = [
    p.rto && renderPart('part_rto', base),
    p.address && renderPart('part_address', { ...base, address: addressText(p.address) }),
    p.prepaid && renderPart('part_prepaid', base),
    p.reattempt && renderPart('part_reattempt', { ...base, ...p.reattempt }),
  ].filter(Boolean);
  return { ...base, parts };
}
