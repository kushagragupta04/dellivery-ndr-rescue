import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAddress } from '../src/agent/address.js';
import { bookingProblem, nearestBooking, resolveDay, today } from '../src/agent/dates.js';
import { detectLanguage, readWithRules as read } from '../src/agent/rules.js';

const SATURDAY = new Date('2026-12-26T06:30:00Z');
const check = (name, cases, get) => test(name, () => {
  for (const [text, want] of cases) assert.deepEqual(get(text), want, text);
});

check('STOP is an opt-out; anger and look-alikes are not', [
  ['STOP', true], ['stop.', true], ['Stop!!', true], ['please stop', true], ['STOP STOP', true], ['unsubscribe', true],
  ['stop bhejna band karo', true], ['message mat bhejo', true], ["don't message me again", true], ['stop calling me you idiots', true],
  ['मैसेज मत भेजो', true], ['मैसेज भेजना बंद करो', true], ['மெசேஜ் அனுப்பாதீர்கள்', true],
  ['You people are useless idiots, stop wasting my time', false], ['near the bus stop', false], ['Flat 4, Stop Road', false],
  ['Pagal ho kya, baar baar message kyun', false], ['परेशान मत करो', false], ['फ़ोन बंद था', false], ['phone band tha', false],
], (t) => read(t).stop);

check('days: tense, negation, weekdays and counts', [
  ['kal shaam', { offset: 1 }], ['kal ghar pe nahi tha, parso aa jao', { offset: 2 }], ['कल घर पर नहीं था, परसों आइए', { offset: 2 }],
  ['Haan, but Monday not Tuesday', { weekday: 1 }], ['not tomorrow, Tuesday', { weekday: 2 }], ['kal nahi, parso', { offset: 2 }],
  ['day after tomorrow', { offset: 2 }], ['நாளை மறுநாள் மாலை', { offset: 2 }], ['நாளைக்கு காலை', { offset: 1 }],
  ['5 days from now', { offset: 5 }], ['do din baad', { offset: 2 }], ['in 3 days', { offset: 3 }], ['28 Dec please', { dayOfMonth: 28 }],
  ['सोमवार को', { weekday: 1 }], ['B-17, 2nd Cross', null], ['Tuesday not Monday', { weekday: 2 }], ['திங்கள் மாலை', { weekday: 1 }], ['Aaj match kaun jeeta?', null], ['aaj shaam ko aa jao', { offset: 0 }],
  ['House 14, 2nd Cross, Kamaraj Nagar, near SBI ATM, pincode 400021', null],
], (t) => read(t).day);

check('slots, including clock times', [
  ['after 6 pm', 'evening'], ['5 baje', 'evening'], ['10 am', 'morning'], ['12 baje', 'afternoon'], ['subah 10 baje', 'morning'],
  ['Good morning, come tomorrow evening', 'evening'], ['afternoon', 'afternoon'], ['இரவு', 'evening'], ['kal', null],
], (t) => read(t).slot);

check('a clear yes, and what only looks like one', [
  ['Yes, correct', true], ['ok', true], ['haan', true], ['👍', true], ['ஆம், சரி', true], ['जी हाँ', true],
  ['yes?', false], ['not correct', false], ['yes but change the time', false], ['sahi nahi hai', false], ['no', false],
], (t) => read(t).yes);

check('cancel, discount and prepaid', [
  ["Don't cancel, I want it", ''], ['cancel mat karo', ''], ['Cancel my order', 'cancel'], ['रद्द कीजिए', 'cancel'], ['return', 'cancel'],
  ['Pehle refund do phir lunga', 'discount'], ['free delivery do', 'discount'], ['Send UPI link', 'prepaid'], ['வேண்டாம்', 'cancel'],
  ['I do not want it tomorrow, come Monday evening', ''],
], (t) => { const r = read(t); return ['cancel', 'discount', 'prepaid'].filter((k) => r[k]).join('+'); });

