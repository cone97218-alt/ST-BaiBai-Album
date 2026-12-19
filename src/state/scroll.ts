import { computed, reactive } from 'vue';
import { coverPathFromSrc, imageSrc, isUploadedCover } from '../core/cover';
import { extractPageTexts } from '../core/dialogue';
import { kvGet, kvGetStrict, kvSet, kvSetStrict } from '../core/db';
import { currentCharacterAvatar, currentCharacterName, currentChatId, currentIsGroup, getSTContext } from '../core/env';
import { FOLDER_PREFIX, deleteImage, getImageMeta, listGallery } from '../core/images';
import {
  generateFromRecipe,
  recipeReady,
  regeneratePage,
  type RecipePage,
  type RecipePlan,
  type RecipePlanPage,
  type RecipeProgress,
} from '../core/recipe';
import { showToast, ui } from '../ui/uiState';

/**
 * 画卷的“书”只有目录：作品 → 话 → 页路径。
 * 图片、提示词、种子全在百宝汇的 user/images 与 sidecar 里，这里绝不复制图片。
 */

export type ScrollSize = 'auto' | 'portrait' | 'landscape';

export interface ScrollRecipe {
  presetId: string;
  presetName: string;
  artistId: string;
  artistName: string;
  size: ScrollSize;
  /** 画卷专用像素尺寸；旧数据没有时按 704×1408 兜底。 */
  width?: number;
  height?: number;
  minPages: number;
  maxPages: number;
  /** 0 = 跟随柏宝绘设置。 */
  contextMessages: number;
}

export interface ScrollPage {
  /** 只存图片路径；提示词/种子/时间以百宝汇 sidecar 为唯一来源。 */
  path: string;
  /**
   * 这一页画面上出现的台词（从生成时的 Text: 提取）。
   * 只存提取后的短文本，不复制整份提示词；用于把页和 TTS 台词对上。
   */
  texts?: string[];
}

export type ScrollVariantKind = 'artist' | 'rewrite';

/**
 * 同一话的另一个版本：
 * - artist：提示词/分镜原样复用，只换画师串；
 * - rewrite：丢弃旧提示词，重新读来源楼层让 AI 重写。
 * 版本不覆盖原图，只在话内切换。
 */
export interface ScrollVariant {
  id: string;
  kind: ScrollVariantKind;
  label: string;
  artistId: string;
  artistName: string;
  pages: ScrollPage[];
  createdAt: number;
  recipe: ScrollRecipe;
  /** 逐页重画状态：drawing 画到一半、partial 失败/取消、done 完成。旧数据按 done 处理。 */
  status?: 'drawing' | 'partial' | 'done';
  /** 重写提示词中途失败时保存的计划；画完即清掉。 */
  plan?: RecipePlan;
  planWidth?: number;
  planHeight?: number;
  /** 换画师中途失败时保存的源页路径列表；画完即清掉。 */
  sourcePaths?: string[];
  seed?: number;
}

export interface ScrollChapter {
  id: string;
  title: string;
  /** 用户手动改过名：保留原名，不再按楼层顺序自动编号。 */
  titleCustom?: boolean;
  floors: number[];
  /** 原版页；其它版本在 variants 里，互不覆盖。 */
  pages: ScrollPage[];
  variants?: ScrollVariant[];
  /** 空 = 原版，否则是 variants 里的版本 id。 */
  activeVariantId?: string;
  /** 阅读记忆：当前版本读到第几页（0 基），关掉再进接着看。 */
  lastReadPage?: number;
  /** 最后一次「有新内容」的时间：新页落地 / 整话新版 / 单页重画都会刷新它。 */
  lastActivityAt?: number;
  /** 最近产出的那一页（0 基）；整话新版时是 0。 */
  lastActivityPage?: number;
  /** 若最近一次是通过「重画」产出的，记下新版本 id，「读最新」会直接切过去。 */
  lastActivityVariantId?: string;
  /** 最后一次打开这一话的时间；新内容角标以它为准。 */
  lastSeenAt?: number;
  /** 逐页生成状态：drawing 画到一半、partial 失败/取消、done 完成。旧数据按 done 处理。 */
  status?: 'drawing' | 'partial' | 'done';
  /** 还没画完时保存的计划；画完即清掉，避免长期占空间。 */
  plan?: RecipePlan;
  /** 计划创建时用的固定尺寸（跟随百宝绘时为空）。 */
  planWidth?: number;
  planHeight?: number;
  createdAt: number;
  recipe: ScrollRecipe;
}

export interface ScrollWork {
  id: string;
  chatId: string;
  /** 创建时的角色头像文件名。切档跳转要靠它定位角色，比索引稳定。 */
  avatar?: string;
  /** 创建时是不是群聊（群聊暂不支持自动切档）。 */
  isGroup?: boolean;
  character: string;
  title: string;
  cover: string;
  note: string;
  recipe: ScrollRecipe;
  chapters: ScrollChapter[];
  /**
   * 固定的图库目录名（`柏宝绘_画卷_…`）。
   * 创建时生成一次，之后改标题也不会变，避免旧图留在旧文件夹里找不回来。
   */
  folder?: string;
  /** 上次读到的话，用于「继续阅读」。 */
  lastChapterId?: string;
  /** 明确删掉过的图片路径；「找回图片」必须跳过，避免删了又被找回来。 */
  ignoredPaths?: string[];
  createdAt: number;
  updatedAt: number;
}

const WORKS_KEY = 'scroll:works:v1';
const ACTIVE_KEY = 'scroll:active:v1';
/** 每本作品“已经看到第几话”，用来算新章节角标。 */
const SEEN_KEY = 'scroll:seen:v1';

export interface ScrollFocus {
  workId: string;
  chapterId: string;
  openRedraw?: boolean;
  redrawMode?: 'artist' | 'rewrite';
}

export const scroll = reactive({
  works: [] as ScrollWork[],
  loaded: false,
  loading: false,
  loadError: '',
  saveError: '',
  activeId: '',
  showAll: false,
  focus: null as ScrollFocus | null,
  /** workId → 已看到的话数；没读过盘的旧数据不显示角标。 */
  seen: {} as Record<string, number>,
  seenLoaded: false,
});

export type ScrollTaskStage = 'preparing' | 'tagging' | 'generating' | 'saving';

export interface ScrollFloorTask {
  key: string;
  chatId: string;
  floor: number;
  workId: string;
  workTitle: string;
  running: boolean;
  stage: ScrollTaskStage;
  phase: string;
  page: number;
  pages: number;
  error: string;
  updatedAt: number;
}

export interface ScrollFailureAlert {
  id: string;
  chatId: string;
  floor: number;
  workId: string;
  workTitle: string;
  message: string;
  at: number;
}

export const scrollGen = reactive({
  running: false,
  phase: '',
  page: 0,
  pages: 0,
  error: '',
  workId: '',
});

export const scrollFloorTasks = reactive<Record<string, ScrollFloorTask>>({});
export const scrollAlerts = reactive<ScrollFailureAlert[]>([]);

let controller: AbortController | null = null;
const floorControllers = new Map<string, AbortController>();
const floorTaskListeners = new Set<() => void>();
let persistQueue: Promise<boolean> = Promise.resolve(true);

function normalizeChatKey(chatId?: string): string {
  return String(chatId || currentChatId() || 'local').trim().replace(/\.jsonl$/i, '') || 'local';
}

export function floorTaskKey(floor: number, chatId?: string): string {
  return `${normalizeChatKey(chatId)}:${floor}`;
}

export function getFloorTask(floor: number, chatId?: string): ScrollFloorTask | null {
  return scrollFloorTasks[floorTaskKey(floor, chatId)] ?? null;
}

export function isFloorRunning(floor: number, chatId?: string): boolean {
  return Boolean(getFloorTask(floor, chatId)?.running);
}

export function anyFloorRunning(): boolean {
  return Object.values(scrollFloorTasks).some((item) => item.running);
}

export function onFloorTasksChange(listener: () => void): () => void {
  floorTaskListeners.add(listener);
  return () => floorTaskListeners.delete(listener);
}

