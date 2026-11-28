import { createStore, del, get, set } from "idb-keyval";

export type StorageMode = "indexeddb" | "memory";

type Backend = {
  mode: StorageMode;
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
};

const memoryValues = new Map<string, unknown>();

const memoryBackend: Backend = {
  mode: "memory",
  async get<T>(key: string) {
    return memoryValues.get(key) as T | undefined;
  },
  async set<T>(key: string, value: T) {
    memoryValues.set(key, value);
  },
};

let backendPromise: Promise<Backend> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function resolveBackend(): Promise<Backend> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.resolve(memoryBackend);
  }

  backendPromise ??= (async () => {
    try {
      const store = createStore("template-web-local", "kv");
      await set("__probe__", true, store);
      await del("__probe__", store);

      return {
        mode: "indexeddb" as const,
        get: <T>(key: string) => get<T>(key, store),
        set: <T>(key: string, value: T) => set(key, value, store),
      };
    } catch {
      return memoryBackend;
    }
  })();

  return backendPromise;
}

export const storage = {
  async load<T>(key: string, fallback: T): Promise<T> {
    try {
      const value = await (await resolveBackend()).get<T>(key);
      return value === undefined ? fallback : value;
    } catch {
      return fallback;
    }
  },

  save<T>(key: string, value: T): Promise<void> {
    writeQueue = writeQueue.then(async () => {
      try {
        await (await resolveBackend()).set(key, value);
      } catch {
        return;
      }
    });

    return writeQueue;
  },

  async mode(): Promise<StorageMode> {
    return (await resolveBackend()).mode;
  },
};
