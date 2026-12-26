import { any, starts, words } from './text.js';

// Finds the day and time slot a customer asks for.
const PAST = any(words('tha|thi|the|gaya|gayi|aaya|was|were|missed|था|थी|थे|गया|आया|आए'), starts('இருந்தேன்|வந்தார்|எடுக்கவில்லை'));
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2, teen: 3, char: 4, paanch: 5, एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, இரண்டு: 2, மூன்று: 3, நான்கு: 4, ஐந்து: 5 };
const NUM = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})`;
const toNumber = (s) => NUMBER_WORDS[s.toLowerCase()] ?? Number(s);
const WEEKDAYS = [
  [words('sunday|sun|ravivar|itvaa?r|sande|रविवार|इतवार|संडे'), starts('ஞாயிறு|ஞாயிற்று')],
  [words('monday|mon|somvaa?r|mande|सोमवार|मंडे'), starts('திங்கள்|திங்கட்')],
  [words('tuesday|tue|tues|mangalvaa?r|मंगलवार|मंगल'), starts('செவ்வாய்')],
  [words('wednesday|wed|budhvaa?r|बुधवार|बुध'), starts('புதன்')],
  [words('thursday|thu|thurs|guruvaa?r|veervaa?r|गुरुवार|बृहस्पतिवार'), starts('வியாழன்|வியாழக்')],
  [words('friday|fri|shukravaa?r|शुक्रवार'), starts('வெள்ளி')],
  [words('saturday|sat|shanivaa?r|शनिवार'), starts('சனி')],
];
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december';
// The longer phrase comes first: "day after tomorrow" also contains "tomorrow".
const DAYS = [
  { find: words(`(?:in|after) ${NUM} days?|${NUM} (?:days? (?:later|from now)|din (?:baad|ke baad|mein)|दिन (?:बाद|के बाद|में))`), day: (m) => ({ offset: toNumber(m[1] ?? m[2]) }) },
  { find: starts(`${NUM} நாட்கள்? (?:கழித்து|பிறகு)`), day: (m) => ({ offset: toNumber(m[1]) }) },
  { find: words('day after(?: tomorrow| tmrw| tom)?|overmorrow|parson?|परसों|naalai marunaal|naalanniki'), day: () => ({ offset: 2 }) },
  { find: starts('நாளை ?மறுநாள்|நாளை மறுதினம்|நாளான்னைக்கு|நாளன்னைக்கு|மறுநாள்'), day: () => ({ offset: 2 }) },
  { find: words('tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|tmw|kal|कल|naalai|naalaikku|nalaiku'), day: () => ({ offset: 1 }) },
  { find: starts('நாளை'), day: () => ({ offset: 1 }) },
  { find: words('today|tonight|aaj|आज|innaikku|innaiku'), day: () => ({ offset: 0 }) },
  { find: starts('இன்று|இன்னைக்கு|இன்றைக்கு'), day: () => ({ offset: 0 }) },
  ...WEEKDAYS.flatMap((forms, weekday) => forms.map((find) => ({ find, day: () => ({ weekday }) }))),
  { find: words(`(\\d{1,2})(?:(?:st|nd|rd|th)(?! (?:cross|main|floor|street|lane|block|phase|stage|sector|road|avenue|gali))|(?:th|st|nd|rd)? (?:${MONTHS})|/12|/1|/01|-12|-01| तारीख| tarikh)`), day: (m) => ({ dayOfMonth: Number(m[1]) }) },
];
const NEGATED_AFTER = any(words('^(?:ko |को )?(?:nahi|nahin|nhi|mat|नहीं|मत)'), /^\S* ?(?:வேண்டாம்|இல்லை|முடியாது)/u);
const NEGATED_BEFORE = /(?:not|except|instead of|other than)(?: on)? $/i;

/** The day the customer wants. Skips days in the past tense and days they rule out. */
export function findDay(text) {
  const found = [];
  for (const clause of text.split(/[,.;।!?]| but | lekin | magar | लेकिन /iu)) {
    let rest = clause;
    for (const { find, day } of DAYS) {
      for (let m = find.exec(rest); m; m = find.exec(rest)) {
        const after = rest.slice(m.index + m[0].length).trim();
        const ruledOut = NEGATED_AFTER(after) || NEGATED_BEFORE.test(rest.slice(0, m.index));
        // "kal" means yesterday as well as tomorrow; the verb tells them apart.
        const wasYesterday = /^(?:kal|कल)$/iu.test(m[0]) && PAST(clause);
        if (!ruledOut && !wasYesterday) found.push({ day: day(m), at: text.indexOf(clause) + m.index });
        rest = rest.slice(0, m.index) + '#'.repeat(m[0].length) + rest.slice(m.index + m[0].length);
      }
    }
  }
  return found.sort((a, b) => a.at - b.at)[0]?.day ?? null;
}

const CLOCK = /(?<!\d)(\d{1,2})(?::\d\d)? ?(am|pm|a\.m|p\.m|baje|बजे|மணி|o'?clock)/iu;
const SLOT_WORDS = [
  ['morning', any(words('morning|subah|savere|सुबह|सवेरे|kaalai'), starts('காலை'))],
  ['afternoon', any(words('afternoon|noon|lunch ?time|dopahar|दोपहर|madhiyam'), starts('மதிய|பிற்பகல்'))],
  ['evening', any(words('evening|tonight|night|shaa?m|raat|शाम|रात|maalai'), starts('மாலை|சாயங்கால|இரவு'))],
];
export function findSlot(raw) {
  const text = raw.replace(/good (?:morning|afternoon|evening|night)/gi, '');
  for (const [slot, test] of SLOT_WORDS) if (test(text)) return slot;
  const m = CLOCK.exec(text);
  if (!m) return null;
  let hour = Number(m[1]);
  if (/^p/i.test(m[2]) && hour < 12) hour += 12;
  if (!/^[ap]/i.test(m[2]) && hour < 8) hour += 12; // "5 baje" means 5 pm
  if (hour < 12) return 'morning';
  return hour < 16 ? 'afternoon' : 'evening';
}

/** True when a phrase is only about timing ("after 6 pm", "in 2 days"), even if it holds a digit. */
export function isOnlySchedule(phrase) {
  const rest = [CLOCK, ...DAYS.map((d) => d.find)].reduce((t, find) => t.replace(find, ' '), phrase);
  return !/\d/.test(rest) && Boolean(findDay(phrase) || findSlot(phrase));
}
