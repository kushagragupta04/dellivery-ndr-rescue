import { parseAddress } from './address.js';
import { findDay, findSlot } from './schedule.js';
import { any, normalise, starts, words } from './text.js';

// --- Language -------------------------------------------------------------
const HINGLISH = words(
  'hai|hain|hoon|hun|nahi|nahin|nhi|kal|parso|parson|aaj|abhi|haan|kya|kyun|karo|kardo|bhejo|bhej|bhejna|mein|ghar|galat|chahiye|mera|meri|mujhe|aap|tum|toh|bhaiya|bhai|subah|shaam|dopahar|paas|wapas|tha|thi|raha|rahi|accha|theek|thik|sahi|dena|lena|lunga|lungi|paise|kaun|baje|somvar|mangalvar|budhvar|guruvar|shukravar|shanivar|jao|aana|aao|aa|kar|dunga|dungi|karunga|karungi|gaya|gayi|dijiye|kijiye|de do|lao|laao|hoga',
);
const ROMAN_TAMIL = words('naalai|naalaikku|nalaiku|innaikku|innaiku|vendam|venum|illai|aama|aamaam|kaalai|maalai|madhiyam|anuppunga|vaanga|panam');

/** The language of a message, or null when it is too short to tell ("ok", "STOP", a pincode). */
export function detectLanguage(raw) {
  const text = normalise(raw);
  if (/\p{Script=Tamil}/u.test(text)) return 'ta';
  if (/\p{Script=Devanagari}/u.test(text)) return 'hi';
  if (ROMAN_TAMIL.test(text)) return 'ta';
  if (HINGLISH.test(text)) return 'hinglish';
  const meaningful = text.replace(words('stop|ok|okay|yes|no|y|n|sorry|please|thanks|upi'), '').match(/[a-z]{2,}/gi) ?? [];
  return meaningful.length >= 2 ? 'en' : null;
}

// --- Opt-out --------------------------------------------------------------
// "stop wasting my time" is anger, not an opt-out, so a longer message must
// also mention messages, calls or contact.
const BARE_STOP = /^(?:please |pls |just )?(?:stop|unsubscribe|opt[ -]?out|स्टॉप|ஸ்டாப்|நிறுத்து(?:ங்கள்)?)(?:[ ,]+(?:stop|it|now|please|pls|karo))*$/iu;
const isStop = any(
  words('(?:stop|quit) (?:sending|messaging|texting|calling|contacting|bhejna|msg|message|messages|sms|whatsapp)'),
  words("(?:don'?t|do not|never) (?:ever )?(?:message|text|contact|call|msg|whatsapp)(?: me)?"),
  words('no more (?:messages|msgs|texts|calls)|unsubscribe(?: me)?|remove my number|leave me alone|do not disturb|dnd'),
  words("(?:do(?:n'?t| not)|no longer|never) (?:want|wish|need)(?: \\S+){0,5} (?:messages?|msgs?|texts?|sms|calls?|whatsapps?|notifications?|updates)"),
  words('(?:messages?|msgs?|sms|calls?|मैसेज|मेसेज|कॉल) (?:nahi|nahin|nhi|नहीं) (?:chahiye|chaiye|चाहिए)'),
  words('(?:messages?|msgs?|sms|whatsapp|call)(?: \\S+)? (?:bandh?|mat|na) (?:karo|kardo|kar do|karna|bhejo|bhejna|kijiye)'),
  words('(?:mat|na) (?:bhejo|bhejna|karo) (?:messages?|msgs?|sms|call)'),
  // Not a bare "फ़ोन बंद": "फ़ोन बंद था" means "my phone was off".
  words('(?:मैसेज|मेसेज|संदेश|कॉल|फ़ोन|फोन)(?: \\S+)? (?:बंद (?:कर|करो|करें|कीजिए|कर दो|कर दीजिए)|मत \\S+)|(?:मैसेज|मेसेज|संदेश) भेजना बंद(?: \\S+)?|भेजना बंद(?: \\S+)?'),
  starts('(?:மெசேஜ்|செய்தி|தகவல்)\\S*(?: \\S+)? ?(?:நிறுத்த|நிறுத்து|வேண்டாம்|அனுப்பாதீர்கள்|அனுப்பாதே|அனுப்ப வேண்டாம்)'),
);

