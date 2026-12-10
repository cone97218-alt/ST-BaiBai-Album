import { requestHeaders } from './env';

/** 柏宝绘的图片目录前缀；「画师串」目录不是角色相册，排除。 */
export const FOLDER_PREFIX = '柏宝绘_';
export const ARTIST_FOLDER = '柏宝绘_画师串';

export class ImageStoreError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'ImageStoreError';
  }
}

async function postJson(endpoint: string, body: Record<string, unknown>): Promise<{ ok: boolean; status: number; text: string }> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: requestHeaders(),
    body: JSON.stringify(body),
  });
  return { ok: response.ok, status: response.status, text: await response.text().catch(() => '') };
}

function parseArray(text: string): string[] {
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** 列出 user/images 下的一级目录（不能猜目录名：/list 会给不存在的目录 mkdir）。 */
export async function listUserImageFolders(): Promise<string[]> {
  const { ok, status, text } = await postJson('/api/images/folders', {});
  if (!ok) throw new ImageStoreError(`读取图片目录失败 (${status})`, status);
  return parseArray(text);
}

/** 列出目录内的文件名，服务端按日期倒序返回。 */
export async function listUserImages(folder: string): Promise<string[]> {
  const { ok, status, text } = await postJson('/api/images/list', {
    folder,
    sortField: 'date',
    sortOrder: 'desc',
  });
  if (!ok) throw new ImageStoreError(`读取「${folder}」失败 (${status})`, status);
  return parseArray(text);
}

export function imageUrl(folder: string, file: string): string {
  return `/user/images/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`;
}

export function sidecarPathFor(file: string): string {
  if (!/^bbi_[a-zA-Z0-9_]+-[a-zA-Z0-9]+\.[a-z0-9]+$/i.test(file)) return '';
  return `/user/files/${file.replace(/\.[^./]*$/, '')}.json`;
}

/** 探体积/存在性；HEAD 走静态路由，1~2ms。null = 分不清（网络/5xx）。 */
export async function probeImage(path: string, timeoutMs = 8000): Promise<{ exists: true; size: number | null } | { exists: false } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(path, { method: 'HEAD', signal: controller.signal, cache: 'no-store' });
    if (response.status === 404) return { exists: false };
    if (!response.ok) return null;
    const raw = response.headers.get('content-length');
    const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
    return { exists: true, size: Number.isFinite(n) && n >= 0 ? n : null };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function deleteUserImage(path: string): Promise<boolean> {
  const { ok, status } = await postJson('/api/images/delete', { path });
  if (ok) return true;
  if (status === 404) return false;
  throw new ImageStoreError(`删除失败 (${status})`, status);
}

/** 侧写 JSON（提示词/种子/时间/配方），老图可能没有。 */
export async function fetchSidecar(file: string, timeoutMs = 6000): Promise<any | null> {
  const url = sidecarPathFor(file);
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
