// Answers the open questions about the live TMS, using fresh sandbox shipments.
// Run: node --env-file=.env scripts/probe-tms.mjs
import { randomUUID } from 'node:crypto';
import { Limiter } from '../src/tms/limiter.js';

const base = process.env.TMS_BASE_URL;
const limiter = new Limiter();
const faults = [];
const day = (n) => new Date(Date.now() + 5.5 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);

async function once(method, path, body, key) {
  await limiter.take();
  const started = Date.now();
  try {
    const r = await fetch(base + path, {
      method, signal: AbortSignal.timeout(15000), body: body ? JSON.stringify(body) : undefined,
      headers: { authorization: `Bearer ${process.env.TMS_API_KEY}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    });
    const json = await r.json().catch(() => null);
    if (r.status === 429) limiter.pause(1000 * Number(r.headers.get('retry-after') || 5));
    return { status: r.status, json, ms: Date.now() - started };
  } catch (e) { return { status: 0, json: e.name, ms: Date.now() - started }; }
}
const bad = (r) => r.status === 0 || r.status === 429 || r.status >= 500;
async function safe(method, path, body) {
  let r;
  for (let i = 0; i < 6; i++) { r = await once(method, path, body); if (!bad(r)) break; }
  return r;
}
const fresh = async (reason) => (await safe('POST', '/v1/sandbox/ndr', { reason_code: reason, language: 'en', customer_name: 'Probe' })).json;
const ship = async (awb) => (await safe('GET', `/v1/shipments/${awb}`)).json;
const brief = (s) => JSON.stringify({ status: s.status, next: s.next_attempt, mode: s.payment_mode, opted: s.opted_out, address: s.address, timeline: s.timeline?.map((e) => `${e.event}: ${e.detail}`) });

/** One write. After a 5xx it checks whether the write landed, then resends with the same key. */
async function write(log, label, awb, kind, body, key = randomUUID()) {
  for (let i = 0; i < 4; i++) {
    const r = await once('POST', `/v1/shipments/${awb}/${kind}`, body, key);
    if (!bad(r)) { log.push(`${label}: ${r.status} ${JSON.stringify(r.json)}`); return r; }
    const s = await ship(awb);
    faults.push(`${kind} ${r.status} after ${r.ms}ms -> ${brief(s)}`);
  }
  log.push(`${label}: still failing`);
}

const tracks = {
  async 'same key, new key'(log) {
    const { awb } = await fresh('CUSTOMER_NOT_REACHABLE'); const key = randomUUID();
    await write(log, 'first', awb, 'reattempt', { date: day(2), slot: 'evening' }, key);
    await write(log, 'same key again', awb, 'reattempt', { date: day(2), slot: 'evening' }, key);
    await write(log, 'same key, other date', awb, 'reattempt', { date: day(3), slot: 'morning' }, key);
    log.push(brief(await ship(awb)));
    await write(log, 'new key, other date', awb, 'reattempt', { date: day(3), slot: 'morning' });
    log.push(brief(await ship(awb)));
  },
  async address(log) {
    const { awb } = await fresh('ADDRESS_ISSUE');
    await write(log, 'unserved pincode', awb, 'address', { line1: 'B-17, Test Road', landmark: 'SBI ATM', city: 'Mumbai', pincode: '999999' });
    await write(log, 'valid', awb, 'address', { line1: 'B-17, Test Road', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' });
    log.push(brief(await ship(awb)));
    log.push(`ndr status: ${(await safe('GET', `/v1/ndr?awb=${awb}`)).json.data?.[0]?.status}`);
  },
  async prepaid(log) {
    const { awb } = await fresh('COD_NOT_READY');
    await write(log, 'prepaid', awb, 'payment-mode', { mode: 'prepaid' });
    log.push(brief(await ship(awb)));
  },
  async 'invalid dates'(log) {
    const { awb } = await fresh('FUTURE_DELIVERY_REQUESTED');
    const sunday = [0, 1, 2, 3, 4, 5, 6].map(day).find((d) => new Date(d).getUTCDay() === 0);
    await write(log, `Sunday ${sunday}`, awb, 'reattempt', { date: sunday, slot: 'evening' });
    await write(log, `day 4 ${day(4)}`, awb, 'reattempt', { date: day(4), slot: 'evening' });
    await write(log, 'today, morning (past)', awb, 'reattempt', { date: day(0), slot: 'morning' });
    await write(log, 'bad slot', awb, 'reattempt', { date: day(2), slot: 'night' });
    log.push(brief(await ship(awb)));
  },
  async 'after rto'(log) {
    const { awb } = await fresh('CUSTOMER_REFUSED');
    await write(log, 'rto', awb, 'rto', { reason: 'Customer refused' });
    await write(log, 'reattempt after rto', awb, 'reattempt', { date: day(2), slot: 'evening' });
    log.push(brief(await ship(awb)));
  },
  async 'after opt-out'(log) {
    const { awb } = await fresh('CUSTOMER_NOT_REACHABLE');
    await write(log, 'opt-out', awb, 'opt-out', {});
    await write(log, 'reattempt after opt-out', awb, 'reattempt', { date: day(2), slot: 'evening' });
    log.push(brief(await ship(awb)));
  },
  async 'phones on fresh shipments'(log) {
    const made = await Promise.all(['CUSTOMER_NOT_REACHABLE', 'CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE'].map(fresh));
    log.push(`distinct phones in ${made.length} fresh shipments: ${new Set(made.map((m) => m.customer.phone)).size}; distinct AWBs: ${new Set(made.map((m) => m.awb)).size}`);
  },
};
const started = Date.now();
const logs = await Promise.all(Object.entries(tracks).map(async ([name, run]) => {
  const log = [];
  try { await run(log); } catch (e) { log.push(`stopped: ${e.message}`); }
  return `\n## ${name}\n${log.join('\n')}`;
}));
console.log(logs.join('\n'));
console.log(`\n## failures seen on writes: ${faults.length}\n${faults.join('\n')}`);
console.log(`\n${Math.round((Date.now() - started) / 1000)}s, TMS date today ${day(0)}`);
