import { PRIORITY } from './limiter.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class TmsError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = 'TmsError';
    this.status = status;
    this.code = code;
  }
}

/** Exponential backoff with jitter, so retries from many chats spread out. */
export const backoff = (attempt, baseMs = 500, maxMs = 8000) =>
  Math.min(maxMs, baseMs * 2 ** (attempt - 1)) * (0.5 + Math.random() / 2);

/**
 * TMS client for one key.
 * Reads are safe to repeat, so they retry here. A write makes ONE request and
 * reports what is known about it; only the outbox decides whether to resend.
 */
export function createTmsClient({ baseUrl, apiKey, limiter, timeoutMs = 7000, retryBaseMs = 500, readAttempts = 5 }) {
  async function request(method, path, { body, headers, priority }) {
    await limiter.take(priority);
    try {
      const res = await fetch(baseUrl + path, {
        method,
        headers: {
          authorization: `Bearer ${apiKey}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* a non-JSON body is treated as empty */ }
      const seconds = Number(res.headers.get('retry-after'));
      const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 5000;
      if (res.status === 429) limiter.pause(retryAfterMs);
      return { status: res.status, body: json, retryAfterMs };
    } catch (err) {
      // Timeout or dropped connection: the request may or may not have landed.
      return { status: 0, body: null, error: err.name };
    }
  }

  async function read(path, priority = PRIORITY.live) {
    let last;
    for (let attempt = 1; attempt <= readAttempts; attempt++) {
      last = await request('GET', path, { priority });
      if (last.status >= 200 && last.status < 300) return last.body;
      const retryable = last.status === 0 || last.status === 429 || last.status >= 500;
      if (!retryable) break;
      if (last.status !== 429 && attempt < readAttempts) await sleep(backoff(attempt, retryBaseMs));
    }
    throw new TmsError(last.body?.error?.message || last.error || `TMS returned ${last.status}`, {
      status: last.status,
      code: last.body?.error?.code,
    });
  }

  async function write(awb, kind, payload, idempotencyKey) {
    const res = await request('POST', `/v1/shipments/${encodeURIComponent(awb)}/${kind}`, {
      body: payload,
      headers: { 'idempotency-key': idempotencyKey },
      priority: PRIORITY.write,
    });
    return { ...res, result: classifyWrite(res.status) };
  }

  return {
    listNdrs: ({ page = 1, perPage = 50, status = 'open' } = {}) =>
      read(`/v1/ndr?status=${status}&page=${page}&per_page=${perPage}`, PRIORITY.sync),
    findNdr: (awb) => read(`/v1/ndr?awb=${encodeURIComponent(awb)}`),
    getShipment: (awb) => read(`/v1/shipments/${encodeURIComponent(awb)}`),
    getPincode: (pincode) => read(`/v1/pincodes/${encodeURIComponent(pincode)}`),
    /** Sandbox only: makes a fresh failed delivery. Repeating it is harmless, so it retries like a read. */
    async createTestNdr(body) {
      for (let attempt = 1; ; attempt++) {
        const res = await request('POST', '/v1/sandbox/ndr', { body, priority: PRIORITY.live });
        if (res.status >= 200 && res.status < 300) return res.body;
        if (attempt === readAttempts) throw new TmsError(`TMS returned ${res.status}`, { status: res.status });
        if (res.status !== 429) await sleep(backoff(attempt, retryBaseMs));
      }
    },
    write,
  };
}

/** A 5xx or a lost response means "unknown", never "failed". */
export function classifyWrite(status) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 429) return 'limited';
  if (status === 409) return 'conflict';
  if (status === 401 || status === 403) return 'auth';
  if (status >= 400 && status < 500) return 'rejected';
  return 'unknown';
}
