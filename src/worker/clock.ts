/** Reads clock times in English and Hindi. The words come from the note, so a time can never be invented. */

const NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5, छह: 6, छः: 6, छे: 6, छ: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, ग्यारह: 11, बारह: 12,
};
const PARTS: [part: 'morning' | 'afternoon' | 'evening' | 'night', words: RegExp, alone: string][] = [
  ['morning', /^(morning|subah|सुबह|सवेरे)$/, '10:00'],
  ['afternoon', /^(afternoon|dopahar|दोपहर)$/, '14:00'],
  ['evening', /^(evening|shaam|sham|शाम)$/, '18:00'],
  ['night', /^(night|tonight|raat|रात)$/, '20:00'],
];
/** A number is a time only next to one of these. */
const BEFORE = /^(at|by|around|past|to|को|साढ़े|साढ़े|सवा|पौने|sadhe|sava|paune)$/u;
const AFTER = /^(बजे|बजकर|baje|o'clock|am|pm)$/;
const UNIT = /^(hours?|hrs?|minutes?|mins?|घंटे|घंटा|घंटों|घण्टे|मिनट|ghante|minat)$/;

const clean = (words: string) =>
  words
    .toLowerCase()
    .normalize('NFC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/’/g, "'")
    .replace(/\b([ap])\.\s?m\b\.?/g, '$1m')
    .replace(/(\d)([ap]m|baje|बजे)/g, '$1 $2')
    .split(/[^\p{L}\p{M}\p{N}:.']+/u)
    .map((w) => w.replace(/^[.:']+|[.:']+$/g, ''))
    .filter(Boolean);

const pad = (n: number) => String(n).padStart(2, '0');

/** "HH:MM" for words such as "at 5 pm" or "शाम साढ़े पाँच बजे", or null if they name no time. */
export function timeFrom(words: string): string | null {
  const said = clean(words);
  if (said.some((w) => UNIT.test(w))) return null;
  if (said.includes('noon')) return '12:00';
  if (said.includes('midnight')) return '00:00';
  const part = PARTS.find(([, w]) => said.some((s) => w.test(s)));
  const has = (w: RegExp) => said.some((s) => w.test(s));

  const near = (i: number) => /[:.]/.test(said[i]!) || AFTER.test(said[i + 1] ?? '') || BEFORE.test(said[i - 1] ?? '') || (said[i + 1] === 'in' && !!part) || PARTS.some(([, w]) => w.test(said[i - 1] ?? ''));
  let at = said.findIndex((w, i) => (/^\d{1,2}([:.]\d{2})?$/.test(w) || w in NUMBERS) && near(i));
  let hour: number;
  let minute = 0;
  if (at >= 0) {
    const [h, m] = said[at]!.split(/[:.]/);
    hour = NUMBERS[h!] ?? Number(h);
    minute = Number(m ?? 0);
    if (hour > 23 || minute > 59) return null;
    if (has(/^(साढ़े|साढ़े|sadhe|half)$/u)) minute = 30;
    else if (has(/^(सवा|sava)$/) || (has(/^quarter$/) && has(/^past$/))) minute = 15;
    else if (has(/^(पौने|paune)$/) || (has(/^quarter$/) && has(/^to$/))) { hour -= 1; minute = 45; }
  } else if ((at = said.findIndex((w) => /^(डेढ़|डेढ़|ढाई)$/u.test(w))) >= 0 && AFTER.test(said[at + 1] ?? '')) {
    hour = said[at] === 'ढाई' ? 2 : 1;
    minute = 30;
  } else {
    return part ? part[2] : null;
  }

  // In "10 am to 12 pm" the first one belongs to the first number.
  const half = said.slice(at).find((w) => w === 'am' || w === 'pm');
  if (hour > 12 || (hour === 0 && !half)) return `${pad(hour)}:${pad(minute)}`;
  const pm =
    half ? half === 'pm'
    : part?.[0] === 'morning' ? false
    : part?.[0] === 'night' ? hour >= 6 && hour < 12
    : part ? true
    : hour < 8 || hour === 12;
  const midnight = hour === 12 && (half === 'am' || (!half && (part?.[0] === 'night' || part?.[0] === 'morning')));
  return `${pad(midnight ? 0 : pm && hour < 12 ? hour + 12 : hour)}:${pad(minute)}`;
}

/** Milliseconds for words such as "in 2 hours" or "आधे घंटे में", or null. */
export function delayFrom(words: string): number | null {
  const said = clean(words);
  const unit = said.findIndex((w) => UNIT.test(w));
  if (unit < 0) return null;
  const minutes = /^(min|मिनट)/.test(said[unit]!) ? 1 : 60;
  for (const w of said.slice(0, unit).reverse()) {
    const n = /^(half|आधे|आधा)$/.test(w) ? 0.5 : /^(डेढ़|डेढ़)$/u.test(w) ? 1.5 : w === 'ढाई' ? 2.5 : NUMBERS[w] ?? (/^\d+(\.\d+)?$/.test(w) ? Number(w) : null);
    if (n) return n * minutes * 60_000;
  }
  return said[unit - 1] === 'an' || said[unit - 1] === 'a' ? minutes * 60_000 : null;
}
