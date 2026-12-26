import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { startService } from '../eval/harness.js';
import { decide } from '../src/agent/decide.js';
import { createModel, toReading } from '../src/agent/model.js';
import { needsModel } from '../src/agent/reader.js';
import { readWithRules } from '../src/agent/rules.js';
import { TEMPLATES } from '../src/agent/templates/index.js';
import { allowedLanguage, brandPolicy, checkBrandFiles } from '../src/brands.js';
import { redact } from '../src/safety/log.js';
import { maskForModel, mayHoldAddress } from '../src/safety/mask.js';
import { findPromise } from '../src/safety/promises.js';
import { makeNdr } from './fake-tms.js';

const shipment = {
  awb: 'DLVT1000', customer: { name: 'Kavya Sharma', phone: '9167021521' },
  address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' },
};

test('nothing personal survives masking', () => {
  const cases = [
    'Call me on 9167021521', 'call +91 91670 21521 please', 'mera number ९१६७०२१५२१ hai', 'என் எண் ௯௧௬௭௦௨௧௫௨௧',
    'I am Kavya Sharma, mail kavya.s@example.com', 'kavya here, order DLVT1000', 'I moved from 108, Civil Lines', 'I live in Mumbai 4 0 0 0 1 3',
    'It is B-17, Green Park, near SBI ATM, pincode 400021',
  ];
  for (const text of cases) {
    const masked = maskForModel(text, shipment);
    assert.doesNotMatch(masked, /kavya|sharma|example\.com|DLVT1000|civil lines|mumbai|B-17|green park|SBI/i, masked);
    assert.doesNotMatch(masked, /\d(?:[ -]?\d){3,}/, masked);
  }
  assert.equal(maskForModel('whenever works for you folks', shipment), 'whenever works for you folks');
});

test('a message that may hold an address is never sent', () => {
  assert.ok(mayHoldAddress('Green Park wali building', 'line1'));
  assert.ok(mayHoldAddress('near the temple', 'day'));
  for (const t of ['Tomorrow 12 Sunrise Villas', 'come to 14 Rosewood tomorrow evening', 'deliver to 7 Lakeview on friday']) assert.ok(mayHoldAddress(t, 'day'), t);
  for (const t of ['whenever works for you folks', 'after 6 pm on 24 dec', 'call 9167021521']) assert.ok(!mayHoldAddress(t, 'day'), t);
});

test('logs hide keys, phones and emails', () => {
  assert.equal(redact('9167021521 a@b.co Bearer abc123'), '[phone] [email] [key]');
});

test('promises are caught in four languages; refusals are not', () => {
  for (const t of ['We will refund you today', 'You get 10% off', 'I will give free delivery', '₹50 off next time', 'Paise wapas mil jayenge', 'आपको छूट मिलेगी', 'உங்களுக்கு தள்ளுபடி தருகிறோம்', 'I cannot call you. You will get a refund']) assert.ok(findPromise(t), t);
  for (const t of ['I cannot offer a discount or refund', 'We will come on Monday evening', 'Main discount nahi de sakta']) assert.equal(findPromise(t), null, t);
});

test('no template promises anything', () => {
  const p = { hello: 'Hi', brand: 'Plum', item: 'Kurta', when: 'Monday', parts: ['x'], address: 'x', contact: 'x', pincode: '400001', date: '2026-12-28' };
  for (const [language, set] of Object.entries(TEMPLATES)) {
    assert.deepEqual(Object.keys(set), Object.keys(TEMPLATES.en), language);
    for (const [key, t] of Object.entries(set)) {
      const texts = typeof t === 'object' ? Object.values(t) : [typeof t === 'function' ? t(p) : t];
      for (const text of texts) assert.equal(findPromise(text), null, `${language} ${key}`);
    }
  }
});

test('brand files: tone, languages, allowed actions', async () => {
  assert.equal(brandPolicy('The Souled Store').tone, 'friendly');
  assert.equal(brandPolicy('A new brand').tone, 'neutral');
  const strict = brandPolicy('Example Restricted');
  assert.deepEqual(strict.allow, { reattempt: true, address: true, prepaid: false, rto: false });
  assert.equal(allowedLanguage(strict, 'ta'), 'en');
  assert.throws(() => checkBrandFiles({ x: { tone: 'rude' } }), /bad tone/);
  assert.throws(() => checkBrandFiles({ x: { greeting: 'Get 10% off' } }), /bad promise/);
  const result = await decide({
    conversation: { draft: { asked: 'still_want' }, state: 'collecting' }, shipment: makeNdr(), policy: strict,
    text: 'cancel it', reading: readWithRules('cancel it'), now: new Date(), isServiceable: async () => true,
  });
  assert.equal(result.state, 'handed_over');
  assert.equal(result.writes, undefined);
});

test('the model is asked only when the rules cannot tell', () => {
  const asks = (t) => needsModel(readWithRules(t), t);
  assert.ok(!asks('STOP') && !asks('yes') && !asks('Kal shaam ko bhej do') && !asks('cancel it'));
  assert.ok(asks('whenever works for you folks'));
});

test('a bad model answer is thrown away', () => {
  const good = { language: 'en', intents: ['yes', 'no'], day: 'monday', slot: 'none' };
  assert.deepEqual(toReading(good).day, { weekday: 1 });
  assert.equal(toReading(good).yes, false, 'yes and no together is not a yes');
  assert.equal(toReading({ ...good, day: '2027-01-01' }), null);
  assert.equal(toReading({ ...good, slot: 'midnight' }), null);
  assert.equal(toReading(null), null);
});

// --- The whole path, with a stand-in for Gemini ---------------------------
let service, gemini, mode, prompts;
const TWO = Array.from({ length: 3 }, () => makeNdr({ customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' } }));
before(async () => {
  prompts = [];
  gemini = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    prompts.push(JSON.parse(raw).contents[0].parts[0].text);
    if (mode === 'down') { res.writeHead(503); return res.end('{}'); }
    const answer = { language: 'en', intents: [], day: 'day_after_tomorrow', slot: 'evening' };
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }], usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 30 } }));
  });
  await new Promise((r) => gemini.listen(0, '127.0.0.1', r));
  service = await startService({ ndrs: TWO, model: createModel({ apiKey: 'k', baseUrl: `http://127.0.0.1:${gemini.address().port}`, timeoutMs: 1000 }) });
});
after(async () => { gemini.closeAllConnections(); gemini.close(); await service.close(); });

test('the model labels, code decides, and the prompt is masked', async () => {
  mode = 'up';
  const { log } = await service.chat(TWO[0].awb, ['Kavya here, my cell is 9167021521, forty eight hours from this moment would suit', 'yes']);
  assert.match(log[1][0].text, /Thursday/);
  assert.deepEqual(service.tms.shipments.get(TWO[0].awb).timeline, [{ type: 'reattempt', body: { date: '2026-12-24', slot: 'evening' } }]);
  assert.equal(prompts.length, 1, 'the plain yes did not need the model');
  assert.doesNotMatch(prompts[0], /Kavya|9167021521/);
  const { rows } = await service.db.query('select masked_prompt, tokens_in, ok from llm_calls');
  assert.deepEqual(rows, [{ masked_prompt: prompts[0], tokens_in: 400, ok: true }]);
});

test('when the model is down the chat still works', async () => {
  mode = 'down';
  const { log } = await service.chat(TWO[1].awb, ['whenever works for you folks', 'tomorrow evening', 'yes']);
  assert.match(log[1][0].text, /only help with this delivery/);
  assert.equal(service.tms.applied(TWO[1].awb, 'reattempt'), 1);
});
