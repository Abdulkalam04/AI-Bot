/**
 * A tiny localStorage-backed store for useSyncExternalStore.
 * The snapshot is cached so React gets the same reference until the data changes,
 * and changes made in other tabs are picked up through the "storage" event.
 */
export function createLocalStore<T>(key: string, parse: (raw: unknown) => T, fallback: T) {
  let cache: T | undefined;
  const listeners = new Set<() => void>();

  const read = (): T => {
    if (cache !== undefined) return cache;
    if (typeof window === "undefined") return fallback;
    try {
      const raw = window.localStorage.getItem(key);
      cache = raw ? parse(JSON.parse(raw)) : fallback;
    } catch {
      cache = fallback;
    }
    return cache;
  };

  const write = (next: T | null) => {
    cache = next ?? fallback;
    try {
      if (next === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Quota exceeded or storage blocked: keep the in-memory value.
    }
    listeners.forEach((listener) => listener());
  };

  const onStorage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return;
    cache = undefined;
    listeners.forEach((listener) => listener());
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1) window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) window.removeEventListener("storage", onStorage);
    };
  };

  return { read, write, subscribe, serverSnapshot: () => fallback };
}
