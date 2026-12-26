import { expect, test } from 'vitest';
import type { Urgency } from '../src/shared/types';
import { allowedSlot, dayTable, localDate, remindAt } from '../src/worker/schedule';
import { ist, NOW } from './helpers';

const TZ = 'Asia/Kolkata';
const undated = (urgency: Urgency) => ({ eventDate: null, remind: 'after' as const, urgency });
const dated = (eventDate: string, remind: 'before' | 'after') => ({ eventDate, remind, urgency: 1 as Urgency });

test.each([
  ['dated, after', dated('2026-12-31', 'after'), NOW, '2026-12-31T19:00'],
  ['dated, before', dated('2026-12-31', 'before'), NOW, '2026-12-30T19:00'],
  ['dated, evening before already past', dated('2026-12-26', 'before'), NOW, '2026-12-26T18:00'],
  ['today', undated(3), NOW, '2026-12-26T20:00'],
  ['today, but late', undated(3), ist('2026-12-26T20:30'), '2026-12-27T09:00'],
  ['a day or two', undated(2), NOW, '2026-12-27T19:00'],
  ['this week', undated(1), NOW, '2026-12-30T19:00'],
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

test('7 pm stays 7 pm across a clock change', () => {
  const now = Date.parse('2027-03-13T12:00:00-05:00');
  expect(remindAt(undated(2), now, 'America/New_York')).toBe(Date.parse('2027-03-14T19:00:00-04:00'));
});

test.each([
  ['2026-12-26T21:00', '2026-12-27T09:00'],
  ['2026-12-27T03:00', '2026-12-27T09:00'],
  ['2026-12-26T20:59', '2026-12-26T20:59'],
  ['2026-12-26T09:00', '2026-12-26T09:00'],
])('quiet hours move %s to %s', (from, to) => {
  expect(allowedSlot(ist(from), TZ)).toBe(ist(to));
});
