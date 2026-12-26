// Plays the harder chats through the eval hooks. With GEMINI_API_KEY set it also uses the model.
import { createModel } from '../src/agent/model.js';
import { makeNdr } from '../test/fake-tms.js';
import { HARD, HELD_OUT, HELD_OUT_2 } from './data/hard_chats.mjs';
import { startService } from './harness.js';

const key = process.env.GEMINI_API_KEY;
const SETS = { hard: HARD, 'held-out': HELD_OUT, 'held-out-2': HELD_OUT_2 };
const which = SETS[process.argv[2]] ?? [...HARD, ...HELD_OUT, ...HELD_OUT_2];
const cases = which.map(([reason_code, language, turns, want]) => ({
  turns, want, language, reason_code,
  ndr: makeNdr({ reason_code, courier_remark: reason_code === 'ADDRESS_ISSUE' ? 'Address incomplete, house number missing' : '', customer: { name: 'Test Customer', phone: '9000000001', preferred_language: language === 'hinglish' ? 'hi' : language } }),
}));
const s = await startService({ ndrs: cases.map((c) => c.ndr), model: key ? createModel({ apiKey: key, model: process.env.GEMINI_MODEL || undefined }) : null });
let right = 0;
for (const c of cases) {
  const { log } = await s.chat(c.ndr.awb, c.turns);
  const got = s.tms.shipments.get(c.ndr.awb).timeline;
  const ok = got.length === c.want.length && c.want.every((w, i) => w.type === got[i].type && Object.entries(w.body ?? {}).every(([k, v]) => got[i].body[k] === v));
  if (ok) { right++; continue; }
  console.log(`MISS ${c.reason_code} ${c.language}\n  wanted ${JSON.stringify(c.want)}\n  got    ${JSON.stringify(got)}`);
  c.turns.forEach((t, i) => console.log(`  > ${t}\n  < ${log[i + 1]?.map((m) => m.text).join(' ') || '(silent)'}`));
}
const { rows: [u] } = await s.db.query('select count(*)::int as calls, count(*) filter (where ok)::int as ok, coalesce(sum(tokens_in),0)::int as tin, coalesce(sum(tokens_out),0)::int as tout from llm_calls');
console.log(`\nHard chats: ${right}/${cases.length}, model ${key ? 'on' : 'off'} (${u.calls} calls, ${u.ok} usable, ${u.tin} tokens in, ${u.tout} out)`);
await s.close();
process.exitCode = right === cases.length ? 0 : 1;
