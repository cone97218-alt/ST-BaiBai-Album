/** 极简 IndexedDB 封装：kv（设置/索引/收藏）+ thumbs（缩略图 Blob）。 */

const DB_NAME = 'st-baibai-album';
const DB_VERSION = 1;
const STORE_KV = 'kv';
const STORE_THUMBS = 'thumbs';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
        if (!db.objectStoreNames.contains(STORE_THUMBS)) db.createObjectStore(STORE_THUMBS);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const t = db.transaction(store, mode);
          const req = run(t.objectStore(store));
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function kvGet<T>(key: string): Promise<T | null> {
  return (await tx<T>(STORE_KV, 'readonly', (s) => s.get(key) as IDBRequest<T>)) ?? null;
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.put(value as any, key) as IDBRequest<any>);
}

export async function kvDel(key: string): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.delete(key) as unknown as IDBRequest<any>);
}

export async function kvKeys(): Promise<string[]> {
  return (await tx<string[]>(STORE_KV, 'readonly', (s) => s.getAllKeys() as IDBRequest<string[]>)) ?? [];
}

export async function thumbGet(key: string): Promise<Blob | null> {
  const v = await tx<Blob>(STORE_THUMBS, 'readonly', (s) => s.get(key) as IDBRequest<Blob>);
  return v instanceof Blob ? v : null;
}

export async function thumbSet(key: string, blob: Blob): Promise<void> {
  await tx(STORE_THUMBS, 'readwrite', (s) => s.put(blob, key) as unknown as IDBRequest<any>);
}

export async function thumbsClear(): Promise<void> {
  await tx(STORE_THUMBS, 'readwrite', (s) => s.clear() as unknown as IDBRequest<any>);
}

export async function thumbsCount(): Promise<number> {
  return (await tx<number>(STORE_THUMBS, 'readonly', (s) => s.count() as IDBRequest<number>)) ?? 0;
}
