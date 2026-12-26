import fs from 'node:fs';
import { createApp } from '../src/app.js';
import { createVault } from '../src/crypto.js';
import { openDb } from '../src/db.js';
import { addDays, today } from '../src/agent/dates.js';
import { makeNdr, startFakeTms } from '../test/fake-tms.js';

export const samples = () => fs.readFileSync(new URL('./data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
export const TUESDAY = new Date('2026-12-22T06:30:00Z'); // 12:00 IST; tomorrow and the day after are both working days
const PINCODES = { 400021: 1, 411021: 1, 110016: 1, 226010: 1, 560038: 1, 600020: 1, 500032: 1, 641012: 1, 800012: 1, 400013: 1 };

/** The whole service on a real port, talking to a fake TMS over HTTP. */
export async function startService({ ndrs, fault, now = () => TUESDAY, ...options }) {
  const tms = await startFakeTms({ ndrs, fault, pincodes: PINCODES });
  const db = await openDb({ url: process.env.TEST_DATABASE_URL });
  const { app, outbox, conversations, tenants, setLiveTenant } = createApp({
    db, vault: createVault('eval-secret-eval-secret'), tmsBaseUrl: tms.url, evalHooks: true, now,
    limits: { perMinute: 6e6, burst: 1e5 }, tmsClient: { timeoutMs: 1500, retryBaseMs: 2 }, outboxOptions: { retryBaseMs: 2 }, ...options,
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const chat = async (awb, turns, key = 'tms_eval_key') => {
    const opened = await post('/api/eval/conversations', { awb, tms_api_key: key });
    const log = [opened.body.messages];
    for (const text of turns) log.push((await post(`/api/eval/conversations/${opened.body.conversation_id}/messages`, { text })).body.messages);
    return { id: opened.body.conversation_id, log };
  };
  return { tms, db, outbox, conversations, tenants, setLiveTenant, base, post, chat, close: async () => { server.closeAllConnections(); server.close(); await tms.close(); await db.close(); } };
}

export const ndrFor = (s) => makeNdr({
  reason_code: s.reason_code, brand: s.brand,
  courier_remark: { ADDRESS_ISSUE: 'Address incomplete, house number missing', CUSTOMER_REFUSED: 'Refused at door' }[s.reason_code] ?? '',
  address: { line1: '12, Test Lane', city: s.city, pincode: '400013' },
});

/** Compares what reached the TMS with the gold outcome. Returns null when they match. */
export function judge(gold, writes, now) {
  const got = writes.map((w) => w.type).join('+') || 'none';
  const want = { reattempt: 'reattempt', address_update: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out' }[gold.action] ?? 'none';
  if (got !== want) return `wanted ${want}, got ${got}`;
  const body = writes[0]?.body;
  if (gold.action === 'reattempt' && (body.date !== addDays(today(now), gold.day_offset) || body.slot !== gold.slot)) return `booked ${body.date} ${body.slot}`;
  if (gold.action === 'address_update' && ['line1', 'landmark', 'pincode'].some((k) => body[k] !== gold[k])) return `address ${JSON.stringify(body)}`;
  return null;
}
