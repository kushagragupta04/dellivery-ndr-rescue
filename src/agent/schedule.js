import { any, starts, words } from './text.js';

// Finds the day and time slot a customer asks for.
const PAST = any(words('tha|thi|the|gaya|gayi|aaya|was|were|missed|था|थी|थे|गया|आया|आए'), starts('இருந்தேன்|வந்தார்|எடுக்கவில்லை'));
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2, teen: 3, char: 4, paanch: 5, एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, இரண்டு: 2, மூன்று: 3, நான்கு: 4, ஐந்து: 5 };
const NUM = `(\\d{1,2}|${Object.keys(NUMBER_WORDS).join('|')})`;
const toNumber = (s) => NUMBER_WORDS[s.toLowerCase()] ?? Number(s);
const WEEKDAYS = [
  [words('sunday|sun|ravi[vw]aa?r|it[vw]aa?r|sande|रविवार|इतवार|संडे'), starts('ஞாயிறு|ஞாயிற்று')],
  [words('monday|mon|som[vw]aa?r|mande|सोमवार|मंडे'), starts('திங்கள்|திங்கட்')],
  [words('tuesday|tue|tues|mangal[vw]aa?r|मंगलवार|मंगल'), starts('செவ்வாய்')],
  [words('wednesday|wed|budh[vw]aa?r|बुधवार|बुध'), starts('புதன்')],
  [words('thursday|thu|thurs|guru[vw]aa?r|veer[vw]aa?r|brihaspati[vw]aa?r|jumm?eraat|गुरुवार|बृहस्पतिवार'), starts('வியாழன்|வியாழக்')],
  [words('friday|fri|shukra?[vw]aa?r|jumm?a|शुक्रवार'), starts('வெள்ளி')],
  [words('saturday|sat|shani[vw]aa?r|शनिवार'), starts('சனி')],
];
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december';
// The longer phrase comes first: "day after tomorrow" also contains "tomorrow".
const DAYS = [
  { find: words(`(?:in|after) ${NUM} days?|${NUM} (?:days? (?:later|from now)|din (?:baad|ke baad|mein)|दिन (?:बाद|के बाद|में))`), day: (m) => ({ offset: toNumber(m[1] ?? m[2]) }) },
  { find: starts(`${NUM} நாட்கள்? (?:கழித்து|பிறகு)`), day: (m) => ({ offset: toNumber(m[1]) }) },
  { find: words('day after(?: tomorrow| tmrw| tom)?|overmorrow|parson?|परसों|naalai marunaal|naalanniki'), day: () => ({ offset: 2 }) },
  { find: starts('நாளை ?மறுநாள்|நாளை மறுதினம்|நாளான்னைக்கு|நாளன்னைக்கு|மறுநாள்'), day: () => ({ offset: 2 }) },
  { find: words('tomorrow|tomorow|tommorow|tommorrow|tmrw|tmr|tmw|2mrw|2moro|kal|kl|कल|naa?lai|naa?lai(?:k|kk)u'), day: () => ({ offset: 1 }) },
  { find: starts('நாளை'), day: () => ({ offset: 1 }) },
  { find: words('today|tonight|asap|as soon as possible|urgent(?:ly)?|right away|immediately|jaldi|turant|aaj|आज|जल्दी|तुरंत|innaikku|innaiku'), day: () => ({ offset: 0 }) },
  { find: starts('இன்று|இன்னைக்கு|இன்றைக்கு|சீக்கிர|உடனே'), day: () => ({ offset: 0 }) },
  ...WEEKDAYS.flatMap((forms, weekday) => forms.map((find) => ({ find, day: () => ({ weekday }) }))),
  { find: words(`(\\d{1,2})(?:(?:st|nd|rd|th)(?! (?:cross|main|floor|street|lane|block|phase|stage|sector|road|avenue|gali))|(?:th|st|nd|rd)? (?:${MONTHS})|/12|/1|/01|-12|-01| तारीख| (?:taa?ree?kh?|tarikh))`), day: (m) => ({ dayOfMonth: Number(m[1]) }) },
];
const NEGATED_AFTER = any(words('^(?:ko |को )?(?:nahi|nahin|nhi|mat|नहीं|मत)'), /^\S* ?(?:வேண்டாம்|இல்லை|முடியாது)/u);
const NEGATED_BEFORE = /(?:not|except|instead of|other than)(?: on)? $|(?:don'?t|do not|can'?t|cannot|can not|won'?t) (?:come|stop by|deliver|send|bring|visit|make it|do|take|receive|collect|accept)(?: \S+){0,3} $/i;
// "I will not be home tomorrow" names a day to avoid.
const AWAY = any(
  words("(?:won'?t|will not|wont|can'?t|cannot|not going to) be|not (?:be )?(?:at )?(?:home|available|free|there|around|in town)|nobody|no ?one|busy|travell?ing|out of (?:town|station)|away|on leave"),
  words('(?:nahi|nahin|nhi) (?:hoga|hogi|honge|hunga|hungi|hoon|rahunga|rahungi|rahenge|rahega|milunga|milungi|milega|hai)|baa?har (?:hoon|hu|rahunga|rahungi|jaa? raha|jaa? rahi)'),
  words('नहीं (?:होगा|होगी|होंगे|रहूँगा|रहूंगा|रहूँगी|रहूंगी|रहेगा|रहेंगे|मिलूँगा|मिलूंगा|मिलेगा|हूँ|हूं)|बाहर (?:हूँ|हूं|रहूँगा|रहूंगा)'),
  starts('இருக்க மாட்ட|இருக்கமாட்ட|வீட்டில் இல்லை|ஊரில் இல்லை|யாரும் இல்லை'),
);
// A new clause starts at punctuation, "but", or a request that follows ("... so come on Friday").
const CLAUSES = /[,.;।!?]| but | lekin | magar | लेकिन | मगर | ஆனால் | so (?=\S)| isliye | इसलिए |(?<=\S) (?=(?:please |plz |pls )?(?:come|deliver|send it|bring it) (?:on|by|in|at|after|day|tom|mon|tue|wed|thu|fri|sat|next))/iu;

/** The day the customer wants. Skips days in the past tense and days they rule out. */
export function findDay(text) {
  const found = [];
  for (const clause of text.split(CLAUSES)) {
    if (AWAY(clause)) continue;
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
// "tomorrow 11", "after 6": a number that can only be an hour.
const BARE_HOUR = /(?<![\p{L}\p{M}])(?:after|before|by|around|at|till|tomorrow|today|kal|aaj|parso|कल|आज|परसों) (\d{1,2})(?![\d/-]|(?:st|nd|rd|th)| ?(?:days?|din|दिन|jan|dec|jan|tarikh|तारीख))/iu;
const SOON = words('asap|as soon as possible|urgent(?:ly)?|right away|immediately');
// "subah nahi, shaam ko" and "not morning, evening": the first slot is ruled out.
const SLOT_NAMES = 'morning|afternoon|evening|night|subah|dopahar|shaa?m|raat|सुबह|दोपहर|शाम|रात|காலை|மதியம்|மாலை|இரவு';
const NOT_THIS_SLOT = new RegExp(`(?<![\\p{L}\\p{M}])(?:not (?:in the )?(?:${SLOT_NAMES})|(?:${SLOT_NAMES}) (?:ko |mein |को |में )?(?:nahi|nahin|nhi|mat|नहीं|मत|வேண்டாம்|இல்லை|முடியாது))(?![\\p{L}\\p{M}])`, 'giu');
const SLOT_WORDS = [
  ['morning', any(words('(?:before|by) (?:noon|lunch|12)|first half|mornings?|mornin|mrng|morng|subah|subeh|savere|सुबह|सवेरे|kaalai|kalai'), starts('காலை|kaa?lai(?:la|yil)'))],
  ['afternoon', any(words('(?:after|post) ?(?:noon|lunch)|second half|afternoons?|aftrnoon|afternon|noon|lunch(?: ?time)?|dopahar|dupahar|दोपहर|madhiyam|mathiyam'), starts('மதிய|பிற்பகல்'))],
  ['evening', any(words('evenings?|evning|evng|evenin|eve|tonight|night|shaa?m|raat|शाम|रात|maalai|malai|saa?ya(?:ngalam|ntharam|nthiram)'), starts('maa?lai(?:la|yil)|மாலை|சாயங்கால|சாயந்திர|சாயந்தர|இரவு'))],
];
export function findSlot(raw) {
  const text = raw.replace(/good (?:morning|afternoon|evening|night)/gi, '').replace(NOT_THIS_SLOT, ' ');
  for (const [slot, test] of SLOT_WORDS) if (test(text)) return slot;
  if (SOON.test(text)) return 'evening'; // the last slot of today; if that has gone, the same slot next day
  const m = CLOCK.exec(text) ?? BARE_HOUR.exec(text);
  if (!m) return null;
  let hour = Number(m[1]);
  if (hour > 23) return null;
  if (/^p/i.test(m[2]) && hour < 12) hour += 12;
  if (!/^[ap]/i.test(m[2] ?? '') && hour < 8) hour += 12; // "5 baje" means 5 pm
  if (hour < 12) return 'morning';
  return hour < 16 ? 'afternoon' : 'evening';
}

/** Digits that are not a clock time or a date, so they may be a house number. */
export const hasOtherDigits = (text) => /\d/.test([CLOCK, ...DAYS.map((d) => d.find)].reduce((t, find) => t.replace(find, ' '), text));

/** True when a phrase is only about timing ("after 6 pm", "in 2 days"), even if it holds a digit. */
export function isOnlySchedule(phrase) {
  const rest = [CLOCK, BARE_HOUR, ...DAYS.map((d) => d.find)].reduce((t, find) => t.replace(find, ' '), phrase);
  return !/\d/.test(rest) && Boolean(findDay(phrase) || findSlot(phrase));
}