function notifyFloorTasks(): void {
  for (const listener of floorTaskListeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

export function dismissScrollAlert(id: string): void {
  const index = scrollAlerts.findIndex((item) => item.id === id);
  if (index >= 0) scrollAlerts.splice(index, 1);
}

export function cancelFloorGeneration(floor: number, chatId?: string): void {
  const key = floorTaskKey(floor, chatId);
  floorControllers.get(key)?.abort();
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 画卷固定画幅是“可选项”，不是强制值：
 * 只有作品明确记了 width/height 才覆盖百宝绘；否则跟随百宝绘的尺寸设置。
 */
export function workPageSize(recipe: ScrollRecipe): { width: number; height: number } | null {
  const width = Number(recipe.width);
  const height = Number(recipe.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 64 || height < 64) return null;
  return { width: Math.round(width), height: Math.round(height) };
}

/**
 * 老作品（0.15.43 之前建的）没有 avatar 字段，跳档时只能按「角色的当前档」猜，
 * 一旦目标档不是那个角色的最后一个存档就跳错。这里按作品记下的角色名补回头像。
 */
function avatarForCharacter(name: string): string {
  if (!name) return '';
  try {
    const ctx = getSTContext();
    const list = ctx?.characters;
    if (!Array.isArray(list)) return '';
    const found = list.find((item: any) => String(item?.name || '') === name);
    return String(found?.avatar || '');
  } catch {
    return '';
  }
}

/** 作品详情/确认面板显示用：固定尺寸显示像素，否则显示百宝绘的方向。 */
export function workSizeLabel(recipe: ScrollRecipe): string {
  const px = workPageSize(recipe);
  if (px) return `${px.width}×${px.height}`;
  if (recipe.size === 'auto') return '自动画幅';
  return recipe.size === 'landscape' ? '横屏' : '竖屏';
}

/**
 * 作品所属聊天档的可读名。
 * 酒馆里 `chatId` 就是聊天文件名，也正是聊天列表上显示的那个名字，所以直接用它。
 */
export function workChatLabel(work: ScrollWork): string {
  if (!work.chatId || work.chatId === 'local') return '未绑定聊天档';
  return work.chatId;
}

/** 这本作品是不是属于当前打开的聊天档。 */
export function isWorkChatCurrent(work: ScrollWork): boolean {
  if (!work.chatId || work.chatId === 'local') return false;
  // ui.nowChat 只用来建立响应式依赖：ctx.chatId 不是响应式的，模板里直接读它，
  // 渲染那一刻是什么值就一直是什么值。冷启动时相册可能在酒馆还没把新聊天档加载完
  // 就被打开，读到的是上一个档 → 「当前」标签标错，而且之后没有任何东西触发重渲染。
  // 读一下 nowChat 会让切档事件把这一处重新求值，值本身仍然取实时的 chatId。
  void ui.nowChat;
  return normChat(work.chatId) === normChat(currentChatId());
}

/** 和 LogManager 一样把档名归一：去空白、去 .jsonl 后缀。 */
function normChat(id: unknown): string {
  return String(id ?? '').trim().replace(/\.jsonl$/i, '');
}

/** 百宝绘还没更新到支持自定义尺寸时，结果会是别的尺寸；明确提示，不要静默。 */
function checkPageSize(pages: RecipePage[], expected: { width: number; height: number } | null): void {
  if (!expected) return;
  const first = pages.find((page) => page.width > 0 && page.height > 0);
  if (!first) return;
  if (first.width === expected.width && first.height === expected.height) return;
  showToast(
    `柏宝绘没有按 ${expected.width}×${expected.height} 出图（实际 ${first.width}×${first.height}）。请把柏宝绘更新到 0.4.2+，再重画这一话。`,
    'warning',
    10000,
  );
}

/**
 * 作品对应的图库目录。旧数据没有 folder 字段时才用标题现算，
 * 新数据一律用创建时固定下来的名字，改标题不会把图拆到两个文件夹。
 */
export function workFolderName(work: ScrollWork): string {
  return work.folder || `${FOLDER_PREFIX}画卷_${safeFolder(work.title)}`;
}

/** 百宝汇生成接口只接收 `画卷_<名字>`，前缀由柏宝绘自己补。 */
function workGroupName(work: ScrollWork): string {
  const name = workFolderName(work);
  return name.startsWith(FOLDER_PREFIX) ? name.slice(FOLDER_PREFIX.length) : name;
}

function uniqueFolderName(base: string, used: Set<string>): string {
  let candidate = base;
  let index = 2;
  while (used.has(candidate)) {
    candidate = `${base}_${index}`;
    index += 1;
  }
  return candidate;
}

/** 已经看到第几话：只认本机记录过的作品，导入/首次升级不会满屏“新”。 */
export function unseenChapters(work: ScrollWork): number {
  if (!scroll.seenLoaded) return 0;
  const seen = scroll.seen[work.id];
  if (seen == null) return 0;
  return Math.max(0, work.chapters.length - seen);
}

export const totalUnseen = computed(() =>
  visibleWorks.value.reduce((sum, work) => sum + unseenChapters(work), 0),
);

export function markWorkSeen(workId: string): void {
  const work = scroll.works.find((item) => item.id === workId);
  if (!work || !scroll.seenLoaded) return;
  if (scroll.seen[workId] === work.chapters.length) return;
  scroll.seen[workId] = work.chapters.length;
  void kvSet(SEEN_KEY, { ...scroll.seen });
}

/** 把新导入/覆盖进来的作品标记为已读，避免一导入就全是红点。 */
export function markAllSeen(): void {
  scroll.seen = Object.fromEntries(scroll.works.map((work) => [work.id, work.chapters.length]));
  scroll.seenLoaded = true;
  void kvSet(SEEN_KEY, { ...scroll.seen });
}

let seenPromise: Promise<void> | null = null;

async function ensureSeenLoaded(): Promise<void> {
  if (scroll.seenLoaded) return;
  if (seenPromise) return seenPromise;
  seenPromise = (async () => {
    const stored = await kvGet<Record<string, number>>(SEEN_KEY);
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      const map: Record<string, number> = {};
      for (const [key, value] of Object.entries(stored)) {
        if (typeof value === 'number' && Number.isFinite(value)) map[key] = value;
      }
      scroll.seen = map;
      scroll.seenLoaded = true;
      return;
    }
    // 第一次升级到带角标的版本：现有话都算已读。
    scroll.seen = Object.fromEntries(scroll.works.map((work) => [work.id, work.chapters.length]));
    scroll.seenLoaded = true;
    await kvSet(SEEN_KEY, { ...scroll.seen });
  })();
  return seenPromise;
}

function persist(): Promise<boolean> {
  // 每次保存串行排队：生成刚写完、用户立刻打开画卷时，读盘必须等这份快照落库，
  // 否则会读到旧目录，表现为“提示画完了，但点进去没有内容”。
  let snapshot: ScrollWork[];
  try {
    // 必须转成普通 JSON：Vue 的 reactive Proxy 不能被 IndexedDB structuredClone。
    snapshot = JSON.parse(JSON.stringify(scroll.works)) as ScrollWork[];
  } catch (error) {
    scroll.saveError = '画卷目录整理失败。图片还在，但先别关页面，点「重新保存」。';
    console.warn('[柏宝绘相册] 画卷目录整理失败', error);
    return Promise.resolve(false);
  }
  const task = persistQueue.then(async () => {
    try {
      await kvSetStrict(WORKS_KEY, snapshot);
      scroll.saveError = '';
      return true;
    } catch (error) {
      scroll.saveError = '画卷目录没保存进浏览器。图片还在，但先别关页面，点「重新保存」。';
      console.warn('[柏宝绘相册] 画卷目录保存失败', error);
      return false;
    }
  });
  persistQueue = task.catch(() => false);
  return task;
}

/** 保存失败时由界面上的「重新保存」调用。 */
export async function retryPersist(): Promise<void> {
  const saved = await persist();
  showToast(saved ? '画卷目录已保存' : scroll.saveError, saved ? 'success' : 'error', 6000);
}

/**
 * 公开接口用的「确保画卷目录已读盘」。
 *
 * 画卷目录只在 `ui.open` 的 watcher 里读一次盘（见 App.vue），也就是说**用户没打开过相册**时，
 * `scroll.works` 一直是空数组——第三方脚本一上来调 `scrollWorks()` 只能拿到 []。
 * 这里给一个可 await 的预热入口：已 loaded 立刻 resolve，否则读一次（loadScrolls 自己幂等）。
 *
 * 注意 loadScrolls 在「正在生成 / 上次保存失败」时会拒读并返回 false，那是**有意义的 false**
 * （内存里的目录才是最新的），不能当成失败重试，更不能覆盖。
 */
export async function ensureScrollsLoaded(): Promise<boolean> {
  if (scroll.loaded) return true;
  return loadScrolls();
}

/**
 * 读取画卷目录。返回 false 表示这次其实没读（正在生成 / 上次保存失败 / 读盘失败），
 * 界面不能把 false 也提示成“已重新读取”。
 */
export async function loadScrolls(): Promise<boolean> {
  if (scroll.loading) return false;
  // 生成中不能重新读盘：读回来的会是新对象，生成结束时加入的章节会挂在旧对象上，
  // 表现就是“提示画完了，但画卷里没有”。生成结束后再靠 persistQueue 等落库。
  if (scrollGen.running) return false;
  // 上一次没保存成功时，内存里的目录才是最新的；重新读盘会把它覆盖掉。
  if (scroll.loaded && scroll.saveError) return false;
  // 有保存正在排队时先等它落库，避免刚画完就进来读到底稿。
  await persistQueue;
  scroll.loading = true;
  scroll.loadError = '';
  scroll.saveError = '';
  try {
    // 读失败 ≠ 没有数据。不能用超时/失败回落成空数组，否则下一次保存会把旧目录覆盖掉。
    const stored = await kvGetStrict<ScrollWork[]>(WORKS_KEY);
    if (!stored.ok) {
      scroll.loadError = '读取画卷目录失败，先别新建，点重试。';
      scroll.loaded = false;
      return false;
    }
    if (stored.value !== null && !Array.isArray(stored.value)) {
      scroll.loadError = '画卷目录格式损坏，已停止读取。';
      scroll.loaded = false;
      return false;
    }
    scroll.works = (stored.value ?? []).filter(
      (work): work is ScrollWork =>
        Boolean(work) &&
        typeof work.id === 'string' &&
        typeof work.title === 'string' &&
        Array.isArray(work.chapters),
    );
    let migrated = false;
    const usedFolders = new Set<string>();
    for (const work of scroll.works) {
      if (!work.folder) {
        // 旧数据：沿用按标题算出来的旧目录，保证已经画过的图还能找回。
        const base = `${FOLDER_PREFIX}画卷_${safeFolder(work.title)}`;
        work.folder = uniqueFolderName(base, usedFolders);
        migrated = true;
      }
      usedFolders.add(work.folder);
      if (migrateLegacyRedraws(work)) migrated = true;
      sortChapters(work);
    }
    if (migrated) persist();
    await ensureSeenLoaded();
    // 目录里已经不存在的作品，从角标记录里一起清掉。
    const alive = new Set(scroll.works.map((work) => work.id));
    let seenChanged = false;
    for (const id of Object.keys(scroll.seen)) {
      if (!alive.has(id)) {
        delete scroll.seen[id];
        seenChanged = true;
      }
    }
    if (seenChanged) void kvSet(SEEN_KEY, { ...scroll.seen });

    const active = await kvGetStrict<string>(ACTIVE_KEY);
    if (active.ok && typeof active.value === 'string' && scroll.works.some((work) => work.id === active.value)) {
      scroll.activeId = active.value;
    } else if (scroll.works.length) {
      scroll.activeId = scroll.works[0].id;
    } else {
      scroll.activeId = '';
    }
    scroll.loaded = true;
    return true;
  } finally {
    scroll.loading = false;
  }
}

export function setActiveWork(id: string): void {
  scroll.activeId = id;
  void kvSet(ACTIVE_KEY, id);
}

/** 从楼层弹窗跳进画卷：定位作品/话，必要时直接打开重画弹窗。 */
export function focusScrollChapter(
  workId: string,
  chapterId: string,
  openRedraw = false,
  redrawMode?: 'artist' | 'rewrite',
): void {
  scroll.focus = { workId, chapterId, openRedraw, redrawMode };
}

export function takeScrollFocus(): ScrollFocus | null {
  const focus = scroll.focus;
  scroll.focus = null;
  return focus;
}

export const activeWork = computed<ScrollWork | null>(
  () => scroll.works.find((work) => work.id === scroll.activeId) ?? null,
);

export const visibleWorks = computed<ScrollWork[]>(() => {
  const chatId = currentChatId();
  const list = scroll.works.filter(
    (work) => scroll.showAll || !chatId || work.chatId === chatId || work.chatId === 'local',
  );
  return [...list].sort((left, right) => right.updatedAt - left.updatedAt);
});

export interface ScrollSeries {
  name: string;
  works: ScrollWork[];
  cover: string;
}

export const scrollSeries = computed<ScrollSeries[]>(() => {
  const map = new Map<string, ScrollWork[]>();
  for (const work of visibleWorks.value) {
    const list = map.get(work.character);
    if (list) list.push(work);
    else map.set(work.character, [work]);
  }
  const current = currentCharacterName();
  return [...map.entries()]
    .map(([name, works]) => ({
      name,
      works: works.sort((a, b) => b.updatedAt - a.updatedAt),
      cover: works[0]?.cover || '',
    }))
    .sort((a, b) => {
      if (a.name === current) return -1;
      if (b.name === current) return 1;
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });
});

function chapterFloor(chapter: ScrollChapter): number {
  return chapter.floors.length ? Math.min(...chapter.floors) : Number.MAX_SAFE_INTEGER;
}

/** 话的顺序必须跟来源楼层走，而不是生成顺序：先画80楼、后画20楼，20楼要排前面。 */
export function sortChapters(work: ScrollWork): void {
  work.chapters.sort(
    (left, right) => chapterFloor(left) - chapterFloor(right) || left.createdAt - right.createdAt,
  );
}

function sameFloors(left: number[], right: number[]): boolean {
  const norm = (floors: number[]) => [...floors].sort((a, b) => a - b).join(',');
  return norm(left) === norm(right);
}

/** 0.6.2 以前“重画”会单独长出一话；读旧目录时并回原话的版本下拉框。 */
function migrateLegacyRedraws(work: ScrollWork): boolean {
  const legacy = work.chapters.filter((chapter) => /·\s*重画\s*$/.test(chapter.title));
  if (!legacy.length) return false;
  const removed = new Set<ScrollChapter>();
  for (const old of legacy) {
    if (!old.pages?.length) continue;
    const base = work.chapters
      .filter((chapter) => !legacy.includes(chapter) && sameFloors(chapter.floors, old.floors))
      .sort((left, right) => left.createdAt - right.createdAt)[0];
    if (!base) continue;
    base.variants ??= [];
    const exists = base.variants.some(
      (variant) =>
        variant.pages.length === old.pages.length &&
        variant.pages[0]?.path === old.pages[0]?.path,
    );
    if (!exists) {
      const artistId = old.recipe?.artistId || '';
      const artistName = old.recipe?.artistName || '画师串';
      base.variants.push({
        id: old.id,
        kind: 'artist',
        label: uniqueVariantLabel(base, `换画师 · ${artistName}`),
        artistId,
        artistName,
        pages: old.pages,
        createdAt: old.createdAt,
        recipe: old.recipe ? { ...old.recipe } : { ...base.recipe, artistId, artistName },
      });
    }
    removed.add(old);
  }
  if (!removed.size) return false;
  work.chapters = work.chapters.filter((chapter) => !removed.has(chapter));
  return true;
}

function uniqueVariantLabel(chapter: ScrollChapter, base: string): string {
  const used = new Set((chapter.variants ?? []).map((variant) => variant.label));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}（${index}）`)) index += 1;
  return `${base}（${index}）`;
}

export function chapterActiveVariant(chapter: ScrollChapter): ScrollVariant | null {
  if (!chapter.activeVariantId) return null;
  return chapter.variants?.find((variant) => variant.id === chapter.activeVariantId) ?? null;
}

/** UI 与阅读器统一从这里取页：切版本时只改 activeVariantId，不动原图。 */
export function chapterPages(chapter: ScrollChapter): ScrollPage[] {
  return chapterActiveVariant(chapter)?.pages ?? chapter.pages;
}

export function chapterPageCount(chapter: ScrollChapter): number {
  return chapterPages(chapter).length;
}

export function chapterHasVariants(chapter: ScrollChapter): boolean {
  return Boolean(chapter.variants?.length);
}

export function chapterActiveArtistName(chapter: ScrollChapter): string {
  return chapterActiveVariant(chapter)?.artistName || chapter.recipe.artistName;
}

export function chapterActiveCreatedAt(chapter: ScrollChapter): number {
  return chapterActiveVariant(chapter)?.createdAt || chapter.createdAt;
}

export function chapterVersionLabel(chapter: ScrollChapter): string {
  return chapterActiveVariant(chapter)?.label || '原版';
}

let progressTimer: ReturnType<typeof setTimeout> | null = null;

/** 阅读记忆：记住读到哪一话哪一页；写盘延后 700ms，翻页时不必每页都落库。 */
export function rememberReading(workId: string, chapterId: string, page: number): void {
  const work = scroll.works.find((item) => item.id === workId);
  const chapter = work?.chapters.find((item) => item.id === chapterId);
  if (!work || !chapter) return;
  const total = chapterPageCount(chapter);
  chapter.lastReadPage = total ? Math.max(0, Math.min(total - 1, Math.round(page))) : 0;
  // 打开过这一话 = 这里的「新内容」已看过；角标据此熄灭
  chapter.lastSeenAt = Date.now();
  work.lastChapterId = chapterId;
  if (progressTimer) clearTimeout(progressTimer);
  progressTimer = setTimeout(() => {
    progressTimer = null;
    persist();
  }, 700);
}

/**
 * 记一笔「这一话刚产出了新东西」。
 *
 * 退出重进后角标还在，所以必须落库（由调用方的 persist 带走）。三个写入点：
 * 逐页生成（appendChapterPage）、整话新版（addChapterVariant）、单页重画。
 */
export function touchChapterActivity(
  chapter: ScrollChapter,
  page?: number,
  variantId?: string,
): void {
  chapter.lastActivityAt = Date.now();
  if (typeof page === 'number' && Number.isFinite(page)) {
    chapter.lastActivityPage = Math.max(0, Math.round(page));
  }
  if (variantId) chapter.lastActivityVariantId = variantId;
}

/** 这一话自上次打开后有没有新内容（新页 / 新版本 / 单页重画）。 */
export function chapterHasNews(chapter: ScrollChapter): boolean {
  const at = chapter.lastActivityAt ?? 0;
  if (!at) return false;
  return at > (chapter.lastSeenAt ?? 0);
}

/** 「读最新」用：全作品里最近一次产出的那一话 + 那一页（含该切到哪个版本）。 */
export function latestChapterActivity(
  work: ScrollWork,
): { chapter: ScrollChapter; page: number; variantId?: string } | null {
  let best: ScrollChapter | null = null;
  for (const chapter of work.chapters) {
    if (!chapter.pages.length && !chapter.variants?.length) continue;
    if (!chapter.lastActivityAt) continue;
    if (!best || (chapter.lastActivityAt ?? 0) > (best.lastActivityAt ?? 0)) best = chapter;
  }
  if (!best) return null;
  const total = chapterPageCount(best);
  const page = Math.max(0, Math.min(Math.max(0, total - 1), best.lastActivityPage ?? 0));
  const variantId =
    best.lastActivityVariantId && best.variants?.some(v => v.id === best!.lastActivityVariantId)
      ? best.lastActivityVariantId
      : undefined;
  return { chapter: best, page, variantId };
}


/** 「继续阅读」用：上次读到的话；没记录过就退到最后一话。 */
export function lastReadChapter(work: ScrollWork): ScrollChapter | null {
  if (work.lastChapterId) {
    const found = work.chapters.find((chapter) => chapter.id === work.lastChapterId);
    if (found) return found;
  }
  return work.chapters[work.chapters.length - 1] ?? null;
}

/* ───────────────────────── 备份导入 / 导出 ───────────────────────── */

export interface ImportedWorksResult {
  works: number;
  chapters: number;
  pages: number;
  skipped: number;
}

interface ImportReport extends ImportedWorksResult {}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeRecipe(raw: any, fallback?: ScrollRecipe): ScrollRecipe {
  const size = raw?.size;
  const minPages = Math.max(1, Math.min(200, Math.round(asNumber(raw?.minPages, fallback?.minPages ?? 2))));
  const maxPages = Math.max(
    minPages,
    Math.min(200, Math.round(asNumber(raw?.maxPages, fallback?.maxPages ?? Math.max(2, minPages)))),
  );
  const widthValue = raw?.width !== undefined ? asNumber(raw.width, 0) : (fallback?.width ?? 0);
  const heightValue = raw?.height !== undefined ? asNumber(raw.height, 0) : (fallback?.height ?? 0);
  const fixed =
    widthValue >= 64 && widthValue <= 2048 && heightValue >= 64 && heightValue <= 2048
      ? { width: Math.round(widthValue), height: Math.round(heightValue) }
      : null;
  return {
    presetId: asString(raw?.presetId, fallback?.presetId ?? ''),
    presetName: asString(raw?.presetName, fallback?.presetName ?? '未命名预设'),
    artistId: asString(raw?.artistId, fallback?.artistId ?? ''),
    artistName: asString(raw?.artistName, fallback?.artistName ?? ''),
    size: size === 'auto' || size === 'portrait' || size === 'landscape' ? size : (fallback?.size ?? 'portrait'),
    width: fixed?.width,
    height: fixed?.height,
    minPages,
    maxPages,
    contextMessages: Math.max(0, Math.round(asNumber(raw?.contextMessages, fallback?.contextMessages ?? 0))),
  };
}

function normalizePages(raw: unknown): ScrollPage[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((page): ScrollPage | null => {
      if (!page || typeof page.path !== 'string' || !page.path.trim()) return null;
      const texts = Array.isArray(page.texts)
        ? page.texts.filter((text: unknown): text is string => typeof text === 'string' && Boolean(text.trim()))
        : undefined;
      return { path: page.path.trim(), texts: texts?.length ? texts : undefined };
    })
    .filter((page): page is ScrollPage => Boolean(page))
    .slice(0, 2000);
}

function normalizePlan(raw: any): RecipePlan | undefined {
  if (!raw || !Array.isArray(raw.pages)) return undefined;
  const pages = raw.pages
    .map((page: any) => {
      if (!page || typeof page.tag !== 'string' || !page.tag.trim()) return null;
      return {
        tag: page.tag,
        nl: asString(page.nl),
        negative: asString(page.negative),
        characters: Array.isArray(page.characters)
          ? page.characters
              .map((character: any) => ({
                name: asString(character?.name),
                tag: asString(character?.tag),
                nl: asString(character?.nl),
              }))
              .filter((character: any) => character.name || character.tag)
          : [],
        comic: page.comic,
        size: page.size === 'landscape' ? ('landscape' as const) : ('portrait' as const),
      };
    })
    .filter((page: RecipePlanPage | null): page is RecipePlanPage => Boolean(page));
  return pages.length ? { pages } : undefined;
}

function normalizeChapter(raw: any, fallbackRecipe: ScrollRecipe): ScrollChapter | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = asString(raw.title).trim();
  if (!title) return null;
  const pages = normalizePages(raw.pages);
  const variantsRaw = Array.isArray(raw.variants) ? raw.variants : [];
  const variants: ScrollVariant[] = variantsRaw
    .map((variant: any): ScrollVariant | null => {
      if (!variant || typeof variant !== 'object') return null;
      const variantPages = normalizePages(variant.pages);
      const variantPlan = normalizePlan(variant.plan);
      const sourcePaths = Array.isArray(variant.sourcePaths)
        ? variant.sourcePaths.filter((p: unknown): p is string => typeof p === 'string' && p.length > 0)
        : undefined;
      if (!variantPages.length && !variantPlan && !sourcePaths?.length) return null;
      const kind: ScrollVariantKind = variant.kind === 'rewrite' ? 'rewrite' : 'artist';
      return {
        id: asString(variant.id) || uid('variant'),
        kind,
        label: asString(variant.label, kind === 'rewrite' ? '重写提示词' : '换画师'),
        artistId: asString(variant.artistId),
        artistName: asString(variant.artistName, '画师串'),
        pages: variantPages,
        createdAt: asNumber(variant.createdAt, Date.now()),
        recipe: normalizeRecipe(variant.recipe, fallbackRecipe),
        status:
          variant.status === 'drawing' || variant.status === 'partial' || variant.status === 'done'
            ? variant.status
            : undefined,
        plan: variantPlan,
        planWidth: variant.planWidth != null ? Math.max(0, Math.round(asNumber(variant.planWidth))) : undefined,
        planHeight: variant.planHeight != null ? Math.max(0, Math.round(asNumber(variant.planHeight))) : undefined,
        sourcePaths: sourcePaths?.length ? sourcePaths : undefined,
        seed: typeof variant.seed === 'number' && Number.isFinite(variant.seed) ? variant.seed : undefined,
      };
    })
    .filter((variant: ScrollVariant | null): variant is ScrollVariant => Boolean(variant))
    .slice(0, 40);
  const active = asString(raw.activeVariantId);
  return {
    id: asString(raw.id) || uid('chapter'),
    title,
    titleCustom: raw.titleCustom === true ? true : undefined,
    floors: Array.isArray(raw.floors)
      ? raw.floors.map((floor: unknown) => Math.max(0, Math.round(asNumber(floor)))).filter((n: number) => Number.isFinite(n))
      : [],
    pages,
    variants: variants.length ? variants : undefined,
    activeVariantId: variants.some((variant) => variant.id === active) ? active : undefined,
    lastReadPage: raw.lastReadPage != null ? Math.max(0, Math.round(asNumber(raw.lastReadPage))) : undefined,
    lastActivityAt:
      raw.lastActivityAt != null ? Math.max(0, Math.round(asNumber(raw.lastActivityAt))) : undefined,
    lastActivityPage:
      raw.lastActivityPage != null ? Math.max(0, Math.round(asNumber(raw.lastActivityPage))) : undefined,
    lastActivityVariantId: asString(raw.lastActivityVariantId) || undefined,
    lastSeenAt: raw.lastSeenAt != null ? Math.max(0, Math.round(asNumber(raw.lastSeenAt))) : undefined,
    status:
      raw.status === 'drawing' || raw.status === 'partial' || raw.status === 'done'
        ? raw.status
        : undefined,
    plan: normalizePlan(raw.plan),
    planWidth: raw.planWidth != null ? Math.max(0, Math.round(asNumber(raw.planWidth))) : undefined,
    planHeight: raw.planHeight != null ? Math.max(0, Math.round(asNumber(raw.planHeight))) : undefined,
    createdAt: asNumber(raw.createdAt, Date.now()),
    recipe: normalizeRecipe(raw.recipe, fallbackRecipe),
  };
}

function normalizeWork(raw: any): ScrollWork | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = asString(raw.title).trim() || '未命名画卷';
  const recipe = normalizeRecipe(raw.recipe);
  const chapters: ScrollChapter[] = (Array.isArray(raw.chapters) ? raw.chapters : [])
    .map((chapter: any) => normalizeChapter(chapter, recipe))
    .filter((chapter: ScrollChapter | null): chapter is ScrollChapter => Boolean(chapter))
    .slice(0, 2000);
  const ignored = Array.isArray(raw.ignoredPaths)
    ? raw.ignoredPaths.filter((path: unknown): path is string => typeof path === 'string')
    : undefined;
  const lastChapterId = asString(raw.lastChapterId);
  return {
    id: asString(raw.id) || uid('scroll'),
    chatId: asString(raw.chatId, 'local') || 'local',
    avatar: asString(raw.avatar) || avatarForCharacter(asString(raw.character)) || undefined,
    isGroup: raw.isGroup === true ? true : undefined,
    character: asString(raw.character).trim() || '未命名角色',
    title,
    cover: asString(raw.cover),
    note: asString(raw.note),
    recipe,
    chapters,
    folder: asString(raw.folder) || undefined,
    lastChapterId: chapters.some((chapter) => chapter.id === lastChapterId) ? lastChapterId : undefined,
    ignoredPaths: ignored?.length ? ignored.slice(-500) : undefined,
    createdAt: asNumber(raw.createdAt, Date.now()),
    updatedAt: asNumber(raw.updatedAt, Date.now()),
  };
}

/**
 * LogManager 里把聊天档改名后，画卷作品记的还是旧文件名。
 * 收到它的广播就原地换绑（作品、话、页路径都不动，只改 chatId）。
 */
export function renameWorkChatId(oldName: string, newName: string): number {
  if (!oldName || !newName || oldName === newName) return 0;
  let changed = 0;
  for (const work of scroll.works) {
    if (work.chatId === oldName) {
      work.chatId = newName;
      changed += 1;
    }
  }
  if (changed) persistScrollCatalog();
  return changed;
}

export function exportScrollWorks(): ScrollWork[] {
  return JSON.parse(JSON.stringify(scroll.works)) as ScrollWork[];
}

/**
 * 导入备份：只接受 JSON 里合法的作品/话/页，字段缺失时补默认值。
 * merge 跳过同 id 的作品；replace 整份替换（图片文件不会跟着移动，仍指向原目录）。
 */
export async function importScrollWorks(
  rawWorks: unknown,
  mode: 'merge' | 'replace',
): Promise<ImportedWorksResult> {
  if (!Array.isArray(rawWorks)) throw new Error('备份文件里没有作品列表');
  const incoming = rawWorks
    .map((raw) => normalizeWork(raw))
    .filter((work: ScrollWork | null): work is ScrollWork => Boolean(work));
  if (!incoming.length) throw new Error('备份文件里没有可导入的作品');

  const report: ImportReport = { works: 0, chapters: 0, pages: 0, skipped: 0 };
  const countWork = (work: ScrollWork): void => {
    report.works += 1;
    report.chapters += work.chapters.length;
    report.pages += work.chapters.reduce((sum, chapter) => sum + chapterPageCount(chapter), 0);
  };

  if (mode === 'replace') {
    const used = new Set<string>();
    for (const work of incoming) {
      const base = work.folder || `${FOLDER_PREFIX}画卷_${safeFolder(work.title)}`;
      work.folder = uniqueFolderName(base, used);
      used.add(work.folder);
      countWork(work);
    }
    scroll.works = incoming;
    scroll.activeId = scroll.works[0]?.id ?? '';
    void kvSet(ACTIVE_KEY, scroll.activeId);
    markAllSeen();
  } else {
    const byId = new Map(scroll.works.map((work) => [work.id, work]));
    const used = new Set(scroll.works.map((work) => workFolderName(work)));
    const added: string[] = [];
    for (const work of incoming) {
      if (byId.has(work.id)) {
        report.skipped += 1;
        continue;
      }
      const base = work.folder || `${FOLDER_PREFIX}画卷_${safeFolder(work.title)}`;
      work.folder = uniqueFolderName(base, used);
      used.add(work.folder);
      scroll.works.push(work);
      byId.set(work.id, work);
      added.push(work.id);
      countWork(work);
    }
    if (!scroll.activeId && scroll.works.length) {
      scroll.activeId = scroll.works[0].id;
      void kvSet(ACTIVE_KEY, scroll.activeId);
    }
    markWorksSeen(added);
  }
  await persist();
  return report;
}

function markWorksSeen(ids: string[]): void {
  if (!scroll.seenLoaded || !ids.length) return;
  for (const id of ids) {
    const work = scroll.works.find((item) => item.id === id);
    if (work) scroll.seen[id] = work.chapters.length;
  }
  void kvSet(SEEN_KEY, { ...scroll.seen });
}

/** 自动编号按“排序后的位置”现算；用户改过名或旧自定义名则原样显示。 */
/** 这一楼插进去之后会是第几话（按楼层排序后的位置）。 */
export function chapterInsertionNumber(work: ScrollWork, floors: number[]): number {
  const floor = floors.length ? Math.min(...floors) : Number.MAX_SAFE_INTEGER;
  return work.chapters.filter((chapter) => chapterFloor(chapter) <= floor).length + 1;
}

export function chapterDisplayTitle(work: ScrollWork, chapter: ScrollChapter): string {
  if (chapter.titleCustom) return chapter.title;
  if (!/^第\d+话$/.test(chapter.title)) return chapter.title;
  const index = work.chapters.indexOf(chapter);
  return index >= 0 ? `第${index + 1}话` : chapter.title;
}

export function pageCount(work: ScrollWork): number {
  return work.chapters.reduce((sum, chapter) => sum + chapterPageCount(chapter), 0);
}

export function setChapterVariant(workId: string, chapterId: string, variantId: string): boolean {
  const work = scroll.works.find((item) => item.id === workId);
  const chapter = work?.chapters.find((item) => item.id === chapterId);
  if (!work || !chapter) return false;
  if (variantId && !chapter.variants?.some((variant) => variant.id === variantId)) return false;
  chapter.activeVariantId = variantId || undefined;
  work.updatedAt = Date.now();
  persist();
  return true;
}

export interface CreateWorkInput {
  title: string;
  cover?: string;
  note?: string;
  recipe: ScrollRecipe;
}

export function createWork(input: CreateWorkInput): ScrollWork | null {
  // 没读出来就新建 = 用空数组覆盖旧目录，宁可不给建。
  if (!scroll.loaded) {
    showToast('画卷目录还没读出来，先点重试', 'warning');
    return null;
  }
  const now = Date.now();
  const id = uid('scroll');
  const title = input.title.trim() || '未命名画卷';
  const used = new Set(scroll.works.map((item) => workFolderName(item)));
  const work: ScrollWork = {
    id,
    chatId: currentChatId() || 'local',
    avatar: currentCharacterAvatar() || undefined,
    isGroup: currentIsGroup() || undefined,
    character: currentCharacterName() || '未命名角色',
    title,
    cover: input.cover ?? '',
    note: input.note ?? '',
    recipe: { ...input.recipe },
    chapters: [],
    // 目录名带一小段随机 id：两本同名作品不会互相串图，之后改标题也不改目录。
    folder: uniqueFolderName(
      `${FOLDER_PREFIX}画卷_${safeFolder(title)}_${id.slice(-4)}`,
      used,
    ),
    createdAt: now,
    updatedAt: now,
  };
  scroll.works.unshift(work);
  if (scroll.seenLoaded) {
    scroll.seen[id] = 0;
    void kvSet(SEEN_KEY, { ...scroll.seen });
  }
  setActiveWork(work.id);
  persist();
  return work;
}

export function updateWork(
  id: string,
  patch: Partial<Pick<ScrollWork, 'title' | 'cover' | 'note' | 'recipe'>>,
): ScrollWork | null {
  const work = scroll.works.find((item) => item.id === id);
  if (!work) return null;
  if (typeof patch.title === 'string') work.title = patch.title.trim() || work.title;
  if (typeof patch.cover === 'string' && patch.cover !== work.cover) {
    const previous = work.cover;
    work.cover = patch.cover;
    // 换封面时把上一张“上传的封面”删掉，避免封面文件夹越攒越多。
    if (previous && isUploadedCover(previous)) {
      void deleteImage(`/${coverPathFromSrc(previous)}`).catch(() => false);
    }
  }
  if (typeof patch.note === 'string') work.note = patch.note;
  if (patch.recipe) work.recipe = { ...patch.recipe };
  work.updatedAt = Date.now();
  persist();
  return work;
}

export function updateChapter(
  workId: string,
  chapterId: string,
  patch: Partial<Pick<ScrollChapter, 'title' | 'titleCustom'>>,
): void {
  const work = scroll.works.find((item) => item.id === workId);
  const chapter = work?.chapters.find((item) => item.id === chapterId);
  if (!work || !chapter) return;
  if (typeof patch.title === 'string' && patch.title.trim()) chapter.title = patch.title.trim();
  if (typeof patch.titleCustom === 'boolean') chapter.titleCustom = patch.titleCustom;
  work.updatedAt = Date.now();
  persist();
}

/** 给同一话追加一个版本：原版 pages 永远不动，只在话内切换。 */
export function addChapterVariant(
  work: ScrollWork,
  chapter: ScrollChapter,
  kind: ScrollVariantKind,
  pages: ScrollPage[],
  artistId: string,
  artistName: string,
): ScrollVariant {
  const base = kind === 'rewrite' ? `重写提示词 · ${artistName}` : `换画师 · ${artistName}`;
  const variant: ScrollVariant = {
    id: uid('variant'),
    kind,
    label: uniqueVariantLabel(chapter, base),
    artistId,
    artistName,
    pages,
    createdAt: Date.now(),
    recipe: { ...work.recipe, artistId, artistName },
  };
  chapter.variants ??= [];
  chapter.variants.push(variant);
  chapter.activeVariantId = variant.id;
  // 整话重画也是「新内容」：从第一页看起最能看出这版改了什么
  touchChapterActivity(chapter, 0, variant.id);
  work.updatedAt = Date.now();
  return variant;
}

export async function deleteChapter(
  workId: string,
  chapterId: string,
  options: DeleteOptions = {},
): Promise<DeleteStats> {
  const work = scroll.works.find((item) => item.id === workId);
  if (!work) return { files: 0, failed: 0, deleted: [] };
  const index = work.chapters.findIndex((chapter) => chapter.id === chapterId);
  if (index < 0) return { files: 0, failed: 0, deleted: [] };
  const [removed] = work.chapters.splice(index, 1);
  const paths = chapterAllPaths(removed);
  // 图片默认不删，但必须记住“用户主动删过”，否则「找回图片」会把它们复活。
  markIgnored(work, paths.map((path) => ({ path })));
  if (work.lastChapterId === chapterId) {
    work.lastChapterId = work.chapters[work.chapters.length - 1]?.id;
  }
  let stats: DeleteStats = { files: 0, failed: 0, deleted: [] };
  if (options.deleteImages) {
    stats = await removeImageFiles(paths);
    // 文件真删掉了，就不再需要“别找回来”的墓碑。
    unmarkIgnored(work, stats.deleted);
    repairDeletedCover(work, stats.deleted);
  }
  work.updatedAt = Date.now();
  await persist();
  return stats;
}

function normalizePath(path: string): string {
  return String(path || '').replace(/^\/+/, '');
}

function markIgnored(work: ScrollWork, pages: ScrollPage[]): void {
  const ignored = new Set((work.ignoredPaths ?? []).map(normalizePath));
  for (const page of pages) ignored.add(normalizePath(page.path));
  // 忽略表只用于“别把删掉的图找回来”，留最近 500 条就够；否则长期使用会无限膨胀。
  work.ignoredPaths = [...ignored].slice(-500);
}

function unmarkIgnored(work: ScrollWork, paths: string[]): void {
  if (!work.ignoredPaths?.length || !paths.length) return;
  const gone = new Set(paths.map(normalizePath));
  work.ignoredPaths = work.ignoredPaths.filter((path) => !gone.has(normalizePath(path)));
}

/** 封面图被物理删掉时，换成第一页；不要让作品停在破图上。 */
function repairDeletedCover(work: ScrollWork, deleted: string[]): void {
  if (!work.cover || !deleted.length) return;
  const coverPath = normalizePath(coverPathFromSrc(work.cover));
  if (!deleted.some((path) => normalizePath(path) === coverPath)) return;
  const first = work.chapters[0] ? chapterPages(work.chapters[0])[0]?.path : '';
  work.cover = first ? imageSrc(first) : '';
}

const pageTextTried = new Set<string>();

/** 嵌字回填 `texts` 后，安静地保存一次；不弹「重新保存」。 */
export function persistScrollCatalog(): void {
  void persist();
}

/**
 * 旧画卷的页没有存 texts：打开阅读器时按需读侧写，把 Text: 补出来。
 * 每页只试一次；补到后由调用方 persist。
 */
export async function backfillPageTexts(pages: ScrollPage[]): Promise<boolean> {
  const missing = pages.filter(
    (page) => !page.texts?.length && !pageTextTried.has(normalizePath(page.path)),
  );
  if (!missing.length) return false;
  let changed = false;
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < missing.length) {
      const page = missing[cursor];
      cursor += 1;
      const key = normalizePath(page.path);
      try {
        const meta = await getImageMeta(`/${key}`);
        const texts = extractPageTexts(meta?.prompt || '');
        if (texts.length) {
          page.texts = texts;
          changed = true;
        }
      } catch {
        /* 读不到侧写就当这页没有台词 */
      }
      pageTextTried.add(key);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return changed;
}

export interface DeleteOptions {
  /** 同时从柏宝汇删除图片文件；默认只删画卷目录。 */
  deleteImages?: boolean;
}

export interface DeleteStats {
  files: number;
  failed: number;
  /** 真正删掉的路径（未编码），用来同步清理忽略表。 */
  deleted: string[];
}

function chapterAllPaths(chapter: ScrollChapter): string[] {
  const paths = chapter.pages.map((page) => page.path);
  for (const variant of chapter.variants ?? []) {
    for (const page of variant.pages) paths.push(page.path);
  }
  return paths;
}

/** 串行太多会等到用户以为卡死；4 路并发既快又不会打爆酒馆。 */
async function removeImageFiles(paths: string[]): Promise<DeleteStats> {
  const unique = [...new Set(paths.map(normalizePath).filter(Boolean))];
  const stats: DeleteStats = { files: 0, failed: 0, deleted: [] };
  if (!unique.length) return stats;
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < unique.length) {
      const path = unique[cursor];
      cursor += 1;
      try {
        const ok = await deleteImage(`/${path}`);
        if (ok) {
          stats.files += 1;
          stats.deleted.push(path);
        } else {
          stats.failed += 1;
        }
      } catch {
        stats.failed += 1;
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return stats;
}

export function deleteWork(id: string, options: DeleteOptions = {}): Promise<DeleteStats> {
  return deleteWorkFiles(id, options);
}

async function deleteWorkFiles(id: string, options: DeleteOptions): Promise<DeleteStats> {
  const index = scroll.works.findIndex((work) => work.id === id);
  if (index < 0) return { files: 0, failed: 0, deleted: [] };
  const [work] = scroll.works.splice(index, 1);
  if (scroll.activeId === id) {
    scroll.activeId = scroll.works[0]?.id ?? '';
    void kvSet(ACTIVE_KEY, scroll.activeId);
  }
  if (scroll.seen[id] != null) {
    delete scroll.seen[id];
    void kvSet(SEEN_KEY, { ...scroll.seen });
  }
  let stats: DeleteStats = { files: 0, failed: 0, deleted: [] };
  if (options.deleteImages) {
    const paths = work.chapters.flatMap((chapter) => chapterAllPaths(chapter));
    // 封面可能只是相册里的一张普通图；只有上传的封面或本作品目录里的图才跟着删，
    // 不然会把聊天正文还在用的图一起删掉。
    if (work.cover) {
      const coverPath = coverPathFromSrc(work.cover);
      const folder = workFolderName(work);
      if (isUploadedCover(work.cover) || coverPath.includes(`/${folder}/`)) {
        paths.push(coverPath);
      }
    }
    stats = await removeImageFiles(paths);
  }
  await persist();
  return stats;
}

export function chapterTotalPageCount(chapter: ScrollChapter): number {
  return (chapter.variants ?? []).reduce(
    (sum, variant) => sum + variant.pages.length,
    chapter.pages.length,
  );
}

export function chapterVersionCount(chapter: ScrollChapter): number {
  return 1 + (chapter.variants?.length ?? 0);
}

/** 删当前版本：有其它版本时保留它们；原版被删则把一个其它版本提为新原版。 */
export async function deleteChapterVersion(
  workId: string,
  chapterId: string,
  options: DeleteOptions = {},
): Promise<DeleteStats> {
  const work = scroll.works.find((item) => item.id === workId);
  const chapter = work?.chapters.find((item) => item.id === chapterId);
  if (!work || !chapter) return { files: 0, failed: 0, deleted: [] };
  const active = chapterActiveVariant(chapter);
  let removedPaths: string[] = [];
  if (active) {
    removedPaths = active.pages.map((page) => page.path);
    markIgnored(work, active.pages);
    chapter.variants = (chapter.variants ?? []).filter((variant) => variant.id !== active.id);
    chapter.activeVariantId = undefined;
  } else if (!chapter.variants?.length) {
    return deleteChapter(workId, chapterId, options);
  } else {
    removedPaths = chapter.pages.map((page) => page.path);
    markIgnored(work, chapter.pages);
    const promoted = chapter.variants.shift()!;
    chapter.pages = promoted.pages;
    chapter.recipe = { ...promoted.recipe };
    chapter.activeVariantId = undefined;
  }
  let stats: DeleteStats = { files: 0, failed: 0, deleted: [] };
  if (options.deleteImages) {
    stats = await removeImageFiles(removedPaths);
    unmarkIgnored(work, stats.deleted);
    repairDeletedCover(work, stats.deleted);
  }
  work.updatedAt = Date.now();
  await persist();
  return stats;
}

export interface ScrollRecovery {
  chapter: ScrollChapter;
  added: number;
  folder: string;
}

/**
 * 最后一层保险：目录没写成，但图已经落在柏宝汇画卷文件夹里时，
 * 扫描该作品文件夹，把还没进画卷的图接回来，避免“图明明画完了却看不到”。
 */
export async function recoverScrollImages(work: ScrollWork): Promise<ScrollRecovery | null> {
  if (scrollGen.running) {
    showToast('正在画图，先等这一轮结束再找回；否则会把画到一半的页也收进来', 'warning', 6000);
    return null;
  }
  const folderName = workFolderName(work);
  let folders;
  try {
    folders = await listGallery();
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), 'error');
    return null;
  }
  const folder = folders.find((item) => item.name === folderName);
  if (!folder) {
    showToast(`没找到文件夹「${folderName}」；图可能还没落盘`, 'warning', 6000);
    return null;
  }

  const known = new Set<string>();
  for (const chapter of work.chapters) {
    for (const page of chapter.pages) known.add(normalizePath(page.path));
    for (const variant of chapter.variants ?? []) {
      for (const page of variant.pages) known.add(normalizePath(page.path));
    }
  }
  const ignored = new Set((work.ignoredPaths ?? []).map(normalizePath));
  const candidates = folder.images.filter((image) => !known.has(normalizePath(image.path)));
  const missing = candidates.filter((image) => !ignored.has(normalizePath(image.path)));
  if (!missing.length) {
    showToast(
      candidates.length
        ? '这些图之前被你删过，已跳过；不会再把删掉的话找回来'
        : '这个作品文件夹里的图都已经在画卷里了',
      'info',
      6000,
    );
    return null;
  }

  const pages: ScrollPage[] = missing
    .slice()
    .reverse()
    .map((image) => ({ path: image.path }));
  const chapter: ScrollChapter = {
    id: uid('chapter'),
    title: '找回的图片',
    titleCustom: true,
    floors: [],
    pages,
    createdAt: Date.now(),
    recipe: { ...work.recipe },
  };
  work.chapters.push(chapter);
  sortChapters(work);
  work.updatedAt = Date.now();
  if (!work.cover && pages[0]) work.cover = imageSrc(pages[0].path);
  const saved = await persist();
  showToast(
    saved
      ? `已找回 ${pages.length} 页，加入《${work.title}》的「找回的图片」`
      : `找回 ${pages.length} 页，但目录没保存；先别关页面，点顶部「重新保存」`,
    saved ? 'success' : 'error',
    7000,
  );
  return { chapter, added: pages.length, folder: folderName };
}

function safeFolder(title: string): string {
  return (
    title
      .trim()
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .slice(0, 40) || '未命名'
  );
}

function progressStage(progress: RecipeProgress): ScrollTaskStage {
  if (progress.phase === 'tagging') return 'tagging';
  if (progress.phase === 'saving') return 'saving';
  return 'generating';
}

function progressText(progress: RecipeProgress): string {
  switch (progress.phase) {
    case 'tagging':
      return '正在写 tag、拆画面…';
    case 'queued':
      return '排队中…';
    case 'queued-remote':
      return progress.ahead != null ? `服务端队列前面还有 ${progress.ahead} 个…` : '服务端排队中…';
    case 'retrying':
      return `被限流，重试 ${progress.attempt ?? 1}/${progress.max ?? 1}…`;
    case 'saving':
      return '正在保存图片与侧写…';
    case 'generating':
      return progress.pages
        ? `正在画第 ${progress.page ?? 1}/${progress.pages} 页…`
        : '正在画…';
    default:
      return '正在生成…';
  }
}

export function cancelScrollGeneration(): void {
  controller?.abort();
  for (const ctrl of floorControllers.values()) ctrl.abort();
}

/**
 * 开工前的公共守卫。
 *
 * `needsChat` 只有「要从正文楼层重写提示词」时才需要为 true：
 * 换画师（regeneratePage）和单页重画只读那张图自己的侧写，跟当前聊天档无关，
 * 以前一刀切地拦着，用户必须切回原聊天才能重画，纯属多余。
 */
function generationBlocked(work: ScrollWork, needsChat = true): boolean {
  if (scrollGen.running) {
    showToast('已有一话正在画，等它完成再点', 'warning');
    return true;
  }
  if (!recipeReady()) {
    showToast('请先把柏宝绘更新到带画卷接口的版本', 'warning');
    return true;
  }
  if (!needsChat) return false;
  const chatId = currentChatId();
  if (work.chatId && work.chatId !== 'local' && chatId && work.chatId !== chatId) {
    showToast('这本画卷属于另一个聊天档，先切回那个聊天再画', 'warning');
    return true;
  }
  return false;
}

/** 方式一：保留提示词和分镜，只换画师串，逐页重画成同一话的新版本。 */
export async function generateArtistVariant(
  work: ScrollWork,
  chapter: ScrollChapter,
  artistId: string,
  artistName: string,
  seed?: number,
): Promise<ScrollVariant | null> {
  // 换画师只重跑 regeneratePage（读图片侧写），不需要当前聊天档。
  if (generationBlocked(work, false)) return null;
  const source = chapterPages(chapter);
  if (!source.length) {
    showToast('这一话没有可重画的页', 'warning');
    return null;
  }

  const primaryFloor = chapter.floors[0];
  const chatId = currentChatId();
  const taskKey = Number.isInteger(primaryFloor) ? floorTaskKey(primaryFloor, chatId) : '';
  if (taskKey && scrollFloorTasks[taskKey]?.running) {
    showToast(`#${primaryFloor} 正在画，点印章可查看进度`, 'warning');
    return null;
  }

  const taskCtrl = new AbortController();
  controller = taskCtrl;
  if (taskKey) floorControllers.set(taskKey, taskCtrl);
  const task: ScrollFloorTask | null = taskKey
    ? (scrollFloorTasks[taskKey] = reactive({
        key: taskKey,
        chatId: normalizeChatKey(chatId),
        floor: primaryFloor,
        workId: work.id,
        workTitle: work.title,
        running: true,
        stage: 'generating',
        phase: '正在准备重画…',
        page: 0,
        pages: source.length,
        error: '',
        updatedAt: Date.now(),
      }))
    : null;
  scrollGen.running = true;
  scrollGen.phase = '正在准备重画…';
  scrollGen.page = 0;
  scrollGen.pages = source.length;
  scrollGen.error = '';
  scrollGen.workId = work.id;
  notifyFloorTasks();

  const sourcePaths = source.map((item) => item.path);
  let createdVariant: ScrollVariant | null = null;
  const findLive = () => {
    const liveWork = scroll.works.find((item) => item.id === work.id);
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
    return { liveWork, liveChapter };
  };

  try {
    const outputs: RecipePage[] = [];
    const px = workPageSize(work.recipe);
    for (let index = 0; index < sourcePaths.length; index += 1) {
      const phaseText = `正在换画师重画 ${index + 1}/${sourcePaths.length} 页…`;
      if (task) {
        task.stage = 'generating';
        task.phase = phaseText;
        task.page = index + 1;
        task.pages = sourcePaths.length;
        task.updatedAt = Date.now();
      }
      scrollGen.phase = phaseText;
      scrollGen.page = index + 1;
      notifyFloorTasks();
      const result = await regeneratePage(
        {
          path: sourcePaths[index],
          artistId,
          seed: seed ? seed + index : undefined,
          width: px?.width,
          height: px?.height,
        },
        { signal: taskCtrl.signal },
      );
      outputs.push(result);
      if (!result.path) continue;
      if (!createdVariant) {
        const { liveWork, liveChapter } = findLive();
        if (!liveWork || !liveChapter) {
          throw new Error('这一话在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
        }
        createdVariant = addChapterVariant(
          liveWork,
          liveChapter,
          'artist',
          [{ path: result.path, texts: extractPageTexts(result.prompt) }],
          artistId,
          artistName,
        );
        createdVariant.status = 'drawing';
        createdVariant.sourcePaths = sourcePaths;
        createdVariant.planWidth = px?.width;
        createdVariant.planHeight = px?.height;
        createdVariant.seed = seed;
        await persist();
      } else {
        await appendVariantPage(work.id, chapter.id, createdVariant.id, result);
      }
    }
    if (!createdVariant || !createdVariant.pages.length) throw new Error('重画没有产出可用的图片');
    checkPageSize(outputs, px);

    const { liveWork, liveChapter } = findLive();
    const liveVariant = liveChapter?.variants?.find((item) => item.id === createdVariant!.id) ?? createdVariant;
    if (liveVariant.pages.length >= sourcePaths.length) {
      liveVariant.status = 'done';
      delete liveVariant.sourcePaths;
      delete liveVariant.planWidth;
      delete liveVariant.planHeight;
      delete liveVariant.seed;
    } else {
      liveVariant.status = 'partial';
    }
    if (liveWork) liveWork.updatedAt = Date.now();
    const saved = await persist();
    showToast(
      saved
        ? `已加入「${liveVariant.label}」，在话标题旁的下拉框切换`
        : '图画完了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
      saved ? 'success' : 'error',
      6000,
    );
    return liveVariant;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scrollGen.error = message;
    if (createdVariant) {
      const { liveWork, liveChapter } = findLive();
      const liveVariant = liveChapter?.variants?.find((item) => item.id === createdVariant!.id) ?? createdVariant;
      liveVariant.status = 'partial';
      if (liveWork) liveWork.updatedAt = Date.now();
      await persist();
      showToast(
        `换画师画到 ${liveVariant.pages.length}/${sourcePaths.length} 页时停了：${message}。已画的页保留在「${liveVariant.label}」，可切换查看或点「继续画」。`,
        'warning',
        12000,
      );
      return liveVariant;
    }
    showToast(message, 'error');
    return null;
  } finally {
    if (taskKey) floorControllers.delete(taskKey);
    if (controller === taskCtrl) controller = null;
    if (task) {
      task.running = false;
      task.updatedAt = Date.now();
    }
    const stillRunning = anyFloorRunning();
    scrollGen.running = stillRunning;
    if (!stillRunning) {
      scrollGen.phase = '';
      scrollGen.page = 0;
      scrollGen.pages = 0;
    }
    notifyFloorTasks();
  }
}

/** 只重画某一页：保留同一话、同一版本，只替换当前页。 */
export async function generateSinglePageRedraw(
  work: ScrollWork,
  chapter: ScrollChapter,
  pageIndex: number,
): Promise<boolean> {
  // 单页重画同理：只用这一页的侧写重出，跟聊天档无关。
  if (generationBlocked(work, false)) return false;
  const source = chapterPages(chapter);
  const target = source[pageIndex];
  if (!target) {
    showToast('这一页不存在，可能刚被删除或切换了版本', 'warning');
    return false;
  }

  const variant = chapterActiveVariant(chapter);
  const artistId = variant?.artistId ?? chapter.recipe.artistId;
  const px = workPageSize(work.recipe);

  controller = new AbortController();
  scrollGen.running = true;
  scrollGen.phase = `正在重画第 ${pageIndex + 1} 页…`;
  scrollGen.page = 1;
  scrollGen.pages = 1;
  scrollGen.error = '';
  scrollGen.workId = work.id;

  try {
    const result = await regeneratePage(
      {
        path: target.path,
        artistId,
        width: px?.width,
        height: px?.height,
      },
      { signal: controller.signal },
    );
    if (!result.path) throw new Error('重画没有产出可用的图片');

    const liveWork = scroll.works.find((item) => item.id === work.id);
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
    if (!liveWork || !liveChapter) {
      throw new Error('这一话在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
    }
    const livePages = chapterPages(liveChapter);
    if (!livePages[pageIndex]) {
      throw new Error('这一页在生成期间被删除或版本被切换了；图片还在柏宝绘，未写入画卷');
    }
    livePages[pageIndex] = {
      path: result.path,
      texts: extractPageTexts(result.prompt || ''),
    };
    // 单页重画：记下是哪一页被换掉了，「读最新」直接跳到这一页
    touchChapterActivity(liveChapter, pageIndex);

    const saved = await persist();
    showToast(
      saved ? '这一页已重画并替换' : '图画好了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
      saved ? 'success' : 'error',
      6000,
    );
    return saved;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scrollGen.error = message;
    showToast(message, 'error');
    return false;
  } finally {
    scrollGen.running = false;
    scrollGen.phase = '';
    scrollGen.page = 0;
    scrollGen.pages = 0;
    controller = null;
  }
}

/** 方式二：丢掉旧提示词，重新读来源楼层让 AI 重写，再出图成同一话的新版本。 */
export async function generateChapterRewrite(
  work: ScrollWork,
  chapter: ScrollChapter,
  artistId: string,
  artistName: string,
): Promise<ScrollVariant | null> {
  if (generationBlocked(work)) return null;
  if (!chapter.floors.length) {
    showToast('这一话没有记录来源楼层，没法重写提示词；可以先换画师', 'warning');
    return null;
  }
  if (!work.recipe.presetId) {
    showToast('这本画卷还没选预设', 'warning');
    return null;
  }

  const primaryFloor = chapter.floors[0];
  const chatId = currentChatId();
  const taskKey = Number.isInteger(primaryFloor) ? floorTaskKey(primaryFloor, chatId) : '';
  if (taskKey && scrollFloorTasks[taskKey]?.running) {
    showToast(`#${primaryFloor} 正在画，点印章可查看进度`, 'warning');
    return null;
  }

  const taskCtrl = new AbortController();
  controller = taskCtrl;
  if (taskKey) floorControllers.set(taskKey, taskCtrl);
  const task: ScrollFloorTask | null = taskKey
    ? (scrollFloorTasks[taskKey] = reactive({
        key: taskKey,
        chatId: normalizeChatKey(chatId),
        floor: primaryFloor,
        workId: work.id,
        workTitle: work.title,
        running: true,
        stage: 'preparing',
        phase: '正在准备重写…',
        page: 0,
        pages: 0,
        error: '',
        updatedAt: Date.now(),
      }))
    : null;
  scrollGen.running = true;
  scrollGen.phase = '正在准备重写…';
  scrollGen.page = 0;
  scrollGen.pages = 0;
  scrollGen.error = '';
  scrollGen.workId = work.id;
  notifyFloorTasks();

  let createdVariant: ScrollVariant | null = null;
  const findLive = () => {
    const liveWork = scroll.works.find((item) => item.id === work.id);
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
    return { liveWork, liveChapter };
  };

  try {
    const px = workPageSize(work.recipe);
    const result = await generateFromRecipe(
      {
        floors: [...chapter.floors],
        presetId: work.recipe.presetId,
        artistId,
        size: work.recipe.size === 'auto' ? undefined : work.recipe.size,
        width: px?.width,
        height: px?.height,
        minPages: work.recipe.minPages,
        maxPages: work.recipe.maxPages,
        contextMessages: work.recipe.contextMessages || undefined,
        group: workGroupName(work),
        note: work.note || undefined,
        save: true,
      },
      {
        signal: taskCtrl.signal,
        onProgress: (progress) => {
          const text = progressText(progress);
          const stage = progressStage(progress);
          if (task) {
            task.stage = stage;
            task.phase = text;
            task.page = progress.page ?? task.page;
            task.pages = progress.pages ?? task.pages;
            task.updatedAt = Date.now();
          }
          scrollGen.phase = text;
          scrollGen.page = progress.page ?? 0;
          scrollGen.pages = progress.pages ?? 0;
          notifyFloorTasks();
        },
        onPlan: async (plan) => {
          if (createdVariant) return;
          const { liveWork, liveChapter } = findLive();
          if (!liveWork || !liveChapter) {
            throw new Error('这一话在生成期间被删除或重新读取了');
          }
          createdVariant = addChapterVariant(liveWork, liveChapter, 'rewrite', [], artistId, artistName);
          createdVariant.status = 'drawing';
          createdVariant.plan = plan;
          createdVariant.planWidth = px?.width;
          createdVariant.planHeight = px?.height;
          if (task) {
            task.stage = 'generating';
            task.pages = plan.pages.length;
            task.updatedAt = Date.now();
          }
          scrollGen.pages = plan.pages.length;
          notifyFloorTasks();
          await persist();
          const shortNote =
            plan.pages.length < work.recipe.minPages
              ? `（少于设定的 ${work.recipe.minPages} 页，已直接保留）`
              : '';
          showToast(`提示词好了：${plan.pages.length} 页${shortNote}，开始逐页重画`, 'success', 5000);
        },
        onPage: async (page, index, total) => {
          if (!createdVariant) return;
          await appendVariantPage(work.id, chapter.id, createdVariant.id, page);
          if (task) {
            task.stage = 'generating';
            task.page = Math.max(task.page, index + 1);
            task.pages = total;
            task.updatedAt = Date.now();
          }
          scrollGen.page = Math.max(scrollGen.page, index + 1);
          scrollGen.pages = total;
          notifyFloorTasks();
        },
      },
    );
    checkPageSize(result.pages, px);

    const { liveWork, liveChapter } = findLive();
    if (!liveWork || !liveChapter) {
      throw new Error('这一话在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
    }
    const variantNow = createdVariant as ScrollVariant | null;
    if (!variantNow) {
      const pages: ScrollPage[] = result.pages
        .filter((page) => Boolean(page.path))
        .map((page) => ({ path: page.path!, texts: extractPageTexts(page.prompt) }));
      if (!pages.length) throw new Error('重写后没有产出可用的图片');
      createdVariant = addChapterVariant(liveWork, liveChapter, 'rewrite', pages, artistId, artistName);
      createdVariant.status = 'done';
    } else {
      for (const page of result.pages) {
        await appendVariantPage(work.id, chapter.id, variantNow.id, page);
      }
      const liveVariant = liveChapter.variants?.find((item) => item.id === variantNow.id) ?? variantNow;
      const planned = liveVariant.plan?.pages.length ?? liveVariant.pages.length;
      if (liveVariant.pages.length >= planned) {
        liveVariant.status = 'done';
        delete liveVariant.plan;
        delete liveVariant.planWidth;
        delete liveVariant.planHeight;
      } else {
        liveVariant.status = 'partial';
      }
      createdVariant = liveVariant;
    }
    liveWork.updatedAt = Date.now();
    const saved = await persist();
    const finalVariant = createdVariant;
    if (finalVariant.status === 'partial') {
      const planned = finalVariant.plan?.pages.length ?? finalVariant.pages.length;
      showToast(
        `重写画了 ${finalVariant.pages.length}/${planned} 页，还有页没落盘；在「${finalVariant.label}」下点「继续画」可补齐。`,
        'warning',
        12000,
      );
    } else {
      showToast(
        saved
          ? `已重写并加入「${finalVariant.label}」，在话标题旁的下拉框切换`
          : '重写画完了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
        saved ? 'success' : 'error',
        6000,
      );
    }
    return finalVariant;
  } catch (error) {
    const isAborted =
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error as { code?: string })?.code === 'aborted';
    const message = isAborted ? '已取消重写' : error instanceof Error ? error.message : String(error);
    if (task) {
      task.error = isAborted ? '' : message;
      task.updatedAt = Date.now();
    }
    scrollGen.error = isAborted ? '' : message;
    if (createdVariant) {
      const { liveWork, liveChapter } = findLive();
      const liveVariant = liveChapter?.variants?.find((item) => item.id === createdVariant!.id) ?? createdVariant;
      liveVariant.status = 'partial';
      if (liveWork) liveWork.updatedAt = Date.now();
      await persist();
      const planned = liveVariant.plan?.pages.length ?? 0;
      if (!isAborted && Number.isInteger(primaryFloor)) {
        scrollAlerts.push({
          id: uid('alert'),
          chatId: normalizeChatKey(chatId),
          floor: primaryFloor,
          workId: work.id,
          workTitle: work.title,
          message: `重写画到 ${liveVariant.pages.length}/${planned} 页时停了：${message}`,
          at: Date.now(),
        });
      }
      showToast(
        `重写画到 ${liveVariant.pages.length}/${planned} 页时停了：${message}。已画的页保留在「${liveVariant.label}」，可切换查看或点「继续画」。`,
        'warning',
        12000,
      );
      return liveVariant;
    }
    if (!isAborted && Number.isInteger(primaryFloor)) {
      scrollAlerts.push({
        id: uid('alert'),
        chatId: normalizeChatKey(chatId),
        floor: primaryFloor,
        workId: work.id,
        workTitle: work.title,
        message,
        at: Date.now(),
      });
    }
    showToast(message, isAborted ? 'info' : 'error');
    return null;
  } finally {
    if (taskKey) floorControllers.delete(taskKey);
    if (controller === taskCtrl) controller = null;
    if (task) {
      task.running = false;
      task.updatedAt = Date.now();
    }
    const stillRunning = anyFloorRunning();
    scrollGen.running = stillRunning;
    if (!stillRunning) {
      scrollGen.phase = '';
      scrollGen.page = 0;
      scrollGen.pages = 0;
    }
    notifyFloorTasks();
  }
}

/** 一页生成完就写进章节并落库；中途退出也不会丢已经画好的页。 */
async function appendChapterPage(
  workId: string,
  chapterId: string,
  page: RecipePage,
): Promise<boolean> {
  if (!page.path) return false;
  const liveWork = scroll.works.find((item) => item.id === workId);
  const liveChapter = liveWork?.chapters.find((item) => item.id === chapterId);
  if (!liveWork || !liveChapter) return false;
  if (liveChapter.pages.some((item) => item.path === page.path)) return false;
  liveChapter.pages.push({ path: page.path, texts: extractPageTexts(page.prompt) });
  liveChapter.status = 'drawing';
  // 逐页生成：每落地一页就记一次「最新产出」，楼层多了也能一键跳到它
  touchChapterActivity(liveChapter, liveChapter.pages.length - 1);
  if (!liveWork.cover) liveWork.cover = imageSrc(page.path);
  liveWork.updatedAt = Date.now();
  await persist();
  return true;
}

/** 这一话是否还没画完、可以继续。 */
/** 一页重画完就写进对应版本并落库；中途失败也不会丢已经画好的页。 */
async function appendVariantPage(
  workId: string,
  chapterId: string,
  variantId: string,
  page: RecipePage,
): Promise<boolean> {
  if (!page.path) return false;
  const liveWork = scroll.works.find((item) => item.id === workId);
  const liveChapter = liveWork?.chapters.find((item) => item.id === chapterId);
  const liveVariant = liveChapter?.variants?.find((item) => item.id === variantId);
  if (!liveWork || !liveChapter || !liveVariant) return false;
  if (liveVariant.pages.some((item) => item.path === page.path)) return true;
  liveVariant.pages.push({ path: page.path, texts: extractPageTexts(page.prompt) });
  touchChapterActivity(liveChapter, liveVariant.pages.length - 1, liveVariant.id);
  liveWork.updatedAt = Date.now();
  await persist();
  return true;
}

/** 这一话（或当前选中的版本）计划的总页数；已完成返回 0。 */
export function chapterPlannedCount(chapter: ScrollChapter): number {
  const active = chapterActiveVariant(chapter);
  if (active) {
    if (active.status === 'done') return 0;
    return active.plan?.pages.length || active.sourcePaths?.length || 0;
  }
  if (chapter.status === 'done') return 0;
  return chapter.plan?.pages.length ?? 0;
}

/** 这一话（或当前选中的重画版本）是否画了一半、可以点「继续画」。 */
export function chapterNeedsResume(chapter: ScrollChapter): boolean {
  const active = chapterActiveVariant(chapter);
  if (active) {
    const total = chapterPlannedCount(chapter);
    return total > 0 && active.status !== 'done' && active.pages.length < total;
  }
  const total = chapter.plan?.pages.length ?? 0;
  return total > 0 && chapter.status !== 'done' && chapter.pages.length < total;
}

export async function generateScrollChapter(
  work: ScrollWork,
  floors: number[],
): Promise<ScrollChapter | null> {
  if (!recipeReady()) {
    showToast('请先把柏宝绘更新到带画卷接口的版本', 'warning');
    return null;
  }
  if (!work.recipe.presetId) {
    showToast('这本画卷还没选预设', 'warning');
    return null;
  }
  const chatId = currentChatId();
  if (work.chatId && work.chatId !== 'local' && chatId && work.chatId !== chatId) {
    showToast('这本画卷属于另一个聊天档，先切回那个聊天再画', 'warning');
    return null;
  }

  const primaryFloor = floors[0];
  const taskKey = Number.isInteger(primaryFloor) ? floorTaskKey(primaryFloor, chatId) : '';
  if (taskKey && scrollFloorTasks[taskKey]?.running) {
    showToast(`#${primaryFloor} 正在画，点印章可查看进度`, 'warning');
    return null;
  }

  const taskCtrl = new AbortController();
  if (taskKey) floorControllers.set(taskKey, taskCtrl);
  else controller = taskCtrl;

  const task: ScrollFloorTask | null = taskKey
    ? (scrollFloorTasks[taskKey] = reactive({
        key: taskKey,
        chatId: normalizeChatKey(chatId),
        floor: primaryFloor,
        workId: work.id,
        workTitle: work.title,
        running: true,
        stage: 'preparing',
        phase: '正在准备…',
        page: 0,
        pages: 0,
        error: '',
        updatedAt: Date.now(),
      }))
    : null;

  scrollGen.running = true;
  scrollGen.phase = '正在准备…';
  scrollGen.page = 0;
  scrollGen.pages = 0;
  scrollGen.error = '';
  scrollGen.workId = work.id;
  notifyFloorTasks();

  let created: ScrollChapter | null = null;
  const findWork = (): ScrollWork | null =>
    scroll.works.find((item) => item.id === work.id) ?? null;

  try {
    const px = workPageSize(work.recipe);
    const result = await generateFromRecipe(
      {
        floors,
        presetId: work.recipe.presetId,
        // 空串是“明确不用画师串”；undefined 会退回百宝汇当前画师串，那不是画卷要的。
        artistId: work.recipe.artistId,
        size: work.recipe.size === 'auto' ? undefined : work.recipe.size,
        width: px?.width,
        height: px?.height,
        minPages: work.recipe.minPages,
        maxPages: work.recipe.maxPages,
        contextMessages: work.recipe.contextMessages || undefined,
        group: workGroupName(work),
        note: work.note || undefined,
        save: true,
      },
      {
        signal: taskCtrl.signal,
        onProgress: (progress) => {
          const text = progressText(progress);
          const stage = progressStage(progress);
          if (task) {
            task.stage = stage;
            task.phase = text;
            task.page = progress.page ?? task.page;
            task.pages = progress.pages ?? task.pages;
            task.updatedAt = Date.now();
          }
          scrollGen.phase = text;
          scrollGen.page = progress.page ?? 0;
          scrollGen.pages = progress.pages ?? 0;
          notifyFloorTasks();
        },
        // 提示词一出来就先建章节并落库：后面哪一页失败/退出，这一话都还在。
        onPlan: async (plan) => {
          if (created) return;
          const liveWork = findWork();
          if (!liveWork) throw new Error('这本画卷在生成期间被删除或重新读取了');
          const chapter: ScrollChapter = {
            id: uid('chapter'),
            title: `第${liveWork.chapters.length + 1}话`,
            floors: [...floors],
            pages: [],
            status: 'drawing',
            plan,
            planWidth: px?.width,
            planHeight: px?.height,
            createdAt: Date.now(),
            recipe: { ...liveWork.recipe },
          };
          liveWork.chapters.push(chapter);
          sortChapters(liveWork);
          liveWork.updatedAt = Date.now();
          created = chapter;
          if (task) {
            task.stage = 'generating';
            task.pages = plan.pages.length;
            task.updatedAt = Date.now();
          }
          scrollGen.pages = plan.pages.length;
          notifyFloorTasks();
          await persist();
          const shortNote =
            plan.pages.length < work.recipe.minPages
              ? `（少于设定的 ${work.recipe.minPages} 页，已直接保留）`
              : '';
          showToast(`提示词好了：${plan.pages.length} 页${shortNote}，开始一页一页画`, 'success', 5000);
        },
        onPage: async (page, index, total) => {
          if (!created) return;
          await appendChapterPage(work.id, created.id, page);
          scrollGen.page = Math.max(scrollGen.page, index + 1);
          scrollGen.pages = total;
        },
      },
    );
    checkPageSize(result.pages, px);

    const liveWork = findWork();
    if (!liveWork) {
      throw new Error('这本画卷在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
    }

    const chapterNow = created as ScrollChapter | null;
    if (!chapterNow) {
      // 旧版百宝绘没有 onPlan/onPage：退化成“全部画完再一次性加入”。
      const pages: ScrollPage[] = result.pages
        .filter((page) => Boolean(page.path))
        .map((page) => ({ path: page.path!, texts: extractPageTexts(page.prompt) }));
      if (!pages.length) throw new Error('图已经生成，但落盘失败，没有可加入画卷的页');
      const chapter: ScrollChapter = {
        id: uid('chapter'),
        title: `第${liveWork.chapters.length + 1}话`,
        floors: [...floors],
        pages,
        status: 'done',
        createdAt: Date.now(),
        recipe: { ...liveWork.recipe },
      };
      liveWork.chapters.push(chapter);
      sortChapters(liveWork);
      liveWork.updatedAt = Date.now();
      if (!liveWork.cover) liveWork.cover = imageSrc(pages[0].path);
      created = chapter;
    } else {
      // onPage 可能因为旧版/异常漏掉几页：以最终结果补齐，并按 path 去重。
      for (const page of result.pages) await appendChapterPage(work.id, chapterNow.id, page);
      const liveChapter = liveWork.chapters.find((item) => item.id === chapterNow.id) ?? null;
      if (liveChapter) {
        const planned = liveChapter.plan?.pages.length ?? liveChapter.pages.length;
        if (liveChapter.pages.length >= planned) {
          liveChapter.status = 'done';
          delete liveChapter.plan;
          delete liveChapter.planWidth;
          delete liveChapter.planHeight;
        } else {
          // 有计划页没落盘：保留 plan，让用户能继续画，而不是假装完成。
          liveChapter.status = 'partial';
        }
        created = liveChapter;
      }
      liveWork.updatedAt = Date.now();
    }

    const saved = await persist();
    const finalChapter = created;
    if (!finalChapter) throw new Error('章节没有写进画卷');
    const planned = finalChapter.plan?.pages.length ?? finalChapter.pages.length;
    if (finalChapter.status === 'partial') {
      showToast(
        `画了 ${finalChapter.pages.length}/${planned} 页，还有页没落盘；点「继续画」可以接着画。`,
        'warning',
        12000,
      );
    } else {
      showToast(
        saved
          ? `画完了：${chapterDisplayTitle(liveWork, finalChapter)} · ${finalChapter.pages.length} 页`
          : '图画完了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
        saved ? 'success' : 'error',
        saved ? 6000 : 12000,
      );
    }
    return finalChapter;
  } catch (error) {
    const isAborted =
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error as { code?: string })?.code === 'aborted';
    const message = isAborted ? '已取消生成' : error instanceof Error ? error.message : String(error);
    if (task) {
      task.error = isAborted ? '' : message;
      task.updatedAt = Date.now();
    }
    scrollGen.error = isAborted ? '' : message;
    if (created) {
      const liveWork = findWork();
      const liveChapter = liveWork?.chapters.find((item) => item.id === created!.id) ?? null;
      if (liveChapter) {
        liveChapter.status = 'partial';
        liveWork!.updatedAt = Date.now();
      }
      await persist();
      const done = liveChapter?.pages.length ?? 0;
      const total = liveChapter?.plan?.pages.length ?? 0;
      if (!isAborted && Number.isInteger(primaryFloor)) {
        scrollAlerts.push({
          id: uid('alert'),
          chatId: normalizeChatKey(chatId),
          floor: primaryFloor,
          workId: work.id,
          workTitle: work.title,
          message: `画到 ${done}/${total} 页时停了：${message}`,
          at: Date.now(),
        });
      }
      showToast(
        `画到 ${done}/${total} 页时停了：${message}。已画的页都保存了，可以点「继续画」接着画。`,
        'warning',
        12000,
      );
      return liveChapter;
    }
    if (!isAborted && Number.isInteger(primaryFloor)) {
      scrollAlerts.push({
        id: uid('alert'),
        chatId: normalizeChatKey(chatId),
        floor: primaryFloor,
        workId: work.id,
        workTitle: work.title,
        message,
        at: Date.now(),
      });
    }
    showToast(message, isAborted ? 'info' : 'error');
    return null;
  } finally {
    if (taskKey) floorControllers.delete(taskKey);
    else controller = null;
    if (task) {
      task.running = false;
      task.updatedAt = Date.now();
    }
    const stillRunning = anyFloorRunning();
    scrollGen.running = stillRunning;
    if (!stillRunning) {
      scrollGen.phase = '';
      scrollGen.page = 0;
      scrollGen.pages = 0;
    }
    notifyFloorTasks();
  }
}

/** 用章节里保存的 plan 从缺的那页继续画，不重跑 LLM。 */
export async function resumeChapter(
  work: ScrollWork,
  chapter: ScrollChapter,
): Promise<ScrollChapter | null> {
  if (scrollGen.running) {
    showToast('已有话正在画，等它结束再继续', 'warning');
    return null;
  }
  const activeVariant = chapterActiveVariant(chapter);
  if (activeVariant && activeVariant.status !== 'done') {
    if (activeVariant.kind === 'artist' && activeVariant.sourcePaths?.length) {
      const sourcePaths = activeVariant.sourcePaths;
      if (activeVariant.pages.length >= sourcePaths.length) {
        activeVariant.status = 'done';
        delete activeVariant.sourcePaths;
        await persist();
        return chapter;
      }
      controller = new AbortController();
      scrollGen.running = true;
      scrollGen.phase = '正在继续换画师重画…';
      scrollGen.page = activeVariant.pages.length;
      scrollGen.pages = sourcePaths.length;
      scrollGen.error = '';
      scrollGen.workId = work.id;
      const findLive = () => {
        const liveWork = scroll.works.find((item) => item.id === work.id);
        const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
        const liveVariant = liveChapter?.variants?.find((item) => item.id === activeVariant.id);
        return { liveWork, liveChapter, liveVariant };
      };
      try {
        const px =
          activeVariant.planWidth && activeVariant.planHeight
            ? { width: activeVariant.planWidth, height: activeVariant.planHeight }
            : workPageSize(work.recipe);
        for (let index = activeVariant.pages.length; index < sourcePaths.length; index += 1) {
          scrollGen.phase = `正在继续换画师 ${index + 1}/${sourcePaths.length} 页…`;
          scrollGen.page = index + 1;
          const result = await regeneratePage(
            {
              path: sourcePaths[index],
              artistId: activeVariant.artistId,
              seed: activeVariant.seed ? activeVariant.seed + index : undefined,
              width: px?.width,
              height: px?.height,
            },
            { signal: controller.signal },
          );
          if (result.path) {
            await appendVariantPage(work.id, chapter.id, activeVariant.id, result);
          }
        }
        const { liveWork, liveChapter, liveVariant } = findLive();
        if (liveVariant) {
          if (liveVariant.pages.length >= sourcePaths.length) {
            liveVariant.status = 'done';
            delete liveVariant.sourcePaths;
            delete liveVariant.planWidth;
            delete liveVariant.planHeight;
            delete liveVariant.seed;
          } else {
            liveVariant.status = 'partial';
          }
        }
        if (liveWork) liveWork.updatedAt = Date.now();
        await persist();
        showToast(
          `「${activeVariant.label}」继续画完了 · ${liveVariant?.pages.length ?? activeVariant.pages.length} 页`,
          'success',
          6000,
        );
        return liveChapter ?? chapter;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        scrollGen.error = message;
        const { liveWork, liveChapter, liveVariant } = findLive();
        if (liveVariant) liveVariant.status = 'partial';
        if (liveWork) liveWork.updatedAt = Date.now();
        await persist();
        showToast(
          `继续换画师到 ${liveVariant?.pages.length ?? activeVariant.pages.length}/${sourcePaths.length} 页时停了：${message}。已画的页都在。`,
          'warning',
          12000,
        );
        return liveChapter ?? chapter;
      } finally {
        scrollGen.running = false;
        scrollGen.phase = '';
        scrollGen.page = 0;
        scrollGen.pages = 0;
        controller = null;
      }
    }
    if (activeVariant.plan?.pages.length) {
      const plan = activeVariant.plan;
      controller = new AbortController();
      scrollGen.running = true;
      scrollGen.phase = '正在继续画…';
      scrollGen.page = activeVariant.pages.length;
      scrollGen.pages = plan.pages.length;
      scrollGen.error = '';
      scrollGen.workId = work.id;
      const findLive = () => {
        const liveWork = scroll.works.find((item) => item.id === work.id);
        const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
        const liveVariant = liveChapter?.variants?.find((item) => item.id === activeVariant.id);
        return { liveWork, liveChapter, liveVariant };
      };
      try {
        const px =
          activeVariant.planWidth && activeVariant.planHeight
            ? { width: activeVariant.planWidth, height: activeVariant.planHeight }
            : workPageSize(work.recipe);
        await generateFromRecipe(
          {
            floors: [...chapter.floors],
            presetId: work.recipe.presetId,
            artistId: activeVariant.artistId,
            size: work.recipe.size === 'auto' ? undefined : work.recipe.size,
            width: px?.width,
            height: px?.height,
            plan,
            startIndex: activeVariant.pages.length,
            group: workGroupName(work),
            note: work.note || undefined,
            save: true,
          },
          {
            signal: controller.signal,
            onProgress: (progress) => {
              scrollGen.phase = progressText(progress);
              scrollGen.page = progress.page ?? scrollGen.page;
              scrollGen.pages = progress.pages ?? plan.pages.length;
            },
            onPage: async (page, index, total) => {
              await appendVariantPage(work.id, chapter.id, activeVariant.id, page);
              scrollGen.page = Math.max(scrollGen.page, index + 1);
              scrollGen.pages = total;
            },
          },
        );
        const { liveWork, liveChapter, liveVariant } = findLive();
        if (liveVariant) {
          if (liveVariant.pages.length >= plan.pages.length) {
            liveVariant.status = 'done';
            delete liveVariant.plan;
            delete liveVariant.planWidth;
            delete liveVariant.planHeight;
          } else {
            liveVariant.status = 'partial';
          }
        }
        if (liveWork) liveWork.updatedAt = Date.now();
        await persist();
        showToast(
          `「${activeVariant.label}」继续画完了 · ${liveVariant?.pages.length ?? activeVariant.pages.length} 页`,
          'success',
          6000,
        );
        return liveChapter ?? chapter;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        scrollGen.error = message;
        const { liveWork, liveChapter, liveVariant } = findLive();
        if (liveVariant) liveVariant.status = 'partial';
        if (liveWork) liveWork.updatedAt = Date.now();
        await persist();
        showToast(
          `继续画到 ${liveVariant?.pages.length ?? activeVariant.pages.length}/${plan.pages.length} 页时停了：${message}。已画的页都在。`,
          'warning',
          12000,
        );
        return liveChapter ?? chapter;
      } finally {
        scrollGen.running = false;
        scrollGen.phase = '';
        scrollGen.page = 0;
        scrollGen.pages = 0;
        controller = null;
      }
    }
  }
  if (!chapter.plan?.pages.length) {
    showToast('这一话没有可续画的计划，只能重画', 'warning');
    return null;
  }
  const plan = chapter.plan;
  controller = new AbortController();
  scrollGen.running = true;
  scrollGen.phase = '正在继续画…';
  scrollGen.page = chapter.pages.length;
  scrollGen.pages = plan.pages.length;
  scrollGen.error = '';
  scrollGen.workId = work.id;

  const findWork = (): ScrollWork | null =>
    scroll.works.find((item) => item.id === work.id) ?? null;

  try {
    const px =
      chapter.planWidth && chapter.planHeight
        ? { width: chapter.planWidth, height: chapter.planHeight }
        : workPageSize(work.recipe);
    await generateFromRecipe(
      {
        floors: [...chapter.floors],
        presetId: work.recipe.presetId,
        artistId: work.recipe.artistId,
        size: work.recipe.size === 'auto' ? undefined : work.recipe.size,
        width: px?.width,
        height: px?.height,
        plan,
        startIndex: chapter.pages.length,
        group: workGroupName(work),
        note: work.note || undefined,
        save: true,
      },
      {
        signal: controller.signal,
        onProgress: (progress) => {
          scrollGen.phase = progressText(progress);
          scrollGen.page = progress.page ?? scrollGen.page;
          scrollGen.pages = progress.pages ?? plan.pages.length;
        },
        onPage: async (page, index, total) => {
          await appendChapterPage(work.id, chapter.id, page);
          scrollGen.page = Math.max(scrollGen.page, index + 1);
          scrollGen.pages = total;
        },
      },
    );

    const liveWork = findWork();
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id) ?? null;
    if (liveChapter) {
      if (liveChapter.pages.length >= plan.pages.length) {
        liveChapter.status = 'done';
        delete liveChapter.plan;
        delete liveChapter.planWidth;
        delete liveChapter.planHeight;
      } else {
        liveChapter.status = 'partial';
      }
    }
    if (liveWork) liveWork.updatedAt = Date.now();
    const saved = await persist();
    if (liveChapter) {
      if (liveChapter.status === 'partial') {
        showToast(
          `继续画到 ${liveChapter.pages.length}/${plan.pages.length} 页，还剩几页；可以再点「继续画」。`,
          'warning',
          12000,
        );
      } else {
        showToast(
          saved
            ? `画完了：${chapterDisplayTitle(liveWork!, liveChapter)} · ${liveChapter.pages.length} 页`
            : '图画完了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
          saved ? 'success' : 'error',
          saved ? 6000 : 12000,
        );
      }
    }
    return liveChapter;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scrollGen.error = message;
    const liveWork = findWork();
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id) ?? null;
    if (liveChapter) liveChapter.status = 'partial';
    if (liveWork) liveWork.updatedAt = Date.now();
    await persist();
    const done = liveChapter?.pages.length ?? chapter.pages.length;
    showToast(
      `继续画到 ${done}/${plan.pages.length} 页时停了：${message}。已画的页都在。`,
      'warning',
      12000,
    );
    return liveChapter;
  } finally {
    scrollGen.running = false;
    scrollGen.phase = '';
    scrollGen.page = 0;
    scrollGen.pages = 0;
    controller = null;
  }
}
