import { computed, reactive } from 'vue';
import { imageSrc } from '../core/cover';
import { kvGetStrict, kvSet, kvSetStrict } from '../core/db';
import { currentCharacterName, currentChatId } from '../core/env';
import { listGallery } from '../core/images';
import {
  generateFromRecipe,
  recipeReady,
  regeneratePage,
  type RecipeProgress,
} from '../core/recipe';
import { showToast } from '../ui/uiState';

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
  minPages: number;
  maxPages: number;
  /** 0 = 跟随柏宝绘设置。 */
  contextMessages: number;
}

export interface ScrollPage {
  /** 只存图片路径；提示词/种子/时间以百宝汇 sidecar 为唯一来源。 */
  path: string;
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
  createdAt: number;
  recipe: ScrollRecipe;
}

export interface ScrollWork {
  id: string;
  chatId: string;
  character: string;
  title: string;
  cover: string;
  note: string;
  recipe: ScrollRecipe;
  chapters: ScrollChapter[];
  /** 明确删掉过的图片路径；「找回图片」必须跳过，避免删了又被找回来。 */
  ignoredPaths?: string[];
  createdAt: number;
  updatedAt: number;
}

const WORKS_KEY = 'scroll:works:v1';
const ACTIVE_KEY = 'scroll:active:v1';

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
});

export const scrollGen = reactive({
  running: false,
  phase: '',
  page: 0,
  pages: 0,
  error: '',
  workId: '',
});

let controller: AbortController | null = null;
let persistQueue: Promise<boolean> = Promise.resolve(true);

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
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

export async function loadScrolls(): Promise<void> {
  if (scroll.loading) return;
  // 生成中不能重新读盘：读回来的会是新对象，生成结束时加入的章节会挂在旧对象上，
  // 表现就是“提示画完了，但画卷里没有”。生成结束后再靠 persistQueue 等落库。
  if (scrollGen.running) return;
  // 上一次没保存成功时，内存里的目录才是最新的；重新读盘会把它覆盖掉。
  if (scroll.loaded && scroll.saveError) return;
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
      return;
    }
    if (stored.value !== null && !Array.isArray(stored.value)) {
      scroll.loadError = '画卷目录格式损坏，已停止读取。';
      scroll.loaded = false;
      return;
    }
    scroll.works = (stored.value ?? []).filter(
      (work): work is ScrollWork =>
        Boolean(work) &&
        typeof work.id === 'string' &&
        typeof work.title === 'string' &&
        Array.isArray(work.chapters),
    );
    let migrated = false;
    for (const work of scroll.works) {
      if (migrateLegacyRedraws(work)) migrated = true;
      sortChapters(work);
    }
    if (migrated) persist();

    const active = await kvGetStrict<string>(ACTIVE_KEY);
    if (active.ok && typeof active.value === 'string' && scroll.works.some((work) => work.id === active.value)) {
      scroll.activeId = active.value;
    } else if (scroll.works.length) {
      scroll.activeId = scroll.works[0].id;
    } else {
      scroll.activeId = '';
    }
    scroll.loaded = true;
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
  const work: ScrollWork = {
    id: uid('scroll'),
    chatId: currentChatId() || 'local',
    character: currentCharacterName() || '未命名角色',
    title: input.title.trim() || '未命名画卷',
    cover: input.cover ?? '',
    note: input.note ?? '',
    recipe: { ...input.recipe },
    chapters: [],
    createdAt: now,
    updatedAt: now,
  };
  scroll.works.unshift(work);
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
  if (typeof patch.cover === 'string') work.cover = patch.cover;
  if (typeof patch.note === 'string') work.note = patch.note;
  if (patch.recipe) work.recipe = { ...patch.recipe };
  work.updatedAt = Date.now();
  persist();
  return work;
}

export function deleteWork(id: string): void {
  const index = scroll.works.findIndex((work) => work.id === id);
  if (index < 0) return;
  scroll.works.splice(index, 1);
  if (scroll.activeId === id) {
    scroll.activeId = scroll.works[0]?.id ?? '';
    void kvSet(ACTIVE_KEY, scroll.activeId);
  }
  persist();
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
  work.updatedAt = Date.now();
  return variant;
}

