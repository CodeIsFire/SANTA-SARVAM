const DAY = 86_400_000;
const startOfDay = (t: number) => new Date(t).setHours(0, 0, 0, 0);
export const daysBetween = (from: number, to: number) => Math.round((startOfDay(to) - startOfDay(from)) / DAY);

export function spokeAgo(t: number | null): string {
  if (t === null) return 'No calls noted yet';
  const d = daysBetween(t, Date.now());
  if (d <= 0) return 'Spoke today';
  if (d === 1) return 'Spoke yesterday';
  if (d < 21) return `Spoke ${d} days ago`;
  return `Quiet for ${Math.round(d / 7)} weeks`;
}

const day = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

export const showDay = (t: number) => day.format(t);
/** For YYYY-MM-DD, which has no timezone of its own. */
export const showDate = (date: string) => day.format(new Date(`${date}T12:00:00`));

export function showWhen(t: number): string {
  const d = daysBetween(Date.now(), t);
  return `${d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : showDay(t)}, ${time.format(t)}`;
}

/** Epoch ms to and from the value of a datetime-local input. */
export const toInput = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
export const fromInput = (v: string) => new Date(v).getTime();

export const tomorrowNoon = () => new Date(new Date().setHours(12, 0, 0, 0) + DAY).getTime();
/** For HH:MM, which has no day of its own. */
export const showTime = (hhmm: string) => time.format(new Date(`2000-01-01T${hhmm}:00`));
