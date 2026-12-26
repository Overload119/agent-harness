/**
 * Small JSON values kept in the browser, for text and choices the user has not
 * sent yet. Every call survives a storage that is full, switched off, or
 * absent: a read then gives the fallback and a write reports false, and
 * neither throws. Callers keep working from React state.
 *
 * "session" lasts as long as the window, across a page reload and a plugin
 * reload. "local" also survives closing the window and restarting BB, and is
 * shared by every BB window on this machine.
 */
export type BrowserStore = 'local' | 'session';

function storage(kind: BrowserStore): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The stored text as it is, or null. For a `useSyncExternalStore` snapshot, which needs a stable value. */
export function readStoredText(kind: BrowserStore, key: string): string | null {
  try {
    return storage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** The stored value, or `fallback` when nothing is stored or what is stored is not JSON. */
export function readStored<T>(kind: BrowserStore, key: string, fallback: T): T {
  const text = readStoredText(kind, key);
  if (text === null) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** False when the value could not be stored. The caller's own state is then the only copy. */
export function writeStored(kind: BrowserStore, key: string, value: unknown): boolean {
  try {
    const target = storage(kind);
    if (!target) return false;
    target.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeStored(kind: BrowserStore, key: string) {
  try {
    storage(kind)?.removeItem(key);
  } catch {
    /* nothing to remove from a storage that cannot be reached */
  }
}

/** Every stored key that starts with `prefix`. */
export function storedKeys(kind: BrowserStore, prefix: string): string[] {
  try {
    const target = storage(kind);
    if (!target) return [];
    const keys: string[] = [];
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    return keys;
  } catch {
    return [];
  }
}
