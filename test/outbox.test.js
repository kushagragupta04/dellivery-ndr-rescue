import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreRig } from './helpers.js';

const reattempt = [{ kind: 'reattempt', payload: { date: '2026-12-28', slot: 'evening' } }];
const isWrite = (r) => r.method === 'POST';
const statusOf = async (rig, id) =>
  (await rig.db.query('select status from outbox where conversation_id = $1 order by version, step', [id])).rows.map((r) => r.status);

test('every response lost: the read-back proves the write, still one re-attempt', async (t) => {
  const rig = await coreRig({ fault: (r) => (isWrite(r) ? 'drop-after' : undefined) });
  t.after(rig.close);
  const id = await rig.decide(rig.ndrs[0], reattempt);
  assert.equal((await rig.newOutbox().settle(id, 1)).writes[0].status, 'confirmed');
  assert.equal(rig.tms.applied(rig.ndrs[0].awb, 'reattempt'), 1);
});

test('the write never lands: it goes to a human, never to "done"', async (t) => {
  const rig = await coreRig({ fault: (r) => (isWrite(r) ? '500-before' : undefined) });
  t.after(rig.close);
  const id = await rig.decide(rig.ndrs[0], reattempt);
  assert.equal((await rig.newOutbox().settle(id, 1)).writes[0].status, 'needs_human');
});

test('restart in the middle of a write: a new process resends with the same key', async (t) => {
  const rig = await coreRig({ fault: (r) => (isWrite(r) && r.nth === 1 ? 'hang-after' : undefined), timeoutMs: 2000 });
  t.after(rig.close);
  const ndr = rig.ndrs[0];
  const id = await rig.decide(ndr, reattempt);
  const { rows } = await rig.db.query('select id from outbox');
  rig.newOutbox().attempt(rows[0].id).catch(() => {}); // the "old" process: applied, no answer yet
  while (!rig.tms.applied(ndr.awb, 'reattempt')) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(await statusOf(rig, id), ['sending']);
  await new Promise((r) => setTimeout(r, 20));
  await rig.newOutbox({ claimTimeoutMs: 10 }).sweep();
  assert.deepEqual(await statusOf(rig, id), ['confirmed']);
  assert.equal(rig.tms.applied(ndr.awb, 'reattempt'), 1);
  await new Promise((r) => setTimeout(r, 2100)); // let the old request time out before closing
});

test('saving the same decision twice creates one write', async (t) => {
  const rig = await coreRig();
  t.after(rig.close);
  const id = await rig.decide(rig.ndrs[0], reattempt);
  await rig.decide(rig.ndrs[0], reattempt, 1, id);
  const outbox = rig.newOutbox();
  await Promise.all([outbox.settle(id, 1), outbox.settle(id, 1), outbox.sweep()]);
  assert.equal(rig.tms.requests.filter(isWrite).length, 1);
});

test('two writes in one decision run in order, and a rejected first step stops the second', async (t) => {
  const rig = await coreRig({ count: 2 });
  t.after(rig.close);
  const both = [{ kind: 'address', payload: { line1: 'B-17', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' } }, ...reattempt];
  const ok = await rig.decide(rig.ndrs[0], both);
  await rig.newOutbox().settle(ok, 1);
  assert.deepEqual(rig.tms.shipments.get(rig.ndrs[0].awb).timeline.map((e) => e.type), ['address', 'reattempt']);

  rig.tms.shipments.delete(rig.ndrs[1].awb); // the TMS now answers 404
  const bad = await rig.decide(rig.ndrs[1], both);
  await rig.newOutbox().settle(bad, 1);
  assert.deepEqual(await statusOf(rig, bad), ['rejected', 'needs_human']);
});

test('rate limited: waits for Retry-After, then writes once', async (t) => {
  const rig = await coreRig({ fault: (r) => (isWrite(r) && r.nth === 1 ? '429' : undefined) });
  t.after(rig.close);
  const id = await rig.decide(rig.ndrs[0], reattempt);
  const from = Date.now();
  assert.equal((await rig.newOutbox().settle(id, 1)).writes[0].status, 'confirmed');
  assert.ok(Date.now() - from >= 950);
  assert.equal(rig.tms.applied(rig.ndrs[0].awb, 'reattempt'), 1);
});

test('the timeline cannot be edited, and keys are not stored in the clear', async (t) => {
  const rig = await coreRig();
  t.after(rig.close);
  await rig.decide(rig.ndrs[0], reattempt);
  await assert.rejects(rig.db.query('update timeline set type = $1', ['x']), /append-only/);
  await assert.rejects(rig.db.query('delete from timeline'), /append-only/);
  const { rows } = await rig.db.query('select * from tenants');
  assert.ok(!JSON.stringify(rows).includes('key-under-test'));
});

const everyKind = [
  ['reattempt', { date: '2026-12-28', slot: 'evening' }],
  ['address', { line1: 'B-17, Test Road', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' }],
  ['payment-mode', { mode: 'prepaid' }],
  ['rto', { reason: 'Customer refused' }],
  ['opt-out', {}],
];
for (const [kind, payload] of everyKind) {
  test(`read-back recognises a finished ${kind} when every response is lost`, async (t) => {
    const rig = await coreRig({ fault: (r) => (isWrite(r) ? '500-after' : undefined), outbox: { maxAttempts: 2 } });
    t.after(rig.close);
    const id = await rig.decide(rig.ndrs[0], [{ kind, payload }]);
    assert.equal((await rig.newOutbox().settle(id, 1)).writes[0].status, 'confirmed');
    assert.equal(rig.tms.applied(rig.ndrs[0].awb, kind), 1);
  });
}

test('a write refused because the customer opted out is final, not a retry or a handover', async (t) => {
  const rig = await coreRig();
  t.after(rig.close);
  const ndr = rig.ndrs[0];
  const id = await rig.decide(ndr, [{ kind: 'opt-out', payload: {} }]);
  await rig.newOutbox().settle(id, 1);
  await rig.decide(ndr, reattempt, 2, id);
  const { writes } = await rig.newOutbox().settle(id, 2);
  assert.deepEqual([writes[0].status, writes[0].last_error], ['rejected', 'OPTED_OUT']);
  assert.equal(rig.tms.applied(ndr.awb, 'reattempt'), 0);
});