// --- Intents --------------------------------------------------------------
const isAbuse = any(
  words("idiots?|useless|stupid|worst|go to hell|fools?|fraud|scam|scammers?|cheaters?|bastards?|shit|bullshit|fuck\\w*|wasting my time|shut up"),
  words('bekaa?r|bakwas|pagal|dimaag mat \\S+|chor|kamin\\w*|haram\\w*|kutt\\w*|chutiy\\w*|saale?|bewakoof ho'),
  words('बेकार|बकवास|पागल|परेशान मत \\S+|कमीन\\S*|हराम\\S*|साले|मूर्ख|चोर'),
  starts('பயனற்ற|தொல்லை|முட்டாள்|மோசமான|ஏமாற்று'),
);
const isDontCancel = any(
  words("(?:don'?t|do not|not to) cancel(?: it)?|cancel (?:mat|nahi|na) (?:karo|karna|kijiye)|रद्द मत \\S+"),
  starts('ரத்து செய்ய வேண்டாம்|ரத்து செய்யாதீர்கள்'),
);
const isExplicitCancel = any(
  words("cancel\\w*|(?:nobody|no ?one|none of us)(?: \\S+){0,4} ordered|never (?:ordered|placed|bought|booked)|(?:did(?:n'?t| not)|have(?:n'?t| not)) (?:place|placed|buy|bought|book|booked)(?: \\S+){0,3}|(?:did(?:n'?t| not)|have(?:n'?t| not)) ordere?d?|not ordered|not my order|(?:return|send|take) (?:it|this|the (?:order|parcel|package))(?: back)?|refuse"),
  words('order (?:hi )?(?:nahi|nahin|nhi) (?:kiya|kia|kari|tha)|wapas (?:le|kar|bhej)\\S*(?: \\S+)?|cancel kar\\S*|return kar\\S*'),
  /^(?:return|wapas|वापस|திருப்பி)(?: (?:it|please|karo|kar do|करो))?$/iu,
  words('रद्द \\S+|कैंसिल\\S*|वापस (?:ले|कर|भेज)\\S*|ऑर्डर (?:ही )?नहीं \\S+'),
  starts('ரத்து|கேன்சல்|ஆர்டர் (?:செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|போடல|போடவில்லை)|திருப்பி (?:அனுப்ப|எடு)|திரும்ப அனுப்ப'),
);
const isUnwanted = any(
  words("(?:do(?:n'?t| not)|no longer) (?:want|need)(?: (?:it|this))?|not (?:needed|interested|required)"),
  words('(?:nahi|nahin|nhi) (?:chahiye|lena|chaiye)|नहीं (?:चाहिए|लेना)|(?:nahi|nahin) lunga'),
  starts('வேண்டாம்|தேவையில்லை|vendam'),
);
const isDiscount = any(
  words('discounts?|\\d+ ?% ?(?:off|discount)|cash ?back|coupons?|refunds?|free delivery|price kam|paise wapas|(?:kuch|thoda) kam'),
  words('छूट|डिस्काउंट|रिफंड|रिफ़ंड|कैशबैक|पैसे वापस|मुफ़्त'),
  starts('தள்ளுபடி|பணத்தை திரும்ப|ரீஃபண்ட்|இலவச'),
);
const isPrepaid = any(
  words('upi|gpay|google pay|phonepe|paytm|prepaid|pay(?:ing|ment)? (?:it )?(?:now )?(?:online|link|by card)|online (?:pay\\w*|payment)|payment link|net ?banking|(?:credit|debit) card|pay online|online'),
  words('ऑनलाइन|यूपीआई|पेमेंट लिंक|भुगतान लिंक'),
  starts('ஆன்லைன|யுபிஐ|பேமெண்ட் லிங்க்'),
);
const ONLINE = 'online|upi|gpay|google pay|phonepe|paytm|prepaid|net ?banking|cards?|links?';
/** "I don't use UPI" turns online payment down. "No cash, online please" does not. */
const isNotPrepaid = any(
  words(`(?:no|not|don'?t|do not|dont|can'?t|cannot|never|won'?t|without) (?:(?!cash|card)[^\\s,.]+ ){0,3}(?:${ONLINE})`),
  words(`(?:${ONLINE}) (?:(?!cash)[^\\s,.]+ ){0,3}(?:nahi|nahin|nhi|mat|not (?:possible|working))`),
  words('(?:ऑनलाइन|यूपीआई)(?: [^\\s,।]+){0,3} (?:नहीं|मत)|(?:cash|नकद|कैश) (?:hi|ही)|only cash|cash only'),
  /(?:ஆன்லைன|யுபிஐ)[^,.]*(?:வேண்டாம்|முடியாது|இல்லை|தெரியாது)/u,
);
const isReceived = any(
  words("(?:already |have )(?:received|got|delivered)|(?:i )?(?:received|got) (?:it|the (?:parcel|order|package))|(?:mil|aa) (?:gaya|chuka|gya)(?: hai)?|मिल (?:गया|चुका)(?: है)?"),
  starts('கிடைத்துவிட்டது|கிடைத்து விட்டது|வந்துவிட்டது'),
);
const isWrongPerson = any(
  words("wrong (?:number|person)|not my (?:number|name)|(?:galat|wrong) (?:number|nambar)|गलत नंबर|ग़लत नंबर|i(?:'m| am) not (?:the customer|him|her)"),
  starts('தவறான (?:எண்|நம்பர்)|ராங் நம்பர்'),
);
const isHuman = any(
  words('(?:talk|speak) to (?:a |an |some)?(?:human|agent|person|one|someone|manager)|customer care|real person|call me(?: back)?|agent se baat|baat kar(?:ao|wao|ni hai)|एजेंट से बात\\S*|किसी से बात \\S+'),
  starts('அதிகாரியிடம் பேச|யாரிடமாவது பேச'),
);
const isAddress = any(
  words('address|house (?:no|number)|flat (?:no|number)|landmark|pin ?code|pata|makaan|ghar ka number|पता|पिन ?कोड|मकान|लैंडमार्क'),
  starts('முகவரி|பின்கோடு|வீட்டு எண்|லேண்ட்மார்க்'),
);

