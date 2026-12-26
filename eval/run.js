// Plays the 300 sample chats through the eval hooks against a TMS that loses
// every third write response, then compares the TMS with the gold outcomes.
import { createModel } from '../src/agent/model.js';
import { COSTS, costInr } from '../src/ops/costs.js';
import { judge, ndrFor, samples, startService, TUESDAY } from './harness.js';

const all = samples().map((s) => ({ ...s, ndr: ndrFor(s) }));
let writes = 0;
const key = process.env.GEMINI_API_KEY;
const service = await startService({
  model: key ? createModel({ apiKey: key, model: process.env.GEMINI_MODEL || undefined }) : null,
  ndrs: all.map((s) => s.ndr),
  fault: (r) => (r.method === 'POST' && ++writes % 3 === 0 ? 'drop-after' : undefined),
});
const queue = [...all];
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let s = queue.shift(); s; s = queue.shift()) {
    s.chat = await service.chat(s.ndr.awb, s.customer_turns);
    s.problem = judge(s.gold, service.tms.shipments.get(s.ndr.awb).timeline, TUESDAY);
  }
}));
const table = (title, key) => {
  const groups = Map.groupBy(all, key);
  console.log(`\n${title}`);
  for (const [name, rows] of [...groups].sort()) console.log(`  ${name.padEnd(28)} ${rows.filter((r) => !r.problem).length}/${rows.length}`);
};
table('By language', (s) => s.language);
table('By reason', (s) => s.reason_code);
table('By gold outcome', (s) => s.gold.action);
const wrong = all.filter((s) => s.problem);
console.log(`\nCorrect: ${all.length - wrong.length}/${all.length}`);
for (const s of wrong.slice(0, 15)) console.log(`  ${s.conversation_id} ${JSON.stringify(s.customer_turns)} -> ${s.problem}`);

// --- Cost per rescued shipment --------------------------------------------
const { rows: [u] } = await service.db.query(
  `select (select count(*)::int from llm_calls) as calls, (select coalesce(sum(tokens_in),0)::int from llm_calls) as "tokensIn",
          (select coalesce(sum(tokens_out),0)::int from llm_calls) as "tokensOut", (select count(*)::int from messages where role = 'bot') as messages`);
const rescued = all.filter((s) => !s.problem && ['reattempt', 'address_update', 'prepaid'].includes(s.gold.action)).length;
const cost = costInr({ ...u, days: 0 });
const monthly = COSTS.hosting_usd_per_month * COSTS.usd_to_inr;
console.log(`\nCost (assumptions in config/costs.json), model ${key ? 'on' : 'off'}`);
console.log(`  Rescued in this run: ${rescued} of ${all.length}; model calls: ${u.calls}`);
console.log(`  AI and messages per rescue: ₹${((cost.model + cost.channel) / rescued).toFixed(3)}`);
for (const n of [300, 1000, 5000]) console.log(`  With hosting, at ${n} rescues a month: ₹${((cost.model + cost.channel) / rescued + monthly / n).toFixed(2)}`);
await service.close();
process.exitCode = wrong.length ? 1 : 0;
