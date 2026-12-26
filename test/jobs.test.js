import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startService } from '../eval/harness.js';
import { createPoller } from '../src/jobs/poller.js';
import { createReminders } from '../src/jobs/reminders.js';
import { makeNdr } from './fake-tms.js';

const NOON = () => new Date('2026-12-22T06:30:00Z');
async function rig(ndrs, options) {
  const s = await startService({ ndrs, ...options });
  const tenant = await s.tenants.register('live-key');
  s.setLiveTenant(tenant);
  const poll = createPoller({ db: s.db, tenantId: tenant.id, client: tenant.client, conversations: s.conversations });
  const chats = async (sql = 'true') => (await s.db.query(`select * from conversations c where ${sql} order by created_at, awb`)).rows;
  const makeDue = () => s.db.query(`update conversations set reminder_due_at = now() - interval '1 second' where reminder_due_at is not null`);
  const texts = async (id) => (await s.db.query('select text from messages where conversation_id = $1 order by id', [id])).rows.map((r) => r.text);
  return { ...s, tenant, poll, chats, makeDue, texts };
}

test('the poller reads every page, opens each chat once, and carries on after a restart', async () => {
  let failures = 2;
  const s = await rig(Array.from({ length: 120 }, () => makeNdr()), { fault: (r) => (r.path === '/v1/ndr' && failures-- > 0 ? '500-before' : undefined) });
  assert.deepEqual(await s.poll(), { page: 1, next: 2, opened: 50 });
  const restarted = createPoller({ db: s.db, tenantId: s.tenant.id, client: s.tenant.client, conversations: s.conversations });
  assert.deepEqual(await restarted(), { page: 2, next: 3, opened: 50 });
  assert.deepEqual(await restarted(), { page: 3, next: 1, opened: 20 });
  assert.deepEqual(await restarted(), { page: 1, next: 2, opened: 0 });
  assert.equal((await s.chats()).length, 120);
  await s.close();
});

test('two pollers racing open one chat; a second failed attempt opens another', async () => {
  const ndr = makeNdr();
  const s = await rig([ndr]);
  const other = createPoller({ db: s.db, tenantId: s.tenant.id, client: s.tenant.client, conversations: s.conversations });
  await Promise.all([s.poll(), other()]);
  assert.equal((await s.chats()).length, 1);
  ndr.ndr_id = 'NDR-SECOND-ATTEMPT';
  await s.poll();
  assert.equal((await s.chats()).length, 2);
  await s.close();
});

test('one reminder, then the ops queue, and never at night', async () => {
  const s = await rig([makeNdr()]);
  await s.poll();
  const [{ id }] = await s.chats();
  await s.makeDue();
  assert.equal(await createReminders({ db: s.db, conversations: s.conversations, now: () => new Date('2026-12-22T19:30:00Z') })(), 0); // 1 am
  const remind = createReminders({ db: s.db, conversations: s.conversations, now: NOON });
  await Promise.all([remind(), remind()]);
  assert.equal((await s.texts(id)).length, 2, 'the opening message and one reminder');
  await s.makeDue();
  await remind();
  await s.makeDue();
  await remind();
  const [c] = await s.chats();
  assert.equal((await s.texts(id)).length, 2);
  assert.equal(c.state, 'handed_over');
  assert.equal(c.needs_attention, 'No reply after one reminder');
  await s.conversations.receive(id, 'Tomorrow evening');
  await s.conversations.receive(id, 'yes');
  assert.equal((await s.chats())[0].needs_attention, null, 'a late reply still gets rescued');
  await s.close();
});

test('a customer who replies, then goes quiet after the reminder, reaches the desk', async () => {
  const s = await rig([makeNdr()]);
  await s.poll();
  const [{ id }] = await s.chats();
  const remind = createReminders({ db: s.db, conversations: s.conversations, now: NOON });
  await s.makeDue(); await remind();
  await s.conversations.receive(id, 'Tomorrow');
  await s.makeDue(); await remind();
  assert.equal((await s.chats())[0].state, 'handed_over');
  await s.close();
});

test('STOP silences every chat with that phone', async () => {
  const customer = { name: 'A', phone: '9000012345', preferred_language: 'en' };
  const s = await rig([makeNdr({ customer }), makeNdr({ customer })]);
  await s.poll();
  const [a, b] = await s.chats();
  assert.equal((await s.conversations.receive(a.id, 'STOP')).length, 1);
  await s.makeDue();
  await createReminders({ db: s.db, conversations: s.conversations, now: NOON })();
  assert.equal((await s.texts(b.id)).length, 1, 'no reminder');
  assert.deepEqual(await s.conversations.receive(b.id, 'hello?'), []);
  await s.close();
});