export function deleteChapter(workId: string, chapterId: string): void {
  const work = scroll.works.find((item) => item.id === workId);
  if (!work) return;
  const index = work.chapters.findIndex((chapter) => chapter.id === chapterId);
  if (index < 0) return;
  const [removed] = work.chapters.splice(index, 1);
  // 图片本身不删，但必须记住“用户主动删过”，否则「找回图片」会把它们复活。
  markIgnored(work, removed.pages);
  for (const variant of removed.variants ?? []) markIgnored(work, variant.pages);
  work.updatedAt = Date.now();
  persist();
}

function normalizePath(path: string): string {
  return String(path || '').replace(/^\/+/, '');
}

function markIgnored(work: ScrollWork, pages: ScrollPage[]): void {
  const ignored = new Set((work.ignoredPaths ?? []).map(normalizePath));
  for (const page of pages) ignored.add(normalizePath(page.path));
  work.ignoredPaths = [...ignored];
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
export function deleteChapterVersion(workId: string, chapterId: string): boolean {
  const work = scroll.works.find((item) => item.id === workId);
  const chapter = work?.chapters.find((item) => item.id === chapterId);
  if (!work || !chapter) return false;
  const active = chapterActiveVariant(chapter);
  if (active) {
    markIgnored(work, active.pages);
    chapter.variants = (chapter.variants ?? []).filter((variant) => variant.id !== active.id);
    chapter.activeVariantId = undefined;
  } else if (!chapter.variants?.length) {
    deleteChapter(workId, chapterId);
    return true;
  } else {
    markIgnored(work, chapter.pages);
    const promoted = chapter.variants.shift()!;
    chapter.pages = promoted.pages;
    chapter.recipe = { ...promoted.recipe };
    chapter.activeVariantId = undefined;
  }
  work.updatedAt = Date.now();
  persist();
  return true;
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
  const folderName = `柏宝绘_画卷_${safeFolder(work.title)}`;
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
}

function generationBlocked(work: ScrollWork): boolean {
  if (scrollGen.running) {
    showToast('已有一话正在画，等它完成再点', 'warning');
    return true;
  }
  if (!recipeReady()) {
    showToast('请先把柏宝绘更新到带画卷接口的版本', 'warning');
    return true;
  }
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
  if (generationBlocked(work)) return null;
  const source = chapterPages(chapter);
  if (!source.length) {
    showToast('这一话没有可重画的页', 'warning');
    return null;
  }

  controller = new AbortController();
  scrollGen.running = true;
  scrollGen.phase = '正在准备重画…';
  scrollGen.page = 0;
  scrollGen.pages = source.length;
  scrollGen.error = '';
  scrollGen.workId = work.id;

  try {
    const pages: ScrollPage[] = [];
    for (let index = 0; index < source.length; index += 1) {
      scrollGen.phase = `正在换画师重画 ${index + 1}/${source.length} 页…`;
      scrollGen.page = index + 1;
      const result = await regeneratePage(
        {
          path: source[index].path,
          artistId,
          seed: seed ? seed + index : undefined,
        },
        { signal: controller.signal },
      );
      if (result.path) pages.push({ path: result.path });
    }
    if (!pages.length) throw new Error('重画没有产出可用的图片');
    // 生成期间画卷可能被重新读取/切换，必须挂回当前数组里的同一本、同一话。
    const liveWork = scroll.works.find((item) => item.id === work.id);
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
    if (!liveWork || !liveChapter) {
      throw new Error('这一话在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
    }
    const variant = addChapterVariant(liveWork, liveChapter, 'artist', pages, artistId, artistName);
    const saved = await persist();
    showToast(
      saved
        ? `已加入「${variant.label}」，在话标题旁的下拉框切换`
        : '图画完了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
      saved ? 'success' : 'error',
      6000,
    );
    return variant;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scrollGen.error = message;
    showToast(message, 'error');
    return null;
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

  controller = new AbortController();
  scrollGen.running = true;
  scrollGen.phase = '正在准备重写…';
  scrollGen.page = 0;
  scrollGen.pages = 0;
  scrollGen.error = '';
  scrollGen.workId = work.id;

  try {
    const result = await generateFromRecipe(
      {
        floors: [...chapter.floors],
        presetId: work.recipe.presetId,
        artistId,
        size: work.recipe.size === 'auto' ? undefined : work.recipe.size,
        minPages: work.recipe.minPages,
        maxPages: work.recipe.maxPages,
        contextMessages: work.recipe.contextMessages || undefined,
        group: `画卷_${safeFolder(work.title)}`,
        note: work.note || undefined,
        save: true,
      },
      {
        signal: controller.signal,
        onProgress: (progress) => {
          scrollGen.phase = progressText(progress);
          scrollGen.page = progress.page ?? 0;
          scrollGen.pages = progress.pages ?? 0;
        },
      },
    );

    const pages: ScrollPage[] = result.pages
      .filter((page) => Boolean(page.path))
      .map((page) => ({ path: page.path! }));
    if (!pages.length) throw new Error('重写后没有产出可用的图片');
    const liveWork = scroll.works.find((item) => item.id === work.id);
    const liveChapter = liveWork?.chapters.find((item) => item.id === chapter.id);
    if (!liveWork || !liveChapter) {
      throw new Error('这一话在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
    }
    const variant = addChapterVariant(liveWork, liveChapter, 'rewrite', pages, artistId, artistName);
    const saved = await persist();
    showToast(
      saved
        ? `已重写并加入「${variant.label}」，在话标题旁的下拉框切换`
        : '重写画完了，但画卷目录没保存。先别关页面，点顶部「重新保存」。',
      saved ? 'success' : 'error',
      6000,
    );
    return variant;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scrollGen.error = message;
    showToast(message, 'error');
    return null;
  } finally {
    scrollGen.running = false;
    scrollGen.phase = '';
    scrollGen.page = 0;
    scrollGen.pages = 0;
    controller = null;
  }
}

export async function generateScrollChapter(
  work: ScrollWork,
  floors: number[],
): Promise<ScrollChapter | null> {
  if (scrollGen.running) {
    showToast('上一话还在画，等它结束再点', 'warning');
    return null;
  }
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

  controller = new AbortController();
  scrollGen.running = true;
  scrollGen.phase = '正在准备…';
  scrollGen.page = 0;
  scrollGen.pages = 0;
  scrollGen.error = '';
  scrollGen.workId = work.id;

  try {
    const result = await generateFromRecipe(
      {
        floors,
        presetId: work.recipe.presetId,
        // 空串是“明确不用画师串”；undefined 会退回百宝汇当前画师串，那不是画卷要的。
        artistId: work.recipe.artistId,
        size: work.recipe.size === 'auto' ? undefined : work.recipe.size,
        minPages: work.recipe.minPages,
        maxPages: work.recipe.maxPages,
        contextMessages: work.recipe.contextMessages || undefined,
        group: `画卷_${safeFolder(work.title)}`,
        note: work.note || undefined,
        save: true,
      },
      {
        signal: controller.signal,
        onProgress: (progress) => {
          scrollGen.phase = progressText(progress);
          scrollGen.page = progress.page ?? 0;
          scrollGen.pages = progress.pages ?? 0;
        },
      },
    );

    const now = Date.now();
    const pages: ScrollPage[] = result.pages
      .filter((page) => Boolean(page.path))
      .map((page) => ({ path: page.path! }));
    if (!pages.length) throw new Error('图已经生成，但落盘失败，没有可加入画卷的页');

    // 生成期间画卷可能被重新读取；必须挂回当前数组里的同一本，不能再往旧对象上挂。
    const liveWork = scroll.works.find((item) => item.id === work.id);
    if (!liveWork) {
      throw new Error('这本画卷在生成期间被删除或重新读取了；图片还在柏宝绘，未写入画卷');
    }
    const chapter: ScrollChapter = {
      id: uid('chapter'),
      title: `第${liveWork.chapters.length + 1}话`,
      floors: [...floors],
      pages,
      createdAt: now,
      recipe: { ...liveWork.recipe },
    };
    liveWork.chapters.push(chapter);
    sortChapters(liveWork);
    liveWork.updatedAt = now;
    if (!liveWork.cover) liveWork.cover = imageSrc(pages[0].path);
    const saved = await persist();
    showToast(
      saved
        ? `画完了：${chapterDisplayTitle(liveWork, chapter)} · ${pages.length} 页，已写入「画卷」《${liveWork.title}》`
        : `图画完了，但画卷目录没保存。图片在「柏宝绘_画卷_${safeFolder(liveWork.title)}」，先别关页面，点顶部「重新保存」。`,
      saved ? 'success' : 'error',
      saved ? 6000 : 12000,
    );
    return chapter;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    scrollGen.error = message;
    showToast(message, 'error');
    return null;
  } finally {
    scrollGen.running = false;
    scrollGen.phase = '';
    scrollGen.page = 0;
    scrollGen.pages = 0;
    controller = null;
  }
}
