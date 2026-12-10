import { computed, reactive } from 'vue';
import { imageSrc } from '../core/cover';
import { kvGetStrict, kvSet } from '../core/db';
import { currentCharacterName, currentChatId } from '../core/env';
import { generateFromRecipe, recipeReady, type RecipeProgress } from '../core/recipe';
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

export interface ScrollChapter {
  id: string;
  title: string;
  /** 用户手动改过名：保留原名，不再按楼层顺序自动编号。 */
  titleCustom?: boolean;
  floors: number[];
  pages: ScrollPage[];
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
  createdAt: number;
  updatedAt: number;
}

const WORKS_KEY = 'scroll:works:v1';
const ACTIVE_KEY = 'scroll:active:v1';

export const scroll = reactive({
  works: [] as ScrollWork[],
  loaded: false,
  loading: false,
  loadError: '',
  activeId: '',
  showAll: false,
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

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function persist(): void {
  // 必须转成普通 JSON：Vue 的 reactive Proxy 不能被 IndexedDB structuredClone，
  // 直接 put 会抛 DataCloneError，被 kvSet 静默吞掉——表现就是“画完刷新全没了”。
  const snapshot = JSON.parse(JSON.stringify(scroll.works)) as ScrollWork[];
  void kvSet(WORKS_KEY, snapshot).catch((error) => {
    console.warn('[柏宝绘相册] 画卷目录保存失败', error);
  });
}

export async function loadScrolls(): Promise<void> {
  if (scroll.loading) return;
  scroll.loading = true;
  scroll.loadError = '';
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
    for (const work of scroll.works) sortChapters(work);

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
  return work.chapters.reduce((sum, chapter) => sum + chapter.pages.length, 0);
}

export function chapterPageCount(chapter: ScrollChapter): number {
  return chapter.pages.length;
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

/** 用侧写重画一话：保留原话，新增一条“重画”记录（同一楼层，排在原话之后）。 */
export function addRedrawnChapter(
  work: ScrollWork,
  source: ScrollChapter,
  pages: ScrollPage[],
  artistId: string,
  artistName: string,
): ScrollChapter {
  const chapter: ScrollChapter = {
    id: uid('chapter'),
    title: `${chapterDisplayTitle(work, source)} · 重画`,
    titleCustom: true,
    floors: [...source.floors],
    pages,
    createdAt: Date.now(),
    recipe: { ...work.recipe, artistId, artistName },
  };
  work.chapters.push(chapter);
  sortChapters(work);
  work.updatedAt = Date.now();
  persist();
  return chapter;
}

export function deleteChapter(workId: string, chapterId: string): void {
  const work = scroll.works.find((item) => item.id === workId);
  if (!work) return;
  const index = work.chapters.findIndex((chapter) => chapter.id === chapterId);
  if (index < 0) return;
  work.chapters.splice(index, 1);
  work.updatedAt = Date.now();
  persist();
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

    const chapter: ScrollChapter = {
      id: uid('chapter'),
      title: `第${work.chapters.length + 1}话`,
      floors: [...floors],
      pages,
      createdAt: now,
      recipe: { ...work.recipe },
    };
    work.chapters.push(chapter);
    sortChapters(work);
    work.updatedAt = now;
    if (!work.cover) work.cover = imageSrc(pages[0].path);
    persist();
    showToast(`画完了：已加入《${work.title}》${chapterDisplayTitle(work, chapter)}`, 'success', 6000);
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
