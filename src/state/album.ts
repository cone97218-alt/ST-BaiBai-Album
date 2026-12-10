import { computed, reactive } from 'vue';
import { kvGet, kvSet } from '../core/db';
import { currentChatId, currentCharacterName, getSTContext } from '../core/env';
import {
  ARTIST_FOLDER,
  FOLDER_PREFIX,
  deleteUserImage,
  fetchSidecar,
  imageUrl,
  listUserImageFolders,
  listUserImages,
} from '../core/images';
import { parsePrompt } from '../core/prompt';

export interface AlbumMeta {
  backend?: string;
  model?: string;
  width?: number;
  height?: number;
  negative?: string;
  artist?: { name: string; prompt: string } | null;
  params?: Record<string, any>;
  [key: string]: any;
}

export interface AlbumItem {
  /** `user/images/<folder>/<file>`（就是柏宝绘写入 extra 的路径） */
  id: string;
  folder: string;
  /** 去掉「柏宝绘_」前缀的角色名 */
  character: string;
  file: string;
  /** 可直接给 <img> 的地址（原图，和柏宝绘共用） */
  src: string;
  download: string;
  /** 以下字段全部来自原数据：当前聊天 extra 或按需读取的 sidecar */
  prompt?: string | null;
  seed?: number | null;
  createdAt?: number | null;
  meta?: AlbumMeta | null;
  floor?: number | null;
  chatId?: string | null;
  /** 服务端目录顺序（同一角色内即日期倒序） */
  order: number;
  /** 本次会话是否已尝试读过 sidecar，避免反复 404（不持久化） */
  sidecarTried?: boolean;
}

export const album = reactive({
  items: [] as AlbumItem[],
  loading: false,
  error: '',
  favorites: [] as string[],
  query: '',
  character: '__all__',
  favoritesOnly: false,
  refreshedAt: 0,
});

const FAV_KEY = 'album:favorites:v1';

export const favoriteSet = computed(() => new Set(album.favorites));

export function isFavorite(id: string): boolean {
  return favoriteSet.value.has(id);
}

export async function toggleFavorite(id: string): Promise<void> {
  const i = album.favorites.indexOf(id);
  if (i >= 0) album.favorites.splice(i, 1);
  else album.favorites.push(id);
  await kvSet(FAV_KEY, [...album.favorites]);
}

function decodePath(path: string): string {
  try {
    return path
      .split('/')
      .map((seg) => decodeURIComponent(seg))
      .join('/');
  } catch {
    return path;
  }
}

function normalizePath(path: string): string {
  return decodePath(String(path || '').replace(/^\/+/, ''));
}

