import { findDay, findSlot, isOnlySchedule } from './schedule.js';
import { normalise, starts } from './text.js';

// Addresses are parsed here and nowhere else: they must never reach a model.
const PIN_LABEL = '(?:pin ?code|pin(?: ?no)?|पिन ?कोड|पिन|பின் ?கோடு|பின்)';
const FILLER = /(?<![\p{L}\p{M}])(?:sorry|it|its|it's|is|was|the|my|new|full|correct|right|wrong|actual|address|and|please|pin|pincode|code|no|hai|hain|kar|do|kardo|dena|dijiye|bhej|bhejo|deliver|there|mera|sahi|galat|pata|maaf|kijiye|karo|yes|haan|ok|माफ़|माफ|कीजिए|है|पता|गलत|सही|मेरा|और|हाँ|மன்னிக்கவும்|முகவரி|தவறு|சரி|என்|ஆம்)(?![\p{L}\p{M}])/giu;
const PREFIX = /^(?:(?:no|nope|nahi|nahin|नहीं|இல்லை|wait|sorry|actually|oh|ok|yes|haan|हाँ|please|update|change|it should be|it is|it's|its|here is|the|my|new|full|correct|mera|sahi hai|sahi|pura|सही है|मेरा|सही|पूरा|புதிய|சரியான|என்) )*(?:address|pata|पता|முகவரி)?(?: (?:is|hai|है))? ?[:\-–]? ?/iu;
const BEFORE = /(?<![\p{L}\p{M}])(?:near(?: to)?|landmark(?: is)?|opposite|opp\.?|behind|beside|next to|लैंडमार्क|லேண்ட்மார்க்) ?[:\-]? ?/iu;
const AFTER = /[ ,]*(?:ke (?:paas|pass|samne|saamne|bagal(?: mein)?|piche|peeche)|के (?:पास|सामने|बगल में|पीछे)|அருகில்|பக்கத்தில்|எதிரில்|பின்னால்)(?: (?:hai|है))?$/iu;

const PHONE = /(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g;
/**
 * "It is flat 303" corrects only the unit: keep the building from the line we had.
 */
export function mergeLine(old, line) {
  const [unit, ...rest] = String(old ?? '').split(', ');
  const onlyUnit = /^(?:(?:flat|house|door|plot|room|unit|h\.?|makaan|ghar|फ्लैट|मकान|வீட்டு|எண்)(?: ?(?:no|number|num|नंबर|எண்)\.?)? ?)?#?\d[\w/-]*$/iu;
  return onlyUnit.test(line) && rest.length && /\d/.test(unit) ? [line, ...rest].join(', ') : line;
}
const tidy = (s) => s.replace(/\s+/g, ' ').replace(/^[\s,.:;\-–।]+|[\s,.:;\-–।]+$/gu, '');
const isOnlyFiller = (s) => !s.replace(FILLER, '').replace(/[^\p{L}\p{N}]/gu, '');

/** Pulls the pincode out. `bad` holds a number that was meant as a pincode but is not six digits. */
function takePincode(text) {
  const labelled = new RegExp(`(?<![\\p{L}\\p{M}])${PIN_LABEL}(?: (?:is|hai|है))? ?[:\\-]? ?((?:\\d[ -]?){3,9})`, 'iu').exec(text);
  const loose = /(?<![\d+])[1-9]\d{2} ?\d{3}(?!\d)/.exec(text)
    ?? /(?<![\d+])[1-9](?: \d){5}(?! ?\d)/.exec(text)
    ?? /(?<![\d+])\d{4,5}(?!\d)|(?<![\d+])\d{7}(?!\d)/.exec(text);
  const hit = labelled ?? loose;
  if (!hit) return { rest: text };
  const digits = (labelled ? hit[1] : hit[0]).replace(/\D/g, '');
  const rest = text.slice(0, hit.index) + ' , ' + text.slice(hit.index + hit[0].length);
  return /^[1-9]\d{5}$/.test(digits) ? { pincode: digits, rest } : { bad: digits, rest };
}

// "H. No. 23", "St. Marks Road": a full stop that does not end a sentence.
const SHORT_FORM = /(?:^|[^\p{L}])(?:no|h|d|dr|st|mr|mrs|smt|plot)$/iu;
// "Please make it ...", "Deliver to ...", "Now I stay at ...", "Naya address ...": the address starts after these.
const LEAD_IN = /^[^\d,]*?(?<![\p{L}\p{M}])(?:make it|(?:change|update|correct|send|deliver)(?: it| this| the address| my address)? to|(?:stay|live|staying|living|moved|shifted) (?:at|in|to)|(?:new|naya|nayi|sahi|correct|right|नया|सही) (?:address|pata|पता)(?: (?:is|hai|है))?) ?[:\-–]? ?/iu;

const COMPLAINT = starts('wrong|galat|incorrect|purana|गलत|पुराना|தவறான');

/** Drops an introduction such as "The address is wrong." when it holds no digits. */
function dropIntro(text) {
  let out = text;
  for (let m = /[.।:!?] /u.exec(out); m && !/\d/.test(out.slice(0, m.index)); m = /[.।:!?] /u.exec(out)) {
    const [before, after] = [out.slice(0, m.index), out.slice(m.index + 2)];
    if (!/\d/.test(after) || SHORT_FORM.test(before) || (/(?:^|[^\p{L}])flat$/iu.test(before) && /^\d/.test(after))) break;
    out = after;
  }
  return out.replace(LEAD_IN, '').replace(PREFIX, '');
}

// "ghar ka number 56 hai" is a sentence about the number, not the address line itself.
// Words that make a phrase an address even if it also names a day: "2nd Cross, Sunday Market".
const PLACE = starts('road|rd|street|lane|gali|nagar|colony|society|apartment|apt|flat|house|h\\.? ?no|door|tower|block|sector|phase|cross|main|floor|villa|residency|complex|market|shop|plot|marg|chowk|bazaa?r|enclave|makaan|ghar|गली|नगर|कॉलोनी|मकान|घर|फ्लैट|रोड|सेक्टर|தெரு|நகர்|சாலை|எண்');
const isTiming = (part) => isOnlySchedule(part) || (!PLACE.test(part) && Boolean(findDay(part) || findSlot(part)));
const NUMBER_SENTENCE = /^(?:(?:mera |my )?(?:ghar|makaan|house|flat|घर|मकान)(?: ka| का)?(?: (?:number|no|नंबर))) (?:is )?(\S+) (?:hai|है)$/iu;

export function parseAddress(raw) {
  const { pincode = null, bad = null, rest } = takePincode(normalise(raw).replace(PHONE, ' '));
  let landmark = null;
  const line = [];
  for (const piece of dropIntro(rest).split(/[,\n]/)) {
    let part = tidy(piece.trim().replace(LEAD_IN, ''));
    if (!part || isOnlyFiller(part) || (COMPLAINT.test(part) && !/\d/.test(part))) continue;
    const before = BEFORE.exec(part);
    if (AFTER.test(part)) {
      landmark = tidy(part.replace(AFTER, ''));
      part = '';
    } else if (before) {
      landmark = tidy(part.slice(before.index + before[0].length)) || landmark;
      part = tidy(part.slice(0, before.index));
    }
    // "tomorrow evening" sent along with an address is not part of it.
    if (part && !isTiming(part) && !isOnlyFiller(part)) line.push(part.replace(NUMBER_SENTENCE, '$1'));
  }
  const line1 = line.join(', ');
  return { line1: /\d/.test(line1) ? line1 : null, landmark: landmark || null, pincode, badPincode: bad, leftover: line1 || null };
}

// First two digits of a pincode, for the ten pilot cities. The TMS does not
// return a city, so this only catches a pincode from another pilot city.
const CITY_BY_PREFIX = { 11: 'Delhi', 22: 'Lucknow', 30: 'Jaipur', 40: 'Mumbai', 41: 'Pune', 50: 'Hyderabad', 56: 'Bengaluru', 60: 'Chennai', 64: 'Coimbatore', 80: 'Patna' };
export const cityFor = (pincode, fallback) => CITY_BY_PREFIX[String(pincode).slice(0, 2)] ?? fallback;
