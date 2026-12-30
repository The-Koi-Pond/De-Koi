const MEMORY_CACHE_LIMIT = 150;
const DB_NAME = "marinara-tts-audio-cache";
const DB_VERSION = 1;
const STORE_NAME = "voiceLines";
const LAST_USED_INDEX = "lastUsedAt";
const IDB_MAX_ENTRIES = 500;

interface CachedVoiceLineRecord {
  key: string;
  blob: Blob;
  lastUsedAt: number;
}

interface InFlightRequest {
  keys: Set<string>;
  controller: AbortController;
  promise: Promise<Blob>;
  waiters: number;
}

const memoryCache = new Map<string, Blob>();
const inFlight = new Map<string, InFlightRequest>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function createAbortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function collectCandidateKeys(key: string, aliases?: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of [key, ...(aliases ?? [])]) {
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function touchMemoryCache(key: string, blob: Blob): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  }
  memoryCache.set(key, blob);
  while (memoryCache.size > MEMORY_CACHE_LIMIT) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    memoryCache.delete(oldestKey);
  }
}

function readFromMemoryCache(keys: readonly string[]): Blob | null {
  for (const candidate of keys) {
    const cached = memoryCache.get(candidate);
    if (cached) {
      touchMemoryCache(candidate, cached);
      return cached;
    }
  }
  return null;
}

function openCacheDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
          store.createIndex(LAST_USED_INDEX, LAST_USED_INDEX, { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

async function readFromIndexedDB(keys: readonly string[]): Promise<Blob | null> {
  const db = await openCacheDatabase();
  if (!db) return null;

  return new Promise<Blob | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      let index = 0;

      const checkNext = () => {
        if (index >= keys.length) {
          resolve(null);
          return;
        }
        const candidate = keys[index++]!;
        const req = store.get(candidate);
        req.onsuccess = () => {
          const record = req.result as CachedVoiceLineRecord | undefined;
          if (record?.blob instanceof Blob) {
            try {
              store.put({ key: record.key, blob: record.blob, lastUsedAt: Date.now() });
            } catch {
              // Ignore best-effort timestamp refresh errors.
            }
            resolve(record.blob);
            return;
          }
          checkNext();
        };
        req.onerror = () => checkNext();
      };

      checkNext();
    } catch {
      resolve(null);
    }
  });
}

async function writeToIndexedDB(keys: readonly string[], blob: Blob): Promise<void> {
  const db = await openCacheDatabase();
  if (!db || keys.length === 0) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const now = Date.now();
      for (const candidate of keys) {
        store.put({ key: candidate, blob, lastUsedAt: now } satisfies CachedVoiceLineRecord);
      }

      const countReq = store.count();
      countReq.onsuccess = () => {
        const overflow = countReq.result - IDB_MAX_ENTRIES;
        if (overflow <= 0) return;
        let removed = 0;
        const cursorReq = store.index(LAST_USED_INDEX).openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || removed >= overflow) return;
          cursor.delete();
          removed += 1;
          cursor.continue();
        };
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

function unregisterInFlight(entry: InFlightRequest): void {
  for (const candidate of entry.keys) {
    if (inFlight.get(candidate) === entry) {
      inFlight.delete(candidate);
    }
  }
}

function attachCallerToInFlight(entry: InFlightRequest, signal?: AbortSignal): Promise<Blob> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  entry.waiters += 1;

  return new Promise<Blob>((resolve, reject) => {
    let settled = false;

    const onAbort = () => {
      if (settled) return;
      settled = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (entry.waiters === 0) {
        unregisterInFlight(entry);
        entry.controller.abort();
      }
      reject(createAbortError());
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    entry.promise.then(
      (blob) => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener("abort", onAbort);
        entry.waiters = Math.max(0, entry.waiters - 1);
        resolve(blob);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener("abort", onAbort);
        entry.waiters = Math.max(0, entry.waiters - 1);
        reject(error);
      },
    );
  });
}

export async function clearTTSAudioCache(): Promise<void> {
  memoryCache.clear();
  const db = await openCacheDatabase();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function getOrCreateCachedTTSAudioBlob(
  key: string,
  create: (signal: AbortSignal) => Promise<Blob>,
  aliases?: readonly string[],
  signal?: AbortSignal,
): Promise<Blob> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  const candidateKeys = collectCandidateKeys(key, aliases);
  if (candidateKeys.length === 0) {
    return create(signal ?? new AbortController().signal);
  }

  const memoryHit = readFromMemoryCache(candidateKeys);
  if (memoryHit) {
    for (const candidate of candidateKeys) {
      touchMemoryCache(candidate, memoryHit);
    }
    return Promise.resolve(memoryHit);
  }

  let existing: InFlightRequest | undefined;
  for (const candidate of candidateKeys) {
    const found = inFlight.get(candidate);
    if (found) {
      existing = found;
      break;
    }
  }

  if (existing) {
    for (const candidate of candidateKeys) {
      existing.keys.add(candidate);
      inFlight.set(candidate, existing);
    }
    return attachCallerToInFlight(existing, signal);
  }

  const controller = new AbortController();
  const keys = new Set<string>(candidateKeys);
  const entry: InFlightRequest = {
    keys,
    controller,
    promise: Promise.resolve(new Blob()),
    waiters: 0,
  };

  for (const candidate of candidateKeys) {
    inFlight.set(candidate, entry);
  }

  const work = (async (): Promise<Blob> => {
    try {
      const persisted = await readFromIndexedDB(Array.from(entry.keys));
      if (persisted) {
        for (const candidate of entry.keys) {
          touchMemoryCache(candidate, persisted);
        }
        return persisted;
      }

      if (controller.signal.aborted) {
        throw createAbortError();
      }

      const blob = await create(controller.signal);
      const allKeys = Array.from(entry.keys);
      for (const candidate of allKeys) {
        touchMemoryCache(candidate, blob);
      }
      await writeToIndexedDB(allKeys, blob);
      return blob;
    } finally {
      unregisterInFlight(entry);
    }
  })();

  // Prevent unhandled rejections if all callers abort before `work` settles.
  work.catch(() => undefined);
  entry.promise = work;

  return attachCallerToInFlight(entry, signal);
}
