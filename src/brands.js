import fs from 'node:fs';
import { findPromise } from './safety/promises.js';

const dir = new URL('../config/brands/', import.meta.url);
const files = Object.fromEntries(
  fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(new URL(f, dir)))]),
);
const TONES = ['neutral', 'friendly', 'formal'];
const LANGUAGES = ['en', 'hi', 'hinglish', 'ta'];
const slug = (brand) => brand.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** A brand's own file overrides the defaults, field by field. */
export function brandPolicy(brand) {
  const own = files[slug(brand)] ?? {};
  return { ...files.default, ...own, allow: { ...files.default.allow, ...own.allow } };
}

/** Stops the service from starting on a brand file with a typo in it. */
export function checkBrandFiles(all = files) {
  for (const [name, f] of Object.entries(all)) {
    const problem = (f.tone !== undefined && !TONES.includes(f.tone) && 'tone')
      || (f.languages && (!f.languages.length || f.languages.some((l) => !LANGUAGES.includes(l))) && 'languages')
      || (Object.entries(f.allow ?? {}).some(([k, v]) => !['reattempt', 'address', 'prepaid', 'rto'].includes(k) || typeof v !== 'boolean') && 'allow')
      || (findPromise(JSON.stringify(f)) && 'promise');
    if (problem) throw new Error(`config/brands/${name}.json: bad ${problem}`);
  }
}
checkBrandFiles();

/** The customer's language if the brand supports it, otherwise the brand's first one. */
export const allowedLanguage = (policy, language) => (policy.languages.includes(language) ? language : policy.languages[0]);
