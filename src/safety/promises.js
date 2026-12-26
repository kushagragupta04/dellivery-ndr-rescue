import { any, normalise, starts, words } from '../agent/text.js';

// Refunds, discounts and free delivery cannot be promised by anyone. The bot
// only speaks from templates, so this guards the text people write: takeover
// replies, and the wording in brand files.
const PROMISE = any(
  words('refund\\w*|discount\\w*|cash ?back|coupons?|vouchers?|promo codes?|free (?:delivery|shipping|of cost)|compensat\\w*|money back|waive\\w*|paise wapas|muft'),
  /\d+ ?(?:%|percent|per cent)/i,
  /(?:₹|rs\.? ?|inr ?)\d+ (?:off|back)/i,
  words('छूट|डिस्काउंट|रिफंड|रिफ़ंड|कैशबैक|पैसे वापस|मुफ़्त|मुफ्त|फ्री डिलीवरी'),
  starts('தள்ளுபடி|பணத்தை திரும்ப|பணம் திரும்ப|ரீஃபண்ட்|கேஷ்பேக்|இலவச'),
);
const REFUSAL = any(
  words("cannot|can ?not|can'?t|unable|not able|do not|don'?t|no|nahi|nahin|नहीं"),
  starts('முடியாது|இல்லை'),
);

/** Finds a sentence that promises money or free delivery. "I cannot offer a discount" is allowed. */
export function findPromise(raw) {
  return normalise(raw).split(/[.!?।\n]+/u).find((s) => PROMISE(s) && !REFUSAL(s))?.trim() ?? null;
}
