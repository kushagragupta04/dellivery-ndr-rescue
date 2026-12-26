// Plays one chat per outcome through a running service, then checks the live TMS.
// Run: BASE=http://localhost:3000 node --env-file=.env scripts/live-check.mjs
const { TMS_BASE_URL: tms, TMS_API_KEY: key, BASE = 'http://localhost:3000' } = process.env;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function tmsCall(method, path, body) {
  for (let i = 0; ; i++) {
    const r = await fetch(tms + path, { method, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000) }).catch(() => ({ status: 0 }));
    if (r.ok) return r.json();
    if (i === 6) throw new Error(`TMS ${path}: ${r.status}`);
    await wait(r.status === 429 ? 1000 * Number(r.headers.get('retry-after') || 5) : 800);
  }
}
const post = async (path, body) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json();
};
const CASES = [
  ['CUSTOMER_NOT_REACHABLE', 'hinglish', ['Kal shaam ko bhej do', 'Haan sahi hai'], (s) => s.next_attempt?.slot === 'evening' && s.timeline.filter((e) => e.event === 'REATTEMPT_SCHEDULED').length === 1],
  ['ADDRESS_ISSUE', 'en', ['The address is wrong. It is B-17, Green Park, near SBI ATM, pincode 40002', 'Sorry, it is 400021', 'Yes, correct'], (s) => s.address.line1 === 'B-17, Green Park' && s.address.pincode === '400021'],
  ['COD_NOT_READY', 'hi', ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?', 'हाँ, सही है'], (s) => s.payment_mode === 'PREPAID_PENDING'],
  ['CUSTOMER_REFUSED', 'ta', ['நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.', 'ஆம், சரி'], (s) => s.status === 'RTO_CONFIRMED'],
  ['CUSTOMER_NOT_REACHABLE', 'en', ['STOP', 'hello?'], (s) => s.opted_out === true],
];
const results = await Promise.all(CASES.map(async ([reason, language, turns, check]) => {
  const { awb } = await tmsCall('POST', '/v1/sandbox/ndr', { reason_code: reason, language, customer_name: 'Live Check' });
  const lines = [];
  const opened = await post('/api/eval/conversations', { awb, tms_api_key: key });
  lines.push(...opened.messages.map((m) => `  bot: ${m.text}`));
  for (const text of turns) {
    const from = Date.now();
    const { messages } = await post(`/api/eval/conversations/${opened.conversation_id}/messages`, { text });
    lines.push(`  customer: ${text}`, ...messages.map((m) => `  bot: ${m.text}  (${((Date.now() - from) / 1000).toFixed(1)}s)`));
  }
  const ok = check(await tmsCall('GET', `/v1/shipments/${awb}`));
  return { ok, text: `${ok ? 'PASS' : 'FAIL'} ${reason} (${language})\n${lines.join('\n')}` };
}));
console.log(results.map((r) => r.text).join('\n\n'));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