check('language, and messages too short to tell', [
  ['Deliver tomorrow evening', 'en'], ['kal shaam ko bhej do', 'hinglish'], ['कल शाम', 'hi'], ['நாளை', 'ta'], ['naalaikku vaanga', 'ta'], ['UPI se de dunga', 'hinglish'], ['I will pay by UPI', 'en'],
  ['ok', null], ['STOP', null], ['400021', null], ['yes', null],
], detectLanguage);

test('addresses', () => {
  const p = (t) => { const { line1, landmark, pincode, badPincode } = parseAddress(t); return [line1, landmark, pincode, badPincode]; };
  assert.deepEqual(p('Flat 302, Shanti Apartments near SBI ATM 400 021'), ['Flat 302, Shanti Apartments', 'SBI ATM', '400021', null]);
  assert.deepEqual(p('पता: 12, गांधी रोड, मंदिर के पास, पिनकोड ४०००२१'), ['12, गांधी रोड', 'मंदिर', '400021', null]);
  assert.deepEqual(p('my address is 12, St. Mary Road, opposite City Mall, pin 4 0 0 0 2 1'), ['12, St. Mary Road', 'City Mall', '400021', null]);
  assert.deepEqual(p('40002'), [null, null, null, '40002']);
  assert.deepEqual(p('Sorry, it is 400021'), [null, null, '400021', null]);
  assert.deepEqual(p('call me on 9876543210'), [null, null, null, null]);
  assert.deepEqual(p('after 6 pm'), [null, null, null, null]);
  assert.deepEqual(p('Tomorrow evening, B-17, Green Park, near Sunday Market, 110016'), ['B-17, Green Park', 'Sunday Market', '110016', null]);
});

test('an address is saved without the sentence around it', () => {
  for (const [text, line1] of [
    ['You have the wrong flat. Please make it Flat 9C, Lotus Towers, opposite the metro station, 560038', 'Flat 9C, Lotus Towers'],
    ['Please change it to House 12, Gandhi Road, near post office, 400021', 'House 12, Gandhi Road'],
    ['No no, that is old. New address: B-4, Sai Kripa, behind temple, 411021', 'B-4, Sai Kripa'],
    ['The courier went to the wrong house! Deliver to 22 Park Street, near the lake, 560038', '22 Park Street'],
    ['I have moved. Now I stay at Flat 5, Dr. Ambedkar Road, near bank, 400021', 'Flat 5, Dr. Ambedkar Road'],
    ['Sorry for the confusion. Update it to 7/3 St. Marks Road, next to SBI, 560038', '7/3 St. Marks Road'],
    ['Galat address hai. Naya address 12 MG Road, bank ke paas, 411021 hai', '12 MG Road'],
    ['Yeh purana address hai. Flat 8, Rose Villa, school ke samne, 400021 kar do', 'Flat 8, Rose Villa'],
    ['bhai galat ghar pe gaye the, sahi pata hai 55 Tilak Road, hospital ke samne, 411021', '55 Tilak Road'],
    ['H. No. 23, Gali No. 4, near water tank, 110016', 'H. No. 23, Gali No. 4'],
    ['Flat. 9, Correct Road, near bank, 400021', 'Flat. 9, Correct Road'],
    ['St. Marks Road 7, near bank, 560038', 'St. Marks Road 7'],
  ]) assert.equal(parseAddress(text).line1, line1, text);
});

test('dates are Indian dates, and only bookable ones are offered', () => {
  assert.equal(today(new Date('2026-12-27T19:00:00Z')), '2026-12-28'); // 00:30 IST on Monday
  assert.equal(resolveDay({ offset: 1 }, new Date('2026-12-27T19:00:00Z')), '2026-12-29');
  assert.equal(bookingProblem('2026-12-27', 'evening', SATURDAY), 'sunday');
  assert.equal(bookingProblem('2026-12-30', 'evening', SATURDAY), 'too_far');
  assert.equal(bookingProblem('2026-12-26', 'morning', SATURDAY), 'past'); // the live TMS would accept this
  assert.deepEqual(nearestBooking('2026-12-27', 'evening', SATURDAY), { date: '2026-12-28', slot: 'evening' });
  assert.deepEqual(nearestBooking('2026-12-31', 'morning', SATURDAY), { date: '2026-12-29', slot: 'morning' });
});
