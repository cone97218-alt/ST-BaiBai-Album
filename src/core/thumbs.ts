import { settings } from './settings';
import {
  thumbDeleteMany,
  thumbEntries,
  thumbGetRecord,
  thumbPutRecord,
  thumbTouch,
} from './db';
import { hostDocument, hostWindow } from './env';

/**
 * 缩略图流水线：
 * 原图动辄 200KB 以上，一屏几十张直接加载会拖垮手机端。
 * 这里按需生成 WebP 小图并存进 IndexedDB，之后打开相册几乎零网络。
 *
 * 缓存不是无限长的：按「最近使用时间」做 LRU，超过设置里的上限就淘汰最旧的，
 * 避免几百张原图配几百张缩略图把手机配额吃光。
 */

interface ThumbMemory {
  url: string;
  touchedAt: number;
}

const memory = new Map<string, ThumbMemory>();
const pending = new Map<string, Promise<string>>();
const queue: Array<{ run: () => void }> = [];
const MAX_CONCURRENCY = 4;
let active = 0;

function pump(): void {
  while (active < MAX_CONCURRENCY && queue.length) {
    const task = queue.shift()!;
    active++;
    task.run();
  }
}

function enqueue(run: () => void): void {
  queue.push({ run });
  pump();
}

function done(): void {
  active = Math.max(0, active - 1);
  pump();
}

async function makeThumb(blob: Blob, width: number): Promise<{ blob: Blob; width: number; height: number } | null> {
  try {
    let bitmap: ImageBitmap | HTMLImageElement;
    if ('createImageBitmap' in window) {
      bitmap = await createImageBitmap(blob);
    } else {
      const url = URL.createObjectURL(blob);
      const img = new hostWindow.Image();
      img.decoding = 'async';
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = url;
      });
      bitmap = img;
      URL.revokeObjectURL(url);
    }
    const w = (bitmap as any).width || width;
    const h = (bitmap as any).height || width;
    const scale = Math.min(1, width / w);
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));

    let out: Blob | null = null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(tw, th);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap as any, 0, 0, tw, th);
        out = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
      }
    }
    if (!out) {
      const canvas = hostDocument.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap as any, 0, 0, tw, th);
      out = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/webp', 0.82),
      );
    }
    if ('close' in bitmap && typeof (bitmap as ImageBitmap).close === 'function') (bitmap as ImageBitmap).close();
    return out ? { blob: out, width: tw, height: th } : null;
  } catch {
    return null;
  }
}

export function thumbKey(id: string, width: number): string {
  return `${id}@${width}`;
}

export function cachedThumbUrl(id: string, width: number): string | null {
  return memory.get(thumbKey(id, width))?.url ?? null;
}

/** 取缩略图 URL；失败时退回原图，绝不把界面卡住。 */
export function getThumb(id: string, src: string, width = 480): Promise<string> {
  const key = thumbKey(id, width);
  const hit = memory.get(key);
  if (hit) {
    // 十分钟才回写一次 usedAt，避免每个卡片都写一次 IndexedDB
    if (Date.now() - hit.touchedAt > 10 * 60 * 1000) {
      hit.touchedAt = Date.now();
      void thumbTouch(key);
    }
    return Promise.resolve(hit.url);
  }
  const inflight = pending.get(key);
  if (inflight) return inflight;

  const promise = new Promise<string>((resolve) => {
    enqueue(async () => {
      try {
        const cached = await thumbGetRecord(key);
        if (cached) {
          const url = URL.createObjectURL(cached.blob);
          memory.set(key, { url, touchedAt: Date.now() });
          void thumbTouch(key);
          resolve(url);
          return;
        }
        const res = await fetch(src, { cache: 'force-cache' });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        const thumb = await makeThumb(blob, width);
        if (!thumb) {
          resolve(src);
          return;
        }
        await thumbPutRecord(key, {
          blob: thumb.blob,
          bytes: thumb.blob.size,
          at: Date.now(),
          usedAt: Date.now(),
          width: thumb.width,
          height: thumb.height,
        });
        const url = URL.createObjectURL(thumb.blob);
        memory.set(key, { url, touchedAt: Date.now() });
        scheduleBudget();
        resolve(url);
      } catch {
        resolve(src);
      } finally {
        pending.delete(key);
        done();
      }
    });
  });
  pending.set(key, promise);
  return promise;
}

let budgetTimer: ReturnType<typeof setTimeout> | null = null;

export function scheduleBudget(delay = 2500): void {
  if (budgetTimer) clearTimeout(budgetTimer);
  budgetTimer = setTimeout(() => {
    budgetTimer = null;
    void enforceThumbBudget();
  }, delay);
}

/**
 * 缓存上限（MB，0 = 不限）。超限时按 usedAt 从旧到新删，收到上限的 80% 为止。
 * 用 80% 而不是刚好等于上限，避免每次新增一张就触发一次全量淘汰。
 */
export async function enforceThumbBudget(): Promise<void> {
  const limitMB = Number(settings.cacheLimitMB) || 0;
  if (limitMB <= 0) return;
  const limit = limitMB * 1024 * 1024;
  const entries = await thumbEntries();
  let total = entries.reduce((sum, e) => sum + (e.record.bytes || 0), 0);
  if (total <= limit) return;

  const target = limit * 0.8;
  entries.sort((a, b) => (a.record.usedAt || 0) - (b.record.usedAt || 0));
  const doomed: string[] = [];
  for (const entry of entries) {
    if (total <= target) break;
    doomed.push(entry.key);
    total -= entry.record.bytes || 0;
  }
  if (!doomed.length) return;
  await thumbDeleteMany(doomed);
  // 不主动 revoke 内存 URL：被淘汰的图可能正显示在屏幕上。
  // 内存缓存随面板关闭统一释放，这里只删持久化副本。
}

export function releaseThumbs(): void {
  for (const { url } of memory.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
  memory.clear();
}
