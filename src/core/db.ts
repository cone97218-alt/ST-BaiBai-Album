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

export interface ThumbRecord {
  blob: Blob;
  bytes: number;
  /** 生成时间 */
  at: number;
  /** 最近使用时间（LRU） */
  usedAt: number;
  width: number;
  height: number;
}

function normalizeThumb(value: any): ThumbRecord | null {
  if (!value) return null;
  if (value instanceof Blob) {
    // 旧版本只存了 Blob，原地升级成记录
    return { blob: value, bytes: value.size, at: Date.now(), usedAt: Date.now(), width: 0, height: 0 };
  }
  if (value.blob instanceof Blob) return value as ThumbRecord;
  return null;
}

export async function thumbGet(key: string): Promise<Blob | null> {
  const rec = await thumbGetRecord(key);
  return rec ? rec.blob : null;
}

export async function thumbGetRecord(key: string): Promise<ThumbRecord | null> {
  const v = await tx<ThumbRecord>(STORE_THUMBS, 'readonly', (s) => s.get(key) as IDBRequest<ThumbRecord>);
  return normalizeThumb(v);
}

export async function thumbSet(key: string, blob: Blob): Promise<void> {
  await thumbPutRecord(key, {
    blob,
    bytes: blob.size,
    at: Date.now(),
    usedAt: Date.now(),
    width: 0,
    height: 0,
  });
}

export async function thumbPutRecord(key: string, record: ThumbRecord): Promise<void> {
  await tx(STORE_THUMBS, 'readwrite', (s) => s.put(record, key) as unknown as IDBRequest<any>);
}

export async function thumbTouch(key: string): Promise<void> {
  const rec = await thumbGetRecord(key);
  if (!rec) return;
  rec.usedAt = Date.now();
  await thumbPutRecord(key, rec);
}

export async function thumbEntries(): Promise<Array<{ key: string; record: ThumbRecord }>> {
  return new Promise((resolve) => {
    openDb().then((db) => {
      if (!db) return resolve([]);
      try {
        const t = db.transaction(STORE_THUMBS, 'readonly');
        const store = t.objectStore(STORE_THUMBS);
        const out: Array<{ key: string; record: ThumbRecord }> = [];
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return resolve(out);
          const rec = normalizeThumb(cursor.value);
          if (rec) out.push({ key: String(cursor.key), record: rec });
          cursor.continue();
        };
        cursorReq.onerror = () => resolve(out);
      } catch {
        resolve([]);
      }
    });
  });
}

export async function thumbDeleteMany(keys: string[]): Promise<void> {
  if (!keys.length) return;
  await new Promise<void>((resolve) => {
    openDb().then((db) => {
      if (!db) return resolve();
      try {
        const t = db.transaction(STORE_THUMBS, 'readwrite');
        const store = t.objectStore(STORE_THUMBS);
        for (const key of keys) store.delete(key);
        t.oncomplete = () => resolve();
        t.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

export async function thumbsClear(): Promise<void> {
  await tx(STORE_THUMBS, 'readwrite', (s) => s.clear() as unknown as IDBRequest<any>);
}

export async function thumbsCount(): Promise<number> {
  return (await tx<number>(STORE_THUMBS, 'readonly', (s) => s.count() as IDBRequest<number>)) ?? 0;
}

export async function thumbsUsage(): Promise<{ count: number; bytes: number }> {
  const entries = await thumbEntries();
  let bytes = 0;
  for (const { record } of entries) bytes += record.bytes || 0;
  return { count: entries.length, bytes };
}
