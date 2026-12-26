const SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';
interface TokenReply { access_token?: string; scope?: string; error?: string }
interface Identity {
  accounts: { oauth2: { initTokenClient(o: { client_id: string; scope: string; callback: (r: TokenReply) => void; error_callback: (e: { type: string }) => void }): { requestAccessToken(): void } } };
}
const identity = () => (globalThis as { google?: Identity }).google;

/** Fetches Google's sign-in script ahead of time: the sign-in window may only open straight after a tap. */
export function prepareGoogle(): Promise<void> {
  if (identity()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); reject(new Error('blocked')); };
    document.head.append(script);
  });
}

/** Asks to read contacts, for this visit only. Null if the user says no or closes the window. */
export const askGoogle = (clientId: string) =>
  new Promise<string | null>((resolve, reject) => {
    identity()!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => resolve(r.access_token && r.scope?.split(' ').includes(SCOPE) ? r.access_token : null),
      error_callback: (e) => (e.type === 'popup_closed' ? resolve(null) : reject(new Error(e.type))),
    }).requestAccessToken();
  });
