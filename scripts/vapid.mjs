// Creates .dev.vars with a new pair of Web Push keys. Keeps an existing file untouched.
import { existsSync, writeFileSync } from 'node:fs';

if (existsSync('.dev.vars')) {
  console.log('.dev.vars already exists, nothing changed.');
} else {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', pair.publicKey)).toString('base64url');
  const { d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  writeFileSync('.dev.vars', `SARVAM_API_KEY=\nVAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${d}\nVAPID_SUBJECT=https://example.com\n`, { mode: 0o600 });
  console.log('Created .dev.vars. Add your Sarvam key to it.');
}
