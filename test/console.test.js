import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startService } from '../eval/harness.js';
import { NO_REPLY } from '../src/agent/conversations.js';
import { createPoller } from '../src/jobs/poller.js';
import { makeNdr } from './fake-tms.js';

let s, cookie, byAwb;
const ndrs = [makeNdr(), makeNdr({ reason_code: 'CUSTOMER_REFUSED' }), makeNdr(), makeNdr(), makeNdr({ brand: 'Wakefit', customer: { name: 'தமிழ்', phone: '9000099999', preferred_language: 'ta' } })];
async function call(path, body, headers = { cookie }) {
  const r = await fetch(s.base + path, body === undefined ? { headers } : { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
}
const chat = (i, action = '', body) => call(`/api/console/conversations/${byAwb[ndrs[i].awb]}${action}`, body);
const say = (i, text) => call(`/api/chat/${byAwb[ndrs[i].awb]}/messages`, { text });

before(async () => {
  s = await startService({ ndrs, login: { secret: 'x', user: 'desk', password: 'right', secure: false } });
  const tenant = await s.tenants.register('live-key');
  s.setLiveTenant(tenant);
  await createPoller({ db: s.db, tenantId: tenant.id, client: tenant.client, conversations: s.conversations })();
  byAwb = Object.fromEntries((await s.db.query('select awb, id from conversations')).rows.map((r) => [r.awb, r.id]));
  const res = await call('/api/console/login', { user: 'desk', password: 'right' }, {});
  cookie = res.headers.get('set-cookie').split(';')[0];
  assert.match(res.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
});
after(() => s.close());

test('the console is closed without a valid login', async () => {
  assert.equal((await call('/api/console/login', { user: 'desk', password: 'wrong' }, {})).status, 401);
  for (const c of ['', 'ndr_desk=desk.99999999999999.forged', cookie.replace(/\.\d+\./, '.99999999999999.')]) {
    for (const path of ['conversations', 'metrics', 'me']) assert.equal((await call(`/api/console/${path}`, undefined, { cookie: c })).status, 401);
  }
});

test('the test login is shown only when it is switched on', async () => {
  assert.deepEqual((await call('/api/console/test-login', undefined, {})).body, {}, 'off by default');
  const demo = await startService({ ndrs: [], login: { secret: 'x', user: 'desk', password: 'shown', showTestLogin: true } });
  const r = await fetch(`${demo.base}/api/console/test-login`);
  assert.deepEqual(await r.json(), { user: 'desk', password: 'shown' });
  await demo.close();
});

test('list and filters', async () => {
  const total = async (q) => (await call(`/api/console/conversations?${q}`)).body.total;
  assert.equal(await total(''), 5);
  assert.equal(await total('reason=CUSTOMER_REFUSED'), 1);
  assert.equal(await total('brand=Wakefit&language=ta'), 1);
  assert.equal(await total(`q=${ndrs[0].awb.toLowerCase()}`), 1);
  assert.equal(await total(`q=${encodeURIComponent("%' or 1=1 --")}`), 0);
  assert.equal((await call('/api/console/conversations/not-an-id')).status, 404);
});

test('takeover: the bot goes quiet, the person replies, promises are stopped', async () => {
  assert.equal((await chat(0, '/messages', { text: 'Hello' })).status, 409, 'must take over first');
  assert.equal((await chat(0, '/takeover', {})).body.conversation.handled_by, 'human');
  assert.deepEqual((await say(0, 'Tomorrow evening')).body.messages, [], 'the bot does not answer');
  const promise = await chat(0, '/messages', { text: 'Take it and I will give you 10% off' });
  assert.equal(promise.status, 422);
  const sent = await chat(0, '/messages', { text: 'We will come tomorrow evening.' });
  assert.deepEqual(sent.body.messages.map((m) => m.role), ['bot', 'customer', 'human']);
  assert.equal(sent.body.shipment.customer.phone, `••••••${ndrs[0].customer.phone.slice(-4)}`);
  await chat(0, '/release', {});
  assert.match((await say(0, 'Tomorrow evening')).body.messages[0].text, /Is that correct/);
});

test('the desk books through the same outbox and the timeline names who did it', async () => {
  await chat(2, '/takeover', {});
  assert.equal((await chat(2, '/actions', { kind: 'reattempt', date: '2026-12-27', slot: 'evening' })).status, 422, 'more than 3 days ahead');
  assert.equal((await chat(2, '/actions', { kind: 'opt-out' })).status, 400);
  const done = await chat(2, '/actions', { kind: 'reattempt', date: '2026-12-23', slot: 'evening' });
  assert.equal(done.body.writes[0].status, 'confirmed');
  assert.equal(s.tms.applied(ndrs[2].awb, 'reattempt'), 1);
  assert.equal(done.body.timeline.find((e) => e.type === 'outcome_confirmed').detail.by, 'desk');
  assert.match(done.body.messages.at(-1).text, /Wednesday, 23 December, shaam/);
});

test('a person cannot message someone who opted out, even mid-takeover', async () => {
  await chat(3, '/takeover', {});
  assert.equal((await say(3, 'STOP')).body.messages.length, 1);
  assert.equal(s.tms.applied(ndrs[3].awb, 'opt-out'), 1);
  assert.equal((await chat(3, '/messages', { text: 'Sorry about that' })).status, 409);
});

test('metrics count rescues, not returns', async () => {
  await say(1, 'Cancel it'); await say(1, 'yes');
  const { body: m } = await call('/api/console/metrics');
  assert.deepEqual([m.contacted, m.resolved, m.rescued, m.returned, m.opted_out], [5, 3, 1, 1, 1]);
  assert.equal(m.rescued_of_contacted, 0.2);
  assert.ok(m.median_resolve_s >= 0 && m.cost_per_rescue_inr === 0);
});

test('silent customers have their own queue, below the chats that need help', async () => {
  const flag = (i, why) => s.db.query(`update conversations set state = 'handed_over', needs_attention = $2, updated_at = now() where awb = $1`, [ndrs[i].awb, why]);
  await flag(0, 'Customer asked for a person');
  await flag(4, NO_REPLY);
  const list = async (q) => (await call(`/api/console/conversations?${q}`)).body.conversations.map((c) => c.awb);
  assert.deepEqual(await list('status=attention'), [ndrs[0].awb]);
  assert.deepEqual(await list('status=no_reply'), [ndrs[4].awb]);
  assert.equal((await list(''))[0], ndrs[0].awb, 'urgent first, though the silent chat is newer');
  const { body: m } = await call('/api/console/metrics');
  assert.deepEqual([m.needs_attention, m.no_reply, m.contacted], [1, 1, 5], 'a silent customer still counts as contacted');
});

test('the customer page: demo chat, no private data, bad links', async () => {
  const made = await call('/api/demo', { reason: 'COD_NOT_READY', language: 'hi' }, {});
  assert.equal(made.status, 200);
  const page = await call(`/api/chat/${made.body.id}`, undefined, {});
  assert.match(page.body.messages[0].text, /नमस्ते/);
  assert.doesNotMatch(JSON.stringify(page.body), /9000000001|Demo Customer|Test Lane/);
  assert.equal((await call('/api/demo', { reason: 'x', language: 'hi' }, {})).status, 400);
  assert.equal((await call('/api/chat/00000000-0000-4000-8000-000000000000', undefined, {})).status, 404);
  const hook = await s.chat(ndrs[4].awb, []);
  assert.equal((await call(`/api/chat/${hook.id}`, undefined, {})).status, 404, 'test-hook chats are not public');
});
