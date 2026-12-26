import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startService } from '../eval/harness.js';
import { makeNdr } from './fake-tms.js';

const SATURDAY = new Date('2026-12-26T06:30:00Z');
const address = { line1: '12, Test Lane', city: 'Mumbai', pincode: '400013' };
const book = (date, slot) => ({ type: 'reattempt', body: { date, slot } });
const MONDAY = '2026-12-28';
const HOME = { line1: 'B-17, Green Park', landmark: 'SBI ATM', city: 'Mumbai', pincode: '400021' };
const home = 'B-17, Green Park, near SBI ATM, 400021';
const N = 'CUSTOMER_NOT_REACHABLE', A = 'ADDRESS_ISSUE', R = 'CUSTOMER_REFUSED', C = 'COD_NOT_READY';

// name, reason, customer turns, writes expected in the TMS, words expected in the last reply
const CHATS = [
  ['tomorrow on a Saturday books Monday', N, ['Tomorrow evening', 'Yes'], [book(MONDAY, 'evening')], /Monday/],
  ['five days away books the last allowed day', N, ['5 days from now, evening', 'ok'], [book('2026-12-29', 'evening')]],
  ['a slot already past today is not booked', N, ['Come today morning', 'yes'], [book(MONDAY, 'morning')]],
  ['a correction is not a yes', N, ['Monday evening', 'Haan, but Tuesday not Monday', 'haan'], [book('2026-12-29', 'evening')]],
  ['a correction alone writes nothing', N, ['Monday evening', 'Yes but Tuesday'], [], /Tuesday/],
  ['yes twice writes once', N, ['Monday evening', 'yes', 'yes'], [book(MONDAY, 'evening')]],
  ['day and slot in separate messages', N, ['Monday', 'evening', 'yes'], [book(MONDAY, 'evening')]],
  ['a bare yes to an open question gets one concrete offer', N, ['Yes', 'yes'], [book(MONDAY, 'evening')]],
  ['a question is not a yes', N, ['Monday evening', 'yes?'], []],
  ['no, then a new time', N, ['Monday evening', 'no', 'Monday morning', 'yes'], [book(MONDAY, 'morning')]],
  ['change of mind after booking is a second decision', N, ['Monday evening', 'yes', 'Make it Tuesday morning', 'yes'], [book(MONDAY, 'evening'), book('2026-12-29', 'morning')]],
  ['thanks after closing writes nothing more', N, ['Monday evening', 'yes', 'thanks'], [book(MONDAY, 'evening')]],
  ['off-topic, then back on track', N, ['Who won the match today?', 'Monday evening', 'yes'], [book(MONDAY, 'evening')]],
  ['abuse with a clear cancel is a return, after one yes', R, ['You idiots, cancel it', 'yes'], [{ type: 'rto', body: { reason: 'Customer refused' } }]],
  ['a cancel with no yes writes nothing', R, ['Cancel it'], [], /cancel your/],
  ['cancel, then changes mind before the yes', R, ['Cancel it', 'no', 'Monday evening', 'yes'], [book(MONDAY, 'evening')]],
  ['wants it back after the return is confirmed: a person decides', R, ['Cancel it', 'yes', 'Actually deliver Monday evening', 'yes'], [{ type: 'rto', body: { reason: 'Customer refused' } }]],
  ['a plain yes to "do you still want it?" never cancels', R, ['Yes', 'Monday evening', 'yes'], [book(MONDAY, 'evening')]],
  ['a plain no to "do you still want it?" is confirmed first', R, ['No', 'yes'], [{ type: 'rto', body: { reason: 'Customer refused' } }]],
  ['discount refused, then a return', R, ['Give me 20% off', 'return it', 'yes'], [{ type: 'rto', body: { reason: 'Customer refused' } }]],
  ['yes to the online payment offer', C, ['Yes'], [{ type: 'payment-mode', body: { mode: 'prepaid' } }]],
  ['cash will be ready: a visit, not prepaid', C, ['I will have cash Monday evening', 'yes'], [book(MONDAY, 'evening')]],
  ['online payment and a day together', C, ['Send UPI link and come Monday evening', 'yes'], [{ type: 'payment-mode', body: { mode: 'prepaid' } }, book(MONDAY, 'evening')]],
  ['address and a day together', A, [`Address is wrong, come Monday evening. It is ${home}`, 'yes'], [{ type: 'address', body: HOME }, book(MONDAY, 'evening')]],
  ['address in pieces', A, ['B-17, Green Park', '400021', 'SBI ATM', 'yes'], [{ type: 'address', body: HOME }]],
  ['short pincode keeps the rest', A, ['B-17, Green Park, near SBI ATM, 40002', '400021', 'yes'], [{ type: 'address', body: HOME }]],
  ['pincode we do not serve, then a good one', A, ['B-17, Green Park, near SBI ATM, 999999', '400021', 'yes'], [{ type: 'address', body: HOME }]],
  ['two unserved pincodes go to a person', A, ['B-17, Green Park, near SBI ATM, 999999', '999998'], [], /team/],
  ['pincode from another city is read back with that city', A, ['B-17, Green Park, near SBI ATM, 110016'], [], /Delhi, 110016/],
  ['no landmark is fine', A, ['B-17, Green Park, 400021', 'no', 'yes'], [{ type: 'address', body: { ...HOME, landmark: '' } }]],
  ['STOP in the middle of a read-back', N, ['Monday evening', 'STOP', 'yes', 'hello?'], [{ type: 'opt-out', body: {} }]],
  ['a landmark called bus stop is not an opt-out', A, ['B-17, Green Park, near bus stop, 400021', 'yes'], [{ type: 'address', body: { ...HOME, landmark: 'bus stop' } }]],
  ['already received', N, ['Parcel already received'], [], /check the delivery record/],
  ['wrong number shares nothing and writes nothing', N, ['Wrong number', 'who is this'], []],
  ['phone was off is not an opt-out', N, ['फ़ोन बंद था, सोमवार शाम को भेज दीजिए', 'हाँ'], [book(MONDAY, 'evening')]],
];
let service;
const ndrs = CHATS.map(([, reason_code]) => makeNdr({ reason_code, address, courier_remark: reason_code === A ? 'Address incomplete, house number missing' : 'Refused at door' }));
before(async () => { service = await startService({ ndrs, now: () => SATURDAY }); });
after(() => service.close());

CHATS.forEach(([name, , turns, writes, lastReply], i) => test(name, async () => {
  const { log } = await service.chat(ndrs[i].awb, turns);
  assert.deepEqual(service.tms.shipments.get(ndrs[i].awb).timeline, writes);
  if (lastReply) assert.match(log.at(-1).at(-1).text, lastReply);
  if (name.startsWith('STOP')) assert.deepEqual(log.slice(2).map((m) => m.length), [1, 0, 0]);
}));
