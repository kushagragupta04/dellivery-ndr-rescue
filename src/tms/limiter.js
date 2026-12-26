export const PRIORITY = { write: 0, live: 1, sync: 2 };

/**
 * Token bucket for one TMS key. The TMS allows 30 requests in a minute; a burst
 * of 5 plus a refill of 25 a minute can never put more than 30 in any 60 seconds.
 * Waiting calls leave the queue by priority, then in order of arrival.
 */
export class Limiter {
  constructor({ perMinute = 25, burst = 5, now = Date.now, setTimer = setTimeout } = {}) {
    Object.assign(this, { burst, now, setTimer });
    this.msPerToken = 60000 / perMinute;
    this.tokens = burst;
    this.refilledAt = now();
    this.pausedUntil = 0;
    this.queue = [];
    this.timer = null;
  }

  take(priority = PRIORITY.live) {
    return new Promise((resolve) => {
      const after = this.queue.findIndex((w) => w.priority > priority);
      this.queue.splice(after === -1 ? this.queue.length : after, 0, { priority, resolve });
      this.#drain();
    });
  }

  /** Called on a 429: nothing leaves until the TMS says so. */
  pause(ms) {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + ms);
    this.tokens = 0;
    this.refilledAt = this.pausedUntil;
  }

  #drain() {
    const now = this.now();
    if (now > this.refilledAt) {
      this.tokens = Math.min(this.burst, this.tokens + (now - this.refilledAt) / this.msPerToken);
      this.refilledAt = now;
    }
    // The epsilon stops float rounding from leaving 0.9999 of a token.
    while (this.queue.length && now >= this.pausedUntil && this.tokens >= 1 - 1e-9) {
      this.tokens = Math.max(0, this.tokens - 1);
      this.queue.shift().resolve();
    }
    if (!this.queue.length || this.timer) return;
    const forToken = (1 - this.tokens) * this.msPerToken;
    const wait = Math.max(1, Math.ceil(Math.max(this.refilledAt - now, 0) + forToken));
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.#drain();
    }, wait);
  }
}

/** Every chat that shares a TMS key must share its limiter. */
export function createLimiterPool(options) {
  const byKey = new Map();
  return (tenantId) => {
    if (!byKey.has(tenantId)) byKey.set(tenantId, new Limiter(options));
    return byKey.get(tenantId);
  };
}
