/** Counts hits per key in a fixed window. Enough for one instance; it resets on restart. */
export function createRateLimit({ max, windowMs, now = Date.now }) {
  const hits = new Map();
  return function allow(key) {
    const t = now();
    if (hits.size > 5000) for (const [k, h] of hits) if (h.until <= t) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.until <= t) { hits.set(key, { count: 1, until: t + windowMs }); return true; }
    h.count += 1;
    return h.count <= max;
  };
}
