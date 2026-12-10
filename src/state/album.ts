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
  /** `user/images/<folder>/<file>` */
  id: string;
  folder: string;
  /** 去掉「柏宝绘_」前缀的角色名 */
  character: string;
  file: string;
  /** 可直接给 <img> 的地址 */
  src: string;
  download: string;
  prompt?: string | null;
  seed?: number | null;
  createdAt?: number | null;
  meta?: AlbumMeta | null;
  /** 当前聊天里的楼层号（若有） */
  floor?: number | null;
  chatId?: string | null;
  /** 服务端返回顺序，用于同期图片的稳定排序 */
  order: number;
  /** 冻结的排序时间：侧写补全只更新 createdAt 展示，不移动已经渲染的卡片，避免「不断弹」 */
  sortAt?: number;
  /** 已尝试过侧写（含 404），避免每次打开都重扫 */
  sidecarTried?: boolean;
}

export const album = reactive({
  items: [] as AlbumItem[],
  /** 首屏是否已经可以有序渲染（没缓存时要等侧写补全） */
  ready: false,
  loading: false,
  error: '',
  /** 侧写补全进度 */
  hydrating: false,
  hydrateDone: 0,
  hydrateTotal: 0,
  favorites: [] as string[],
  query: '',
  character: '__all__',
  favoritesOnly: false,
  /** 最近一次刷新时间 */
  refreshedAt: 0,
});

const INDEX_KEY = 'album:index:v3';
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
          const prev = map.get(id);
          if (prev) continue;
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

function mergeIndexItem(item: AlbumItem, cached?: AlbumItem): AlbumItem {
  if (!cached) return item;
  if (cached.prompt) item.prompt = cached.prompt;
  if (cached.seed != null) item.seed = cached.seed;
  if (cached.createdAt) item.createdAt = cached.createdAt;
  if (cached.meta) item.meta = cached.meta;
  if (cached.sidecarTried) item.sidecarTried = true;
  if (!item.sortAt) item.sortAt = cached.sortAt || cached.createdAt || 0;
  if (cached.chatId) {
    item.chatId = cached.chatId;
    item.floor = cached.floor ?? null;
  }
  return item;
}

let refreshing: Promise<void> | null = null;

export async function refreshAlbum(force = false): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = doRefresh(force).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function doRefresh(force: boolean): Promise<void> {
  // 本地预览没有 ST 服务端，直接保留 dev/preview.ts 喂的假数据。
  if ((window as any).__ALBUM_NO_REFRESH__) {
    album.loading = false;
    return;
  }
  album.error = '';
  if (!album.items.length) album.loading = true;

  const [fav, cached] = await Promise.all([
    kvGet<string[]>(FAV_KEY),
    kvGet<{ items: AlbumItem[]; savedAt: number }>(INDEX_KEY),
  ]);
  if (Array.isArray(fav)) album.favorites = fav.filter((x) => typeof x === 'string');

  const cachedMap = new Map<string, AlbumItem>();
  if (cached?.items?.length) {
    for (const item of cached.items) cachedMap.set(item.id, item);
    if (!album.items.length) album.items = cached.items;
    album.ready = true;
  }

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
        const seed = seeds.get(id);
        const cachedItem = cachedMap.get(id);
        const existing = existingById.get(id);
        if (existing) {
          // 原地更新，保持对象与 DOM 稳定：不因为一次刷新让整页图片重新挂载。
          existing.folder = folder;
          existing.character = character;
          existing.file = file;
          existing.src = imageUrl(folder, file);
          existing.download = downloadName(character, file);
          existing.order = order++;
          if (seed) {
            if (seed.prompt) existing.prompt = seed.prompt;
            if (seed.seed != null) existing.seed = seed.seed;
            if (seed.createdAt) existing.createdAt = seed.createdAt;
            if (seed.meta) existing.meta = seed.meta;
            if (seed.floor != null) existing.floor = seed.floor;
            if (seed.chatId) existing.chatId = seed.chatId;
          }
          existing.sortAt = existing.sortAt || seed?.createdAt || cachedItem?.sortAt || cachedItem?.createdAt || 0;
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
          prompt: seed?.prompt ?? null,
          seed: seed?.seed ?? null,
          createdAt: seed?.createdAt ?? null,
          meta: seed?.meta ?? null,
          floor: seed?.floor ?? null,
          chatId: seed?.chatId ?? null,
          order: order++,
          sortAt: seed?.createdAt || cachedItem?.sortAt || cachedItem?.createdAt || 0,
        };
        next.push(mergeIndexItem(item, cachedItem));
      }
    }

    // 目录读取全失败才报错；部分失败只提示数量。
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
    if (!next.length) album.ready = true;

    void hydrate(next, force);
  } catch (e) {
    album.error = e instanceof Error ? e.message : String(e);
    if (!album.items.length) {
      album.items = [];
      album.ready = true;
    }
  } finally {
    album.loading = false;
  }
}

