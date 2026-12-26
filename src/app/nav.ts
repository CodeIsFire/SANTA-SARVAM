import { useSyncExternalStore } from 'react';

const changed = new EventTarget();
const subscribe = (f: () => void) => {
  changed.addEventListener('go', f);
  addEventListener('popstate', f);
  return () => {
    changed.removeEventListener('go', f);
    removeEventListener('popstate', f);
  };
};

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname + location.search);

export function go(to: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', to);
  scrollTo(0, 0);
  changed.dispatchEvent(new Event('go'));
}
