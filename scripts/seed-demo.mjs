// Plays sample customers into chats the poller has already opened, so the
// console has something to show. These are simulated customers, on sandbox data.
// Run: BASE=https://your-app node --env-file=.env scripts/seed-demo.mjs 40
import fs from 'node:fs';

const { BASE = 'http://localhost:3000', CONSOLE_USER = 'desk', CONSOLE_PASSWORD } = process.env;
const howMany = Number(process.argv[2] ?? 40);
let cookie = '';
async function call(path, body) {
  const r = await fetch(`${BASE}/api${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) } : { headers: { cookie } });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  cookie ||= r.headers.get('set-cookie')?.split(';')[0] ?? '';
  return r.json();
}
await call('/console/login', { user: CONSOLE_USER, password: CONSOLE_PASSWORD });

const samples = fs.readFileSync(new URL('../eval/data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  .filter((s) => s.customer_turns.length && s.gold.action !== 'opt_out');
// Spread the picks over the whole file, so reasons, languages and outcomes vary.
const step = Math.max(1, Math.floor(samples.length / howMany));
const picks = samples.filter((_, i) => i % step === 0).slice(0, howMany);

const waiting = {};
for (const reason of new Set(picks.map((s) => s.reason_code))) {
  waiting[reason] = [];
  for (let page = 1; page <= 3; page++) {
    const { conversations } = await call(`/console/conversations?source=web&status=waiting&reason=${reason}&page=${page}`);
    waiting[reason].push(...conversations.filter((c) => c.last_role === 'bot' && !c.reminded_at));
  }
}
let done = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let s = picks.shift(); s; s = picks.shift()) {
    const chat = waiting[s.reason_code].shift();
    if (!chat) continue;
    for (const text of s.customer_turns) await call(`/chat/${chat.id}/messages`, { text });
    done++;
  }
}));
console.log(`Played ${done} simulated customers.`);
