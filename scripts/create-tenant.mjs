// Creates a TMS sandbox key and saves it to .env without printing it.
import fs from 'node:fs';
const base = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';
if (fs.existsSync('.env') && /^TMS_API_KEY=.+/m.test(fs.readFileSync('.env', 'utf8'))) {
  console.log('.env already has TMS_API_KEY; nothing to do');
  process.exit(0);
}
const attempts = Number(process.env.ATTEMPTS || 6);
const waitMs = Number(process.env.WAIT_MS || 5000);
const redact = (o) => JSON.stringify(o, (k, v) => (typeof v === 'string' && /key|token|secret/i.test(k) ? `<redacted ${v.length} chars>` : v), 1);
const findKey = (o) => {
  for (const [k, v] of Object.entries(o || {})) {
    if (typeof v === 'string' && /key|token/i.test(k)) return v;
    if (v && typeof v === 'object') { const r = findKey(v); if (r) return r; }
  }
};
for (let i = 1; i <= attempts; i++) {
  const r = await fetch(`${base}/v1/sandbox/tenants`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'ndr-rescue-dev' }), signal: AbortSignal.timeout(40000),
  }).catch((e) => ({ status: e.name, json: async () => ({}) }));
  const body = await r.json().catch(() => ({}));
  console.log(`attempt ${i}: ${r.status}`);
  const key = r.ok && findKey(body);
  if (key) {
    fs.appendFileSync('.env', `TMS_BASE_URL=${base}\nTMS_API_KEY=${key}\n`, { mode: 0o600 });
    console.log(redact(body)); console.log('key saved to .env');
    process.exit(0);
  }
  if (r.status >= 400 && r.status < 500 && r.status !== 429) { console.log(redact(body)); process.exit(1); }
  await new Promise((s) => setTimeout(s, waitMs));
}
process.exit(1);
