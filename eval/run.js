// Plays the 300 sample chats through the eval hooks against a TMS that loses
// every third write response, then compares the TMS with the gold outcomes.
import { judge, ndrFor, samples, startService, TUESDAY } from './harness.js';

const all = samples().map((s) => ({ ...s, ndr: ndrFor(s) }));
let writes = 0;
const service = await startService({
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
await service.close();
process.exitCode = wrong.length ? 1 : 0;
