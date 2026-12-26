import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreRig } from './helpers.js';

const reattempt = [{ kind: 'reattempt', payload: { date: '2026-12-28', slot: 'evening' } }];
const isWrite = (r) => r.method === 'POST';
// Long enough that only the injected fault, never a busy test machine, causes a timeout.
const TIMEOUT = Number(process.env.TEST_TMS_TIMEOUT_MS || 1500);

for (const mode of ['drop-after', '500-after', '500-before', 'hang-after']) {
  test(`100 shipments, first response lost (${mode}): exactly one re-attempt each`, async (t) => {
    const rig = await coreRig({ count: 100, fault: (r) => (isWrite(r) && r.nth === 1 ? mode : undefined), timeoutMs: TIMEOUT });
    t.after(rig.close);
    const outbox = rig.newOutbox();
    const results = await Promise.all(rig.ndrs.map(async (ndr) => {
      const id = await rig.decide(ndr, reattempt);
      return outbox.settle(id, 1);
    }));
    assert.ok(results.every((r) => r.settled && r.writes[0].status === 'confirmed'));
    for (const ndr of rig.ndrs) {
      assert.equal(rig.tms.applied(ndr.awb, 'reattempt'), 1);
      const keys = rig.tms.requests.filter((r) => isWrite(r) && r.path.includes(`/${ndr.awb}/`)).map((r) => r.key);
      assert.equal(keys.length, 2, 'one lost response, one resend');
      assert.equal(new Set(keys).size, 1, 'a resend must reuse its key');
    }
  });
}
