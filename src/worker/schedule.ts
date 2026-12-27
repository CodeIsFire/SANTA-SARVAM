import type { Urgency } from '../shared/types';

const HOUR = 3_600_000;
const QUIET_FROM = 21;
const QUIET_UNTIL = 9;
const NOON = 12;

function parts(t: number, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(t).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute), second: Number(p.second) };
}

export const localDate = (now: number, tz: string): string => parts(now, tz).date;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * HOUR).toISOString().slice(0, 10);
}

/** True for a real calendar date written YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

const WEEKDAYS = [
  /\bsunday\b|रविवार|इतवार|संडे/i,
  /\bmonday\b|सोमवार|मंडे/i,
  /\btuesday\b|मंगलवार|ट्यूसडे/i,
  /\bwednesday\b|बुधवार|वेडनेसडे/i,
  /\bthursday\b|गुरुवार|गुरूवार|बृहस्पतिवार|वीरवार|थर्सडे/i,
  /\bfriday\b|शुक्रवार|फ्राइडे/i,
  /\bsaturday\b|शनिवार|सैटरडे/i,
];

/**
 * Makes a date agree with the weekday someone said. Models sometimes miscount days,
 * so "Friday" becomes the nearest coming Friday, unless the words point to a later one.
 */
export function matchWeekday(date: string | null, words: string, today: string): string | null {
  const said = WEEKDAYS.flatMap((w, i) => (w.test(words) ? [i] : []));
  if (said.length !== 1) return date;
  const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
  const later = /\b(next|after|following)\b|अगले|अगली|बाद/i.test(words);
  if (date && weekday(date) === said[0] && (later || date === today)) return date;
  return addDays(today, (said[0]! - weekday(today) + 7) % 7 || 7);
}

export const atHour = (date: string, hour: number, tz: string): number => atTime(date, `${String(hour).padStart(2, '0')}:00`, tz);
export const atNoon = (date: string, tz: string): number => atHour(date, NOON, tz);
export const tomorrowNoon = (now: number, tz: string): number => atNoon(addDays(localDate(now, tz), 1), tz);

export const isTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** What a reminder heard at `t` should do. Decided here, because models compare dates badly. */
export function taskAt(t: number, date: string | null, time: string | null, tz: string): string {
  if (!date) return 'Its day is not known. If it is still to come, ask whether they are ready for it. If it is how someone is, ask how they are now. Never say it has happened.';
  const days = Math.round((Date.parse(date) - Date.parse(localDate(t, tz))) / (24 * HOUR));
  if (days === 0 && !time) return 'It is today. Ask about it without saying whether it is over.';
  const over = days < 0 || (days === 0 && atTime(date, time!, tz) <= t);
  if (over) return `It was ${days === 0 ? 'earlier today' : days === -1 ? 'yesterday' : `${-days} days ago`} and is over. Ask how it went.`;
  return `It is ${days === 0 ? 'later today' : days === 1 ? 'tomorrow' : `in ${days} days`} and has not happened. Wish them well or ask if they are ready.`;
}

/** The instant when clocks in `tz` show `time` (HH:MM) on `date`. */
export function atTime(date: string, time: string, tz: string): number {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let t = wanted;
  // Two passes settle the offset, including next to a clock change.
  for (let i = 0; i < 2; i++) {
    const p = parts(t, tz);
    const shown = Date.parse(`${p.date}T00:00:00Z`) + p.hour * HOUR + p.minute * 60_000 + p.second * 1000;
    t += wanted - shown;
  }
  return t;
}

export function dayTable(now: number, tz: string): { date: string; weekday: string }[] {
  const today = localDate(now, tz);
  return Array.from({ length: 15 }, (_, i) => {
    const date = addDays(today, i);
    const weekday = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(Date.parse(date));
    return { date, weekday };
  });
}

export const isQuiet = (t: number, tz: string): boolean => {
  const { hour } = parts(t, tz);
  return hour >= QUIET_FROM || hour < QUIET_UNTIL;
};

/** `t` itself, or the next 9 am if `t` falls in quiet hours. */
export function allowedSlot(t: number, tz: string): number {
  if (!isQuiet(t, tz)) return t;
  const { date, hour } = parts(t, tz);
  return atHour(hour >= QUIET_FROM ? addDays(date, 1) : date, QUIET_UNTIL, tz);
}

/** Nudges start at noon, like every reminder without a time of its own. */
export const canNudge = (t: number, tz: string): boolean => {
  const { hour } = parts(t, tz);
  return hour >= NOON && hour < QUIET_FROM;
};

/** When to remind about an item if the user did not say when. */
export function remindAt(
  item: { eventDate: string | null; eventTime?: string | null; remind: 'before' | 'after'; urgency: Urgency },
  now: number,
  tz: string,
): number | null {
  const { eventDate, eventTime } = item;
  const starts = eventDate && eventTime ? atTime(eventDate, eventTime, tz) : null;
  const noonIn = (days: number, from = localDate(now, tz)) => atNoon(addDays(from, days), tz);
  let due: number;
  if (eventDate && item.remind === 'before') {
    due = noonIn(-1, eventDate);
    if (due < now && starts) {
      due = Math.max(starts - 2 * HOUR, atHour(eventDate, QUIET_UNTIL, tz));
      // A wish that comes after the event is worse than one late at night.
      if (due >= starts || due < now) return allowedSlot(now, tz) < starts ? allowedSlot(now, tz) : now;
    }
  } else if (eventDate) {
    // Without a time, noon on the day itself could be before it happens.
    due = starts ? starts + 2 * HOUR : noonIn(1, eventDate);
    if (due < now) due = noonIn(1);
  } else if (item.urgency === 3) due = now + 2 * HOUR;
  else if (item.urgency === 2) due = noonIn(1);
  else if (item.urgency === 1) due = noonIn(4);
  else return null;
  return allowedSlot(Math.max(due, now), tz);
}
