import { phoneKey } from '../shared/phone';

/** What Android's contact picker returns for one person. */
export interface RawContact { name?: string[]; tel?: string[] }
export interface Contact { name: string; phones: string[] }

interface Picker { select(properties: ('name' | 'tel')[], options: { multiple: boolean }): Promise<RawContact[]> }
const picker = () => (globalThis as { navigator?: { contacts?: Picker } }).navigator?.contacts;

/** True in Chrome on Android. Other browsers cannot open the phone's contacts. */
export const canPickContacts = () => !!picker() && 'ContactsManager' in globalThis;

/** Fits a contact to what the app accepts, or null if there is nothing to go by. */
export function clean(c: RawContact): Contact | null {
  const phones: string[] = [];
  for (const tel of c.tel ?? []) {
    const phone = tel.replace(/[^\d+\s()-]/g, '').trim();
    // A shortened number would call someone else, so one that is too long is dropped.
    if (!/\d/.test(phone) || phone.length > 20) continue;
    if (!phones.some((p) => phoneKey(p) === phoneKey(phone))) phones.push(phone);
  }
  const name = (c.name?.find((n) => n.trim()) ?? phones[0] ?? '').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  return name ? { name, phones } : null;
}

/** Opens the phone's own contact list. Returns only the people the user ticks, or none if they go back. */
export async function pickContacts(): Promise<Contact[]> {
  const chosen = await picker()!.select(['name', 'tel'], { multiple: true });
  return chosen.map(clean).filter((c) => c !== null);
}

/** Reads names and numbers straight from Google into this browser. They do not pass through our server. */
export async function loadGoogleContacts(token: string, fetcher: typeof fetch = fetch): Promise<Contact[]> {
  const found: Contact[] = [];
  let page = '';
  do {
    const query = new URLSearchParams({ personFields: 'names,phoneNumbers', pageSize: '1000', ...(page && { pageToken: page }) });
    const res = await fetcher(`https://people.googleapis.com/v1/people/me/connections?${query}`, { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`contacts ${res.status}`);
    const data = (await res.json()) as { connections?: { names?: { displayName?: string }[]; phoneNumbers?: { value?: string }[] }[]; nextPageToken?: string };
    for (const p of data.connections ?? []) {
      const c = clean({ name: p.names?.map((n) => n.displayName ?? ''), tel: p.phoneNumbers?.map((n) => n.value ?? '') });
      if (c) found.push(c);
    }
    page = data.nextPageToken ?? '';
  } while (page);
  return found.sort((a, b) => a.name.localeCompare(b.name));
}
