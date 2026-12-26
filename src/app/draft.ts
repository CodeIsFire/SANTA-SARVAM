import type { Draft, Lang } from '../shared/types';

/** An unsaved note, kept on this device so a lost connection does not lose it. */
export interface Unsaved { id: string; personId: string; lang: Lang; text: string; degraded?: boolean; draft?: Draft }

const KEY = 'unsaved-note';

export function loadUnsaved(): Unsaved | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}

export function keepUnsaved(u: Unsaved | null) {
  try {
    if (u) localStorage.setItem(KEY, JSON.stringify(u));
    else localStorage.removeItem(KEY);
  } catch {
    // Private browsing can refuse storage. The note still works in memory.
  }
}