/** 从 `bbi_<hash>_<swipe>_<promptHash>-<genId>.<ext>` 里取 genId 做下载名。 */
function downloadName(character: string, file: string): string {
  const genId = /-([^-.]+)\.[a-z0-9]+$/i.exec(file)?.[1] || file;
  const safe = character.replace(/[\\/:*?"<>|]/g, '_') || '柏宝绘';
  return `柏宝绘_${safe}_${genId}`;
}

interface ChatSeed {
  prompt?: string;
  seed?: number | null;
  createdAt?: number | null;
  meta?: AlbumMeta | null;
  floor?: number | null;
  chatId?: string | null;
}

/** 当前聊天的 extra.bbiImage → path → 提示词/种子/楼层。零网络开销。 */
function seedFromCurrentChat(): Map<string, ChatSeed> {
  const map = new Map<string, ChatSeed>();
  const ctx = getSTContext();
  const chat = ctx?.chat;
  if (!Array.isArray(chat)) return map;
  const chatId = currentChatId();
  chat.forEach((message: any, index: number) => {
    const store = message?.extra?.bbiImage;
    if (!store || typeof store !== 'object') return;
    for (const bucket of Object.values(store)) {
      if (!bucket || typeof bucket !== 'object') continue;
      for (const list of Object.values(bucket as Record<string, any>)) {
        if (!Array.isArray(list)) continue;
        for (const entry of list as any[]) {
          if (!entry?.path) continue;
          const id = normalizePath(entry.path);
          if (map.has(id)) continue;
          map.set(id, {
            prompt: typeof entry.prompt === 'string' ? entry.prompt : '',
            seed: typeof entry.seed === 'number' ? entry.seed : null,
            createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : null,
            meta: entry.meta ?? null,
            floor: Number.isInteger(message?.message_id) ? message.message_id : index,
            chatId,
          });
        }
      }
    }
  });
  return map;
}

function applySeed(item: AlbumItem, seed: ChatSeed | undefined): void {
  if (!seed) return;
  if (seed.prompt) item.prompt = seed.prompt;
  if (seed.seed != null) item.seed = seed.seed;
  if (seed.createdAt) item.createdAt = seed.createdAt;
  if (seed.meta) item.meta = seed.meta;
  if (seed.floor != null) item.floor = seed.floor;
  if (seed.chatId) item.chatId = seed.chatId;
}

let refreshing: Promise<void> | null = null;

export async function refreshAlbum(force = false): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = doRefresh(force).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function doRefresh(_force: boolean): Promise<void> {
  // 本地预览没有 ST 服务端，直接保留 dev/preview.ts 喂的假数据。
  if ((window as any).__ALBUM_NO_REFRESH__) {
    album.loading = false;
    return;
  }
  album.error = '';
  if (!album.items.length) album.loading = true;

  const fav = await kvGet<string[]>(FAV_KEY);
  if (Array.isArray(fav)) album.favorites = fav.filter((x) => typeof x === 'string');

  const seeds = seedFromCurrentChat();

  try {
    const folders = (await listUserImageFolders()).filter(
      (f) => f.startsWith(FOLDER_PREFIX) && f !== ARTIST_FOLDER,
    );
    const settled = await Promise.allSettled(
      folders.map(async (folder) => ({ folder, files: await listUserImages(folder) })),
    );

    let failed = 0;
    const next: AlbumItem[] = [];
    const existingById = new Map(album.items.map((item) => [item.id, item]));
    let order = 0;
    for (const result of settled) {
      if (result.status !== 'fulfilled') {
        failed++;
        continue;
      }
      const { folder, files } = result.value;
      const character = folder.slice(FOLDER_PREFIX.length) || '未命名角色';
      for (const file of files) {
        const id = `user/images/${folder}/${file}`;
        const existing = existingById.get(id);
        if (existing) {
          // 原地更新：不因为一次刷新让整页图片重新挂载。
          existing.folder = folder;
          existing.character = character;
          existing.file = file;
          existing.src = imageUrl(folder, file);
          existing.download = downloadName(character, file);
          existing.order = order++;
          applySeed(existing, seeds.get(id));
          next.push(existing);
          continue;
        }
        const item: AlbumItem = {
          id,
          folder,
          character,
          file,
          src: imageUrl(folder, file),
          download: downloadName(character, file),
          order: order++,
        };
        applySeed(item, seeds.get(id));
        next.push(item);
      }
    }

    if (!next.length && failed) throw new Error('图片目录读取失败，请稍后重试');
    let changed = next.length !== album.items.length;
    if (!changed) {
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== album.items[i]) {
          changed = true;
          break;
        }
      }
    }
    if (changed) album.items = next;
    album.refreshedAt = Date.now();
    if (failed) album.error = `${failed} 个角色目录读取失败`;
  } catch (e) {
    album.error = e instanceof Error ? e.message : String(e);
    if (!album.items.length) album.items = [];
  } finally {
    album.loading = false;
  }
}

const metaInflight = new Map<string, Promise<void>>();
const metaQueue: Array<() => void> = [];
let metaRunning = 0;
const META_CONCURRENCY = 4;