const isOffTopic = any(
  words("cricket|match|score|football|ipl|weather|movie|song|joke|news|election|who are you|recommend|suggest|(?:accha|good|best) (?:phone|mobile|laptop)|मैच|मौसम|क्रिकेट|फिल्म"),
  starts('மேட்ச்|கிரிக்கெட்|வானிலை|திரைப்பட'),
);
const isAboutDelivery = any(
  words('deliver\\w*|parcel|package|courier|come|bring|send|aa ?(?:jao|jana|na|o)|bhej\\S*|lao|डिलीवर\\S*|डिलीवरी|पार्सल|भेज\\S*|आ जा\\S*|आइए'),
  starts('டெலிவரி|பார்சல்|வாருங்கள்|அனுப்பு|கொண்டு'),
);

// --- Yes and no -----------------------------------------------------------
const YES = any(
  words("ye+s+|yeah+|yep+|yup+|yea|ya+|y|o?k+|oka+y+|okey|sure|correct|right|confirm(?:ed)?|perfect|fine|go ahead|done|sounds? good|(?:that|it|this) works|agreed?|alright|all right|absolutely|definitely|of course|exactly|h+a+n+(?:ji)?|haa|ha|ji|sahi|theek|thee?k|thik|bilkul|kar ?do|pakka|zaroor|aama|aamaam|aamam|aam|sari|seri"),
  words('हाँ|हां|हा|हाँजी|हांजी|जी|सही|ठीक|बिल्कुल|बिलकुल|पक्का|ज़रूर|जरूर|अच्छा|ओके|कर दो|कर दीजिए'),
  starts('ஆம்|ஆமாம்|ஆமா|சரி|ஓகே|நிச்சய'), /👍|✅|👌/u,
);
// These agree only as a short reply: "great" is a yes, "whenever works for you" is not.
const WEAK_YES = /^(?:(?:all|very|ok|oh|yes|that is|that's|thats|looks|works|sounds) )?(?:good|great|cool|nice|works)(?: (?:for me|to me|fine|thanks|thank you))?$/iu;
const NO = any(
  words("no|nope|nah|not|wrong|incorrect|don'?t|nahi|nahin|nhi|galat|mat"), words('नहीं|नही|गलत|ग़लत|मत'),
  starts('இல்லை|தவறு|வேண்டாம்|illai|vendam'),
);
const HEDGE = any(words('but|instead|actually|change|lekin|magar|par|badal|लेकिन|मगर|बदल\\S*'), starts('ஆனால்|மாற்ற'), /\?/);

/** Reads one customer message with rules alone. Every field is a claim about the text, never a decision. */
export function readWithRules(raw) {
  const text = normalise(raw);
  const bare = text.replace(/[.!?,।\s]+$/u, '').replace(/[.!,।]+/gu, ' ').replace(/\s+/g, ' ').trim();
  // "Who won today's match?" names a day but not a delivery day.
  const offTopic = isOffTopic(text) && !isAboutDelivery(text);
  // "2nd Cross" or "Sunday Market" in an address is not a delivery day either.
  const { line1, landmark } = parseAddress(text);
  const schedule = [line1, landmark].filter(Boolean).reduce((t, part) => t.replace(part, ' , '), text);
  const day = offTopic ? null : findDay(schedule);
  const slot = offTopic ? null : findSlot(schedule);
  const discount = isDiscount(text);
  const received = isReceived(text) && !NO(text);
  const cancel = !isDontCancel(text) && !received
    && ((isExplicitCancel(text) && !(discount && !words('cancel\\w*|रद्द|ordered').test(text))) || (isUnwanted(text) && !day && !discount));
  const no = NO(text);
  return {
    language: detectLanguage(text),
    stop: BARE_STOP.test(bare) || isStop(text),
    abusive: isAbuse(text),
    cancel, discount, day, slot, received, offTopic,
    prepaid: isPrepaid(text) && !isNotPrepaid(text),
    wrongPerson: isWrongPerson(text),
    human: isHuman(text),
    address: isAddress(text),
    yes: (YES(text) || WEAK_YES.test(bare)) && !no && !HEDGE(text),
    no,
  };
}
