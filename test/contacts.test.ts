import { expect, test } from 'vitest';
import { clean, loadGoogleContacts } from '../src/app/contacts';
import { fakeFetch } from './fake';

test.each([
  ['an ordinary contact', { name: ['Maa'], tel: ['+91 98765 43210'] }, { name: 'Maa', phones: ['+91 98765 43210'] }],
  ['one number written twice', { name: ['Maa'], tel: ['+91 98765 43210', '098765 43210', '9876543210'] }, { name: 'Maa', phones: ['+91 98765 43210'] }],
  ['two real numbers', { name: ['Maa'], tel: ['9876543210', '9999900000'] }, { name: 'Maa', phones: ['9876543210', '9999900000'] }],
  ['odd characters', { name: ['  Riya   Didi '], tel: ['98765.43210', '\u202a99999 00000\u202c'] }, { name: 'Riya Didi', phones: ['9876543210', '99999 00000'] }],
  ['a very long name', { name: ['x'.repeat(60)], tel: [] }, { name: 'x'.repeat(40), phones: [] }],
  ['a number that cannot be dialled', { name: ['A'], tel: ['*121#', '1'.repeat(25)] }, { name: 'A', phones: ['121'] }],
  ['no name', { name: [], tel: ['9876543210'] }, { name: '9876543210', phones: ['9876543210'] }],
  ['nothing at all', { name: [''], tel: [] }, null],
])('%s', (_name, contact, expected) => {
  expect(clean(contact)).toEqual(expected);
});

test('Google contacts are read page by page, sorted, and keep only what is needed', async () => {
  const f = fakeFetch((r) => new URL(r.url).searchParams.get('pageToken')
    ? Response.json({ connections: [{ names: [{ displayName: 'Amma' }], phoneNumbers: [{ value: '99999 00000' }] }] })
    : Response.json({ nextPageToken: 'p2', connections: [{ names: [{ displayName: 'Riya' }], emailAddresses: [{ value: 'r@example.com' }] }, { phoneNumbers: [] }] }));
  expect(await loadGoogleContacts('token', f.fetch)).toEqual([{ name: 'Amma', phones: ['99999 00000'] }, { name: 'Riya', phones: [] }]);
  expect(new URL(f.sent[0]!.url).searchParams.get('personFields')).toBe('names,phoneNumbers');
  expect(f.sent[0]!.headers.get('authorization')).toBe('Bearer token');
});

test('a refusal from Google Contacts is an error, not an empty list', async () => {
  await expect(loadGoogleContacts('token', fakeFetch(() => new Response('', { status: 403 })).fetch)).rejects.toThrow();
});