let hydrateSeq = 0;

/** 补全老图的侧写：只有缺时间/缺提示词的才请求，并发 6，边补边渲染。 */
async function hydrate(items: AlbumItem[], _force: boolean): Promise<void> {
  const seq = ++hydrateSeq;
  const todo = items.filter((it) => !it.sidecarTried && (!it.createdAt || !it.prompt));
  album.hydrateTotal = todo.length;
  album.hydrateDone = 0;
  album.hydrating = todo.length > 0;
  if (!todo.length) {
    album.ready = true;
    return;
  }

  const CONCURRENCY = 6;
  let cursor = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (cursor < todo.length && seq === hydrateSeq) {
      const item = todo[cursor++];
      try {
        const data = await fetchSidecar(item.file);
        if (seq !== hydrateSeq) return;
        if (data && typeof data === 'object') {
          if (typeof data.prompt === 'string' && data.prompt) item.prompt = data.prompt;
          if (typeof data.seed === 'number') item.seed = data.seed;
          if (typeof data.createdAt === 'number') {
            item.createdAt = data.createdAt;
            // 首屏还没放出来时才允许修正排序；已经渲染的卡片不再因为补全而跳位置。
            if (!album.ready && !item.sortAt) item.sortAt = data.createdAt;
          }
          if (data.meta && typeof data.meta === 'object') item.meta = data.meta;
          if (!item.character && typeof data.character === 'string') item.character = data.character;
        }
      } catch {
        /* 老图无侧写是常态 */
      } finally {
        item.sidecarTried = true;
        done++;
        album.hydrateDone = done;
        if (done % 24 === 0) void persistIndex();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
  if (seq === hydrateSeq) {
    album.hydrating = false;
    album.hydrateDone = done;
    album.ready = true;
    await persistIndex();
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
export function persistIndex(): Promise<void> {
  if (persistTimer) clearTimeout(persistTimer);
  return new Promise((resolve) => {
    persistTimer = setTimeout(async () => {
      persistTimer = null;
      await kvSet(INDEX_KEY, { items: album.items, savedAt: Date.now() });
      resolve();
    }, 400);
  });
}

export interface CharacterGroup {
  name: string;
  count: number;
  cover: AlbumItem;
  newest: number;
}

export const characters = computed<CharacterGroup[]>(() => {
  const map = new Map<string, CharacterGroup>();
  for (const item of album.items) {
    const existing = map.get(item.character);
    if (!existing) {
      map.set(item.character, { name: item.character, count: 1, cover: item, newest: item.sortAt ?? 0 });
    } else {
      existing.count++;
      const t = item.sortAt ?? 0;
      if (t > existing.newest) {
        existing.newest = t;
        existing.cover = item;
      }
    }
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
  return out.sort((a, b) => (b.sortAt ?? 0) - (a.sortAt ?? 0) || a.order - b.order);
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
  await persistIndex();
  return true;
}

export function indexOfItem(id: string): number {
  return filteredItems.value.findIndex((x) => x.id === id);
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
