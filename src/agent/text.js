const DIGIT_ZEROS = [0x0966, 0x0be6]; // Devanagari and Tamil

/** Lower-cases, converts Indic digits to 0-9 and tidies spaces and apostrophes. */
export function normalise(text) {
  let out = '';
  for (const ch of String(text).normalize('NFC')) {
    const code = ch.codePointAt(0);
    const zero = DIGIT_ZEROS.find((z) => code >= z && code <= z + 9);
    out += zero === undefined ? ch : String(code - zero);
  }
  return out.replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();
}

const NOT_IN_WORD = '(?<![\\p{L}\\p{M}\\p{N}])';
const WORD_ENDS = '(?![\\p{L}\\p{M}\\p{N}])';
/** Whole-word match that also works for Hindi, where \b does not. */
export const words = (pattern) => new RegExp(`${NOT_IN_WORD}(?:${pattern})${WORD_ENDS}`, 'iu');
/** Word-start match: Tamil adds endings (நாளை, நாளைக்கு). */
export const starts = (pattern) => new RegExp(`${NOT_IN_WORD}(?:${pattern})`, 'iu');
/** True when any of the patterns is found. */
export const any = (...patterns) => (text) => patterns.some((p) => (typeof p === 'function' ? p(text) : p.test(text)));
