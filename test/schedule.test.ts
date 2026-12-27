import { expect, test } from 'vitest';
import type { Urgency } from '../src/shared/types';
import { allowedSlot, canNudge, dayTable, localDate, remindAt, taskAt } from '../src/worker/schedule';
import { ist, NOW } from './helpers';

const TZ = 'Asia/Kolkata';
const undated = (urgency: Urgency) => ({ eventDate: null, remind: 'after' as const, urgency });
const dated = (eventDate: string, remind: 'before' | 'after', eventTime: string | null = null) => ({ eventDate, eventTime, remind, urgency: 1 as Urgency });

test.each([
  ['dated, after', dated('2026-12-31', 'after'), NOW, '2027-01-01T12:00'],
  ['time known, after: 2 hours later', dated('2026-12-31', 'after', '17:00'), NOW, '2026-12-31T19:00'],
  ['time known, after, but it ends late', dated('2026-12-31', 'after', '20:00'), NOW, '2027-01-01T09:00'],
  ['already over today', dated('2026-12-26', 'after', '10:00'), NOW, '2026-12-27T12:00'],
  ['dated, before', dated('2026-12-31', 'before'), NOW, '2026-12-30T12:00'],
  ['noon has passed: 2 hours before', dated('2026-12-27', 'before', '15:00'), NOW, '2026-12-27T13:00'],
  ['2 hours before, but not before 9', dated('2026-12-27', 'before', '10:00'), NOW, '2026-12-27T09:00'],
  ['too early for 9: now', dated('2026-12-27', 'before', '07:00'), NOW, '2026-12-26T18:00'],
  ['too early for 9 and already night: still before it', dated('2026-12-27', 'before', '07:00'), ist('2026-12-26T22:00'), '2026-12-26T22:00'],
  ['dated, noon before already past', dated('2026-12-26', 'before'), NOW, '2026-12-26T18:00'],
  ['today', undated(3), NOW, '2026-12-26T20:00'],
  ['today, but late', undated(3), ist('2026-12-26T20:30'), '2026-12-27T09:00'],
  ['a day or two', undated(2), NOW, '2026-12-27T12:00'],
  ['this week', undated(1), NOW, '2026-12-30T12:00'],
])('%s', (_name, item, now, expected) => {
  expect(remindAt(item, now, TZ)).toBe(ist(expected));
});

test('"when you next talk" has no reminder', () => {
  expect(remindAt(undated(0), NOW, TZ)).toBeNull();
});

test('just after midnight the local date is used, not the UTC one', () => {
  const now = ist('2026-12-27T00:30');
  expect(localDate(now, TZ)).toBe('2026-12-27');
  expect(dayTable(now, TZ)[0]).toEqual({ date: '2026-12-27', weekday: 'Sunday' });
});

test('the day table covers today and the next 14 days', () => {
  const days = dayTable(NOW, TZ);
  expect(days).toHaveLength(15);
  expect(days[5]).toEqual({ date: '2026-12-31', weekday: 'Thursday' });
  expect(days[14]!.date).toBe('2027-01-09');
});

test('noon stays noon across a clock change', () => {
  const now = Date.parse('2027-03-13T12:00:00-05:00');
  expect(remindAt(undated(2), now, 'America/New_York')).toBe(Date.parse('2027-03-14T12:00:00-04:00'));
});

test.each([
  ['2026-12-26T21:00', '2026-12-27T09:00'],
  ['2026-12-27T03:00', '2026-12-27T09:00'],
  ['2026-12-26T20:59', '2026-12-26T20:59'],
  ['2026-12-26T09:00', '2026-12-26T09:00'],
])('quiet hours move %s to %s', (from, to) => {
  expect(allowedSlot(ist(from), TZ)).toBe(ist(to));
});

test.each([['11:59', false], ['12:00', true], ['20:59', true], ['21:00', false]])('a nudge at %s: %s', (time, ok) => {
  expect(canNudge(ist(`2026-12-27T${time}`), TZ)).toBe(ok);
});

test.each([
  ['2026-12-31', '17:00', 'It was earlier today and is over. Ask how it went.'],
  ['2026-12-30', null, 'It was yesterday and is over. Ask how it went.'],
  ['2026-12-28', '10:00', 'It was 3 days ago and is over. Ask how it went.'],
  ['2026-12-31', '20:00', 'It is later today and has not happened. Wish them well or ask if they are ready.'],
  ['2027-01-01', '09:00', 'It is tomorrow and has not happened. Wish them well or ask if they are ready.'],
  ['2027-01-04', null, 'It is in 4 days and has not happened. Wish them well or ask if they are ready.'],
  ['2026-12-31', null, 'It is today. Ask about it without saying whether it is over.'],
  [null, null, 'Its day is not known. If it is still to come, ask whether they are ready for it. If it is how someone is, ask how they are now. Never say it has happened.'],
])('on Thursday at 7 pm, for %s %s: %s', (date, time, words) => {
  expect(taskAt(ist('2026-12-31T19:00'), date, time, TZ)).toBe(words);
});
