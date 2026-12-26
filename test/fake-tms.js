import http from 'node:http';

/**
 * An in-memory TMS that misbehaves on demand. Its normal answers copy the live
 * sandbox, as recorded in docs/tms-findings.md.
 * `fault(info)` returns one of:
 *   undefined    behave
 *   '500-before' fail without applying the write
 *   '500-after'  apply the write, then return a 500
 *   'drop-after' apply the write, then cut the connection
 *   'hang-after' apply the write, then never answer
 *   '429'        rate limited, Retry-After 1
 */
export async function startFakeTms({ ndrs = [], fault = () => undefined, pincodes = {} } = {}) {
  const shipments = new Map(ndrs.map((n) => [n.awb, {
    awb: n.awb, status: 'NDR', address: { ...n.address }, payment_mode: n.payment_mode,
    payment_link: null, next_attempt: null, opted_out: false, timeline: [],
  }]));
  const seen = new Map();
  const requests = [];
  const state = { fault, shipments, requests };

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://tms');
    const body = raw ? JSON.parse(raw) : null;
    const key = req.headers['idempotency-key'];
    const info = { method: req.method, path: url.pathname, key, body, at: Date.now() };
    requests.push(info);
    info.nth = requests.filter((r) => r.method === info.method && r.path === info.path).length;

    const send = (status, json, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(json));
    };
    const fail = (status, code) => send(status, { error: { code, message: code } });
    const mode = state.fault(info);
    if (mode === '429') return send(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '1' });
    if (mode === '500-before') return fail(500, 'INTERNAL');

    if (req.method === 'GET') {
      if (url.pathname === '/v1/ndr') {
        const awb = url.searchParams.get('awb');
        const page = Number(url.searchParams.get('page') || 1);
        const per = Number(url.searchParams.get('per_page') || 50);
        const all = awb ? ndrs.filter((n) => n.awb === awb) : ndrs;
        const data = all.slice((page - 1) * per, page * per);
        return send(200, { data, page, next_page: page * per < all.length ? page + 1 : null });
      }
      const pin = url.pathname.match(/^\/v1\/pincodes\/(\d+)$/);
      if (pin) {
        const hit = pincodes[pin[1]];
        return send(200, { pincode: pin[1], valid: pin[1].length === 6, serviceable: !!hit });
      }
      const ship = shipments.get(url.pathname.split('/')[3]);
      return ship ? send(200, ship) : fail(404, 'NOT_FOUND');
    }

    if (url.pathname === '/v1/sandbox/ndr') {
      const made = makeNdr({ reason_code: body.reason_code, customer: { name: body.customer_name, phone: '9000000001', preferred_language: body.language } });
      ndrs.push(made);
      shipments.set(made.awb, { awb: made.awb, status: 'NDR', address: made.address, payment_mode: 'COD', timeline: [] });
      return send(201, made);
    }
    const [, , , awb, action] = url.pathname.split('/');
    const ship = shipments.get(awb);
    if (!ship) return fail(404, 'NOT_FOUND');
    let reply = key && seen.get(key);
    if (!reply) {
      if (action === 'reattempt' && ship.opted_out) return fail(409, 'OPTED_OUT');
      if (action === 'reattempt') Object.assign(ship, { status: 'REATTEMPT_SCHEDULED', next_attempt: { date: body.date, slot: body.slot } });
      if (action === 'address') ship.address = { ...ship.address, ...body };
      if (action === 'payment-mode') Object.assign(ship, { payment_mode: 'PREPAID_PENDING', payment_link: `https://pay.test/${awb}` });
      if (action === 'rto') ship.status = 'RTO_CONFIRMED';
      if (action === 'opt-out') ship.opted_out = true;
      ship.timeline.push({ type: action, body });
      reply = { ...ship, timeline: undefined };
      if (key) seen.set(key, reply);
    }
    if (mode === '500-after') return fail(500, 'INTERNAL');
    if (mode === 'drop-after') return req.socket.destroy();
    if (mode === 'hang-after') return undefined;
    return send(200, reply);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.applied = (awb, type) => shipments.get(awb).timeline.filter((e) => e.type === type).length;
  state.close = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return state;
}

let counter = 0;
export function makeNdr(overrides = {}) {
  const n = ++counter;
  return {
    ndr_id: `NDRT${n}`, awb: `DLVT${n}`, brand: 'Plum', reason_code: 'CUSTOMER_NOT_REACHABLE',
    courier_remark: 'Phone switched off, no answer at door', attempt_no: 1, attempted_at: new Date().toISOString(),
    payment_mode: 'COD', cod_amount: 499,
    customer: { name: 'Test Customer', phone: `90000${String(n).padStart(5, '0')}`, preferred_language: null },
    address: { line1: '12, Test Lane', city: 'Mumbai', pincode: '400013' },
    items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }], ...overrides,
  };
}
