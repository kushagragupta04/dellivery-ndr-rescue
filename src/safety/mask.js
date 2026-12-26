import { parseAddress } from '../agent/address.js';
import { hasOtherDigits } from '../agent/schedule.js';
import { normalise } from '../agent/text.js';
import { redact } from './log.js';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Prepares one customer message for a third-party model: no phone, email, name,
 * AWB, address or pincode survives. Works on what we know about this shipment
 * plus patterns, and errs towards hiding too much.
 */
export function maskForModel(raw, shipment = {}) {
  let text = normalise(raw);
  const { line1, landmark } = parseAddress(text);
  const known = [
    [line1, '[address]'], [landmark, '[landmark]'],
    [shipment.address?.line1, '[address]'], [shipment.address?.city, '[city]'],
    [shipment.awb, '[awb]'], [shipment.customer?.name, '[name]'],
    ...String(shipment.customer?.name ?? '').split(/\s+/).filter((w) => w.length > 2).map((w) => [w, '[name]']),
  ];
  for (const [value, tag] of known) {
    if (value) text = text.replace(new RegExp(escape(String(value)), 'giu'), tag);
  }
  text = redact(text);
  // Any run of four or more digits, spaced or not, is a number we do not need.
  return text.replace(/\d(?:[ -]?\d){3,}/g, '[number]');
}

/**
 * True when a message may hold an address. Those are read by our own code and
 * never sent out. Any number that is not a time, date or phone counts as one.
 */
export function mayHoldAddress(text, asked) {
  if (['address', 'line1', 'landmark', 'pincode'].includes(asked)) return true;
  const a = parseAddress(text);
  return Boolean(a.pincode || a.badPincode || a.line1 || a.landmark) || hasOtherDigits(redact(normalise(text)));
}
