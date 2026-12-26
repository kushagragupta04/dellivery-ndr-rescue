import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startService } from '../eval/harness.js';
import { createApp } from '../src/app.js';
import { makeNdr } from './fake-tms.js';

const ndrs = Array.from({ length: 4 }, () => makeNdr());
let s;
let fault;
before(async () => { s = await startService({ ndrs, fault: (r) => fault?.(r), settleMs: 300 }); });
after(() => s.close());

test('the hooks return exactly the agreed fields', async () => {
  const opened = await s.post('/api/eval/conversations', { awb: ndrs[0].awb, tms_api_key: 'k-one' });
  assert.equal(opened.status, 200);
  assert.deepEqual(Object.keys(opened.body), ['conversation_id', 'messages']);
  assert.deepEqual(Object.keys(opened.body.messages[0]), ['text']);
  const reply = await s.post(`/api/eval/conversations/${opened.body.conversation_id}/messages`, { text: 'Tomorrow evening' });
  assert.deepEqual(Object.keys(reply.body), ['messages']);
});

test('bad requests get clear errors, not crashes', async () => {
  assert.equal((await s.post('/api/eval/conversations', {})).status, 400);
  assert.equal((await s.post('/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'k-one' })).status, 404);
  assert.equal((await s.post('/api/eval/conversations/not-an-id/messages', { text: 'hi' })).status, 404);
  assert.equal((await s.post(`/api/eval/conversations/${crypto.randomUUID()}/messages`, { text: 'hi' })).status, 404);
  const r = await fetch(`${s.base}/api/eval/conversations`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(r.status, 400);
});

test('two yeses at the same moment write once', async () => {
  const { id } = await s.chat(ndrs[1].awb, ['Tomorrow evening']);
  await Promise.all(['yes', 'yes'].map((text) => s.post(`/api/eval/conversations/${id}/messages`, { text })));
  assert.equal(s.tms.applied(ndrs[1].awb, 'reattempt'), 1);
});

test('a TMS outage: says "still recording", never "done"; the worker finishes later', async () => {
  const { id } = await s.chat(ndrs[2].awb, ['Tomorrow evening']);
  fault = (r) => (r.method === 'POST' ? 'hang-after' : undefined);
  const during = await s.post(`/api/eval/conversations/${id}/messages`, { text: 'yes' });
  assert.match(during.body.messages[0].text, /still recording/);
  fault = null;
  const deadline = Date.now() + 8000;
  let state;
  do {
    await s.outbox.sweep();
    ({ rows: [{ state }] } = await s.db.query('select state from conversations where id = $1', [id]));
    if (state !== 'closed') await new Promise((r) => setTimeout(r, 50));
  } while (state !== 'closed' && Date.now() < deadline);
  const { rows } = await s.db.query(`select text from messages where conversation_id = $1 and role = 'bot' order by id`, [id]);
  assert.match(rows.at(-1).text, /booked for/);
  assert.equal(s.tms.applied(ndrs[2].awb, 'reattempt'), 1);
});

test('after STOP, a new chat on that shipment stays silent', async () => {
  await s.chat(ndrs[3].awb, ['STOP']);
  const again = await s.post('/api/eval/conversations', { awb: ndrs[3].awb, tms_api_key: 'tms_eval_key' });
  assert.deepEqual(again.body.messages, []);
});

test('the hooks do not exist unless they are switched on', async () => {
  const { app } = createApp({ db: s.db, vault: {}, tmsBaseUrl: s.tms.url, evalHooks: false });
  const server = await new Promise((resolve) => { const x = app.listen(0, () => resolve(x)); });
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/eval/conversations`, { method: 'POST' });
  server.close();
  assert.equal(r.status, 404);
});