function pumpMeta(): void {
  while (metaRunning < META_CONCURRENCY && metaQueue.length) {
    const run = metaQueue.shift()!;
    metaRunning++;
    run();
  }
}

/**
 * 按需读取柏宝绘写入的 sidecar（提示词/种子/时间/配方）。
 * 不在打开相册时批量扫，也不落地到 IndexedDB——原数据在哪就在哪读。
 * 可见卡片会调用它，所以限制 4 并发，避免一次滚出几十个请求。
 */
export function ensureItemMeta(item: AlbumItem): Promise<void> {
  if (item.prompt || item.sidecarTried) return Promise.resolve();
  const hit = metaInflight.get(item.id);
  if (hit) return hit;
  const task = new Promise<void>((resolve) => {
    metaQueue.push(async () => {
      try {
        const data = await fetchSidecar(item.file);
        if (data && typeof data === 'object') {
          if (typeof data.prompt === 'string' && data.prompt) item.prompt = data.prompt;
          if (typeof data.seed === 'number') item.seed = data.seed;
          if (typeof data.createdAt === 'number') item.createdAt = data.createdAt;
          if (data.meta && typeof data.meta === 'object') item.meta = data.meta;
        }
        item.sidecarTried = true;
      } catch {
        item.sidecarTried = true;
      } finally {
        metaRunning = Math.max(0, metaRunning - 1);
        metaInflight.delete(item.id);
        resolve();
        pumpMeta();
      }
    });
    pumpMeta();
  });
  metaInflight.set(item.id, task);
  return task;
}

export interface CharacterGroup {
  name: string;
  count: number;
  cover: AlbumItem;
}

export const characters = computed<CharacterGroup[]>(() => {
  const map = new Map<string, CharacterGroup>();
  for (const item of album.items) {
    const existing = map.get(item.character);
    if (existing) existing.count++;
    else map.set(item.character, { name: item.character, count: 1, cover: item });
  }
  const current = currentCharacterName();
  return [...map.values()].sort((a, b) => {
    if (a.name === current) return -1;
    if (b.name === current) return 1;
    return b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
});

export const filteredItems = computed<AlbumItem[]>(() => {
  const q = album.query.trim().toLowerCase();
  const char = album.character;
  const favs = favoriteSet.value;
  const out = album.items.filter((item) => {
    if (char !== '__all__' && item.character !== char) return false;
    if (album.favoritesOnly && !favs.has(item.id)) return false;
    if (!q) return true;
    const prompt = item.prompt ? parsePrompt(item.prompt) : null;
    return (
      item.character.toLowerCase().includes(q) ||
      item.file.toLowerCase().includes(q) ||
      Boolean(prompt && (prompt.main.toLowerCase().includes(q) || prompt.nl.toLowerCase().includes(q)))
    );
  });
  return out.sort((a, b) => a.order - b.order);
});

export async function removeItem(item: AlbumItem): Promise<boolean> {
  try {
    await deleteUserImage(`/${item.id}`);
  } catch (e) {
    album.error = e instanceof Error ? e.message : String(e);
    return false;
  }
  const i = album.items.findIndex((x) => x.id === item.id);
  if (i >= 0) album.items.splice(i, 1);
  const fi = album.favorites.indexOf(item.id);
  if (fi >= 0) {
    album.favorites.splice(fi, 1);
    await kvSet(FAV_KEY, [...album.favorites]);
  }
  return true;
}

/** 跳到当前聊天里对应的楼层（不依赖其它插件）。 */
export function jumpToFloor(floor: number | null | undefined): boolean {
  if (floor == null) return false;
  try {
    const doc = (window.parent && window.parent !== window ? window.parent : window).document;
    const el = doc.querySelector(`#chat .mes[mesid="${floor}"]`) as HTMLElement | null;
    if (!el) return false;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('bba-floor-flash');
    setTimeout(() => el.classList.remove('bba-floor-flash'), 1600);
    return true;
  } catch {
    return false;
  }
}
