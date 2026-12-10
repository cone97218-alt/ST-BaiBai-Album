import { thumbGet, thumbSet } from './db';
import { hostDocument, hostWindow } from './env';

/**
 * 缩略图流水线：
 * 原图动辄 200KB 以上，一屏几十张直接加载会拖垮手机端。
 * 这里按需生成 WebP 小图并存进 IndexedDB，之后打开相册几乎零网络。
 */

const memory = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const queue: Array<{ key: string; run: () => void }> = [];
const MAX_CONCURRENCY = 4;
let active = 0;

function pump(): void {
  while (active < MAX_CONCURRENCY && queue.length) {
    const task = queue.shift()!;
    active++;
    task.run();
  }
}

function enqueue(key: string, run: () => void): void {
  queue.push({ key, run });
  pump();
}

function done(): void {
  active = Math.max(0, active - 1);
  pump();
}

async function makeThumb(blob: Blob, width: number): Promise<Blob | null> {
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
    return out;
  } catch {
    return null;
  }
}

export function thumbKey(id: string, width: number): string {
  return `${id}@${width}`;
}

export function cachedThumbUrl(id: string, width: number): string | null {
  return memory.get(thumbKey(id, width)) ?? null;
}

/** 取缩略图 URL；失败时退回原图，绝不把界面卡住。 */
export function getThumb(id: string, src: string, width = 480): Promise<string> {
  const key = thumbKey(id, width);
  const hit = memory.get(key);
  if (hit) return Promise.resolve(hit);
  const inflight = pending.get(key);
  if (inflight) return inflight;

  const promise = new Promise<string>((resolve) => {
    enqueue(key, async () => {
      try {
        const cached = await thumbGet(key);
        if (cached) {
          const url = URL.createObjectURL(cached);
          memory.set(key, url);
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
        await thumbSet(key, thumb);
        const url = URL.createObjectURL(thumb);
        memory.set(key, url);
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

export function releaseThumbs(): void {
  for (const url of memory.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
  memory.clear();
}
