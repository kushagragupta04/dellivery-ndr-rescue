const SECRET = /\btms_[a-z0-9]{16,}\b|Bearer \S+/gi;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const PHONE = /(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g;

/** Removes keys, emails and phone numbers from anything about to be logged. */
export const redact = (value) =>
  String(value).replace(SECRET, '[key]').replace(EMAIL, '[email]').replace(PHONE, '[phone]');

/** The only logger in the service. Never pass it message text or a request body. */
export function log(level, message, fields = {}) {
  const line = redact(JSON.stringify({ at: new Date().toISOString(), level, message, ...fields }));
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
}
