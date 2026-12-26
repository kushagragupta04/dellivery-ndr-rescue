const lower = (v) => String(v ?? '').trim().toLowerCase();

/**
 * Does the shipment, as read from the TMS, already show what this write asked for?
 * Returns true only on a positive match; anything unclear is false, so an
 * unproven write goes to a human instead of being called done.
 */
export function shipmentShows(kind, payload, s) {
  if (!s) return false;
  if (kind === 'reattempt') {
    return s.next_attempt?.date === payload.date && lower(s.next_attempt?.slot) === payload.slot;
  }
  if (kind === 'address') {
    const a = s.address;
    return !!a && lower(a.line1) === lower(payload.line1) && String(a.pincode) === String(payload.pincode);
  }
  // The TMS answers PREPAID_PENDING until the customer pays.
  if (kind === 'payment-mode') return lower(s.payment_mode).startsWith(lower(payload.mode));
  if (kind === 'rto') return lower(s.status).startsWith('rto');
  if (kind === 'opt-out') return s.opted_out === true;
  return false;
}

/** Final states in which a delivery change no longer makes sense. */
export function isFinished(shipment) {
  const status = lower(shipment?.status);
  return status === 'delivered' || status.startsWith('rto');
}
