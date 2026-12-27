import { expect, test } from 'vitest';
import { delayFrom, timeFrom } from '../src/worker/clock';

test.each([
  ['at 5 pm', '17:00'], ['at 5', '17:00'], ['at 10', '10:00'], ['at 8', '08:00'], ['at 7', '19:00'], ['at 12', '12:00'],
  ['5:30 pm', '17:30'], ['7.45 am', '07:45'], ['at 17:15', '17:15'], ['12 am', '00:00'], ['12 pm', '12:00'], ['10 am to 12 pm', '10:00'], ['5pm', '17:00'], ['5 p.m.', '17:00'],
  ['five in the evening', '17:00'], ["nine o'clock", '09:00'], ['half past 4', '16:30'], ['quarter to 6 pm', '17:45'], ['quarter past 9 am', '09:15'],
  ['शाम 5 बजे', '17:00'], ['शाम को पाँच बजे', '17:00'], ['सुबह 7 बजे', '07:00'], ['रात 9 बजे', '21:00'], ['रात 2 बजे', '02:00'], ['दोपहर 12 बजे', '12:00'], ['दोपहर 2 बजे', '14:00'],
  ['साढ़े 5 बजे', '17:30'], ['सवा दस बजे', '10:15'], ['पौने 6 बजे', '17:45'], ['डेढ़ बजे', '13:30'], ['ढाई बजे', '14:30'], ['५ बजे', '17:00'], ['5 baje', '17:00'],
  ['Remind me tomorrow at 5', '17:00'], ['on 5 January at 6 pm', '18:00'], ['in the evening to ask about 2 tests', '18:00'], ['कल सुबह 10 बजे याद दिलाना', '10:00'], ['check on her tonight', '20:00'],
  ['noon', '12:00'], ['in the morning', '10:00'], ['सुबह', '10:00'], ['afternoon', '14:00'], ['शाम को', '18:00'], ['tonight', '20:00'], ['रात को', '20:00'],
])('%s is %s', (words, time) => {
  expect(timeFrom(words)).toBe(time);
});

test.each(['', 'class 5', '5', 'someone', 'at 45', 'in 2 hours', '2 घंटे बाद', 'at home', '2 to go', 'next week', 'at 5:75 pm'])('%j is not a time', (words) => {
  expect(timeFrom(words)).toBeNull();
});

test.each([
  ['in 2 hours', 120], ['in half an hour', 30], ['in an hour', 60], ['after 45 minutes', 45], ['2 घंटे बाद', 120], ['आधे घंटे में', 30], ['एक घंटे बाद', 60], ['डेढ़ घंटे में', 90],
])('%s is a delay', (words, minutes) => {
  expect(delayFrom(words)).toBe(minutes * 60_000);
});
test.each(['at 5 pm', 'for hours', ''])('%j is no delay', (words) => { expect(delayFrom(words)).toBeNull(); });
