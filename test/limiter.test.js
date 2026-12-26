import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Limiter, PRIORITY } from '../src/tms/limiter.js';

/** A clock that only moves when told to, so an hour of traffic runs instantly. */
function fakeClock() {
  let now = 0;
  const timers = [];
  return {
    now: () => now,
    setTimer: (fn, ms) => { timers.push({ at: now + ms, fn }); return timers.length; },
    async advanceTo(end) {
      for (;;) {
        await new Promise(setImmediate);
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > end) break;
        const t = timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
  };
}

test('no 60-second window ever holds more than 30 calls', async () => {
  const clock = fakeClock();
  const limiter = new Limiter(clock);
  const sent = [];
  for (let i = 0; i < 120; i++) limiter.take().then(() => sent.push(clock.now()));
  await clock.advanceTo(300000);
  assert.equal(sent.length, 120);
  for (const start of sent) {
    assert.ok(sent.filter((t) => t >= start && t < start + 60000).length <= 30);
  }
});

test('writes leave the queue before reads, reads before sync', async () => {
  const clock = fakeClock();
  const limiter = new Limiter({ ...clock, burst: 1 });
  const order = [];
  limiter.take(PRIORITY.live).then(() => order.push('first'));
  limiter.take(PRIORITY.sync).then(() => order.push('sync'));
  limiter.take(PRIORITY.live).then(() => order.push('live'));
  limiter.take(PRIORITY.write).then(() => order.push('write'));
  await clock.advanceTo(60000);
  assert.deepEqual(order, ['first', 'write', 'live', 'sync']);
});

test('a 429 pauses everything for Retry-After', async () => {
  const clock = fakeClock();
  const limiter = new Limiter(clock);
  limiter.pause(10000);
  let at = null;
  limiter.take().then(() => { at = clock.now(); });
  await clock.advanceTo(9999);
  assert.equal(at, null);
  await clock.advanceTo(20000);
  assert.ok(at >= 10000);
});
