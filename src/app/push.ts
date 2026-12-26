import { api } from './api';

export type PushState = 'on' | 'can-ask' | 'blocked' | 'needs-install' | 'unsupported';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function pushState(): Promise<PushState> {
  // Safari on iPhone allows push only after the app is on the home screen.
  if (!supported()) return /iPhone|iPad/.test(navigator.userAgent) ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  return Notification.permission === 'granted' && sub ? 'on' : 'can-ask';
}

/** Must be called from a tap. */
export async function turnOnPush(): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return pushState();
  const { pushManager } = await navigator.serviceWorker.ready;
  const { key } = await api.pushKey();
  const raw = Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  const sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  await api.subscribe(sub.toJSON());
  return 'on';
}
