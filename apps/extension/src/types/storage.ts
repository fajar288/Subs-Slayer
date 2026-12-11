/**
 * Minimal async key-value storage abstraction backed by `browser.storage.local` in runtime
 * and an in-memory map during unit tests.
 */
export interface KeyValueStorage {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}

/**
 * Wraps the WebExtension `browser.storage.local` API behind {@link KeyValueStorage}.
 */
export function createBrowserStorageAdapter(
  area: {
    get: (keys: string) => Promise<Record<string, unknown>>;
    set: (items: Record<string, unknown>) => Promise<void>;
    remove: (keys: string) => Promise<void>;
  },
): KeyValueStorage {
  return {
    async get<T>(key: string): Promise<T | null> {
      const record = await area.get(key);
      if (!(key in record) || record[key] === undefined) {
        return null;
      }
      return record[key] as T;
    },
    async set<T>(key: string, value: T): Promise<void> {
      await area.set({ [key]: value });
    },
    async remove(key: string): Promise<void> {
      await area.remove(key);
    },
  };
}

/**
 * Deterministic in-memory storage implementation for unit tests.
 */
export function createMemoryStorage(): KeyValueStorage {
  const store = new Map<string, unknown>();
  return {
    async get<T>(key: string): Promise<T | null> {
      if (!store.has(key)) {
        return null;
      }
      return structuredClone(store.get(key)) as T;
    },
    async set<T>(key: string, value: T): Promise<void> {
      store.set(key, structuredClone(value));
    },
    async remove(key: string): Promise<void> {
      store.delete(key);
    },
  };
}
