import en from './en.js';
import hi from './hi.js';
import hinglish from './hinglish.js';
import ta from './ta.js';

export const TEMPLATES = { en, hi, hinglish, ta };
export const LANGUAGES = Object.keys(TEMPLATES);

const LOCALE = { en: 'en-IN', hinglish: 'en-IN', hi: 'hi-IN', ta: 'ta-IN' };
const formatDate = (date, language) =>
  new Intl.DateTimeFormat(LOCALE[language], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date));

/** The brand's sign-off, or an empty string. */
export const closing = (language, tone = 'neutral') => (TEMPLATES[language] ?? en).closing[tone];

/** Every word a customer reads from the bot comes from these files; no model writes to customers. */
export function render(key, language, params = {}) {
  const set = TEMPLATES[language] ?? en;
  const template = set[key];
  if (template === undefined) throw new Error(`missing template ${key} (${language})`);
  if (typeof template === 'string') return template;
  return template({
    ...params,
    hello: set.hello[params.tone ?? 'neutral'],
    when: params.date ? `${formatDate(params.date, language)}${params.slot ? `, ${set.slots[params.slot]}` : ''}` : '',
  });
}
