/** 极简 IndexedDB 封装：只存轻量键值（设置 / 相册索引 / 收藏）。 */

const DB_NAME = 'st-baibai-album';
// 不要再升版本：0.2.0 的旧实例还握着旧连接，升级会被 onblocked 卡住。
// 旧版遗留的 thumbs store 用 clearLegacyThumbs() 原地清掉即可。
const DB_VERSION = 1;
const STORE_KV = 'kv';
const LEGACY_THUMBS = 'thumbs';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
        // 不再创建 thumbs；老库里已有的会在启动时被清空。
      };
      req.onsuccess = () => resolve(req.result);
      // 打开失败时不要把 null 缓存一辈子：清掉 promise，下次调用还能重试。
      const fail = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onerror = fail;
      req.onblocked = fail;
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null);
        try {
          const t = db.transaction(STORE_KV, mode);
          const req = run(t.objectStore(STORE_KV));
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function kvGet<T>(key: string): Promise<T | null> {
  return (await tx<T>('readonly', (s) => s.get(key) as IDBRequest<T>)) ?? null;
}

/**
 * 严格读取：把“没有这条数据”和“读失败”分开。
 * 画卷目录不能用普通 kvGet——读失败被当成空数组后，新建会把旧目录整个覆盖掉。
 */
export async function kvGetStrict<T>(key: string): Promise<{ ok: boolean; value: T | null }> {
  const db = await openDb();
  if (!db) return { ok: false, value: null };
  return new Promise((resolve) => {
    try {
      const t = db.transaction(STORE_KV, 'readonly');
      const req = t.objectStore(STORE_KV).get(key);
      req.onsuccess = () => resolve({ ok: true, value: (req.result ?? null) as T | null });
      req.onerror = () => resolve({ ok: false, value: null });
    } catch {
      resolve({ ok: false, value: null });
    }
  });
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  await tx('readwrite', (s) => s.put(value as any, key) as IDBRequest<any>);
}

/**
 * 严格要求写入成功：画卷目录不能用普通 kvSet 的“失败也当没事”，
 * 否则画完 20 页、刷新后目录却没了，用户只看到一句“画完了”。
 */
export async function kvSetStrict<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  if (!db) throw new Error('浏览器数据库打不开');
  await new Promise<void>((resolve, reject) => {
    try {
      const t = db.transaction(STORE_KV, 'readwrite');
      t.objectStore(STORE_KV).put(value as any, key);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error || new Error('写入失败'));
      t.onabort = () => reject(t.error || new Error('写入被中止'));
    } catch (error) {
      reject(error);
    }
  });
}

export async function kvDel(key: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(key) as unknown as IDBRequest<any>);
}

/**
 * 0.2.0 曾把 480px WebP 存进 `thumbs` store。0.2.1 起改为直接复用柏宝绘原图，
 * 这里把老 store 的数据原地清掉（不删 store，避免版本升级被旧连接 block）。
 */
export async function clearLegacyThumbs(): Promise<boolean> {
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(LEGACY_THUMBS)) return false;
  return new Promise((resolve) => {
    try {
      const t = db.transaction(LEGACY_THUMBS, 'readwrite');
      t.objectStore(LEGACY_THUMBS).clear();
      t.oncomplete = () => resolve(true);
      t.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}
