import { computed, reactive } from 'vue';
import { imageSrc } from '../core/cover';
import { kvGet, kvSet } from '../core/db';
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
  void kvSet(WORKS_KEY, scroll.works).catch((error) => {
    console.warn('[柏宝绘相册] 画卷目录保存失败', error);
  });
}

export async function loadScrolls(): Promise<void> {
  if (scroll.loading) return;
  scroll.loading = true;
  try {
    // 与启动设置一样：某些 iframe/隐私模式里 IndexedDB 可能一直不回调，
    // 画卷至少要把空书柜显示出来，不能永远停在“正在读取”。
    const read = <T,>(key: string): Promise<T | null> =>
      Promise.race([
        kvGet<T>(key),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
    const saved = await read<ScrollWork[]>(WORKS_KEY);
    if (Array.isArray(saved)) {
      scroll.works = saved.filter(
        (work): work is ScrollWork =>
          Boolean(work) &&
          typeof work.id === 'string' &&
          typeof work.title === 'string' &&
          Array.isArray(work.chapters),
      );
    }
    const active = await read<string>(ACTIVE_KEY);
    if (typeof active === 'string' && scroll.works.some((work) => work.id === active)) {
      scroll.activeId = active;
    } else if (scroll.works.length) {
      scroll.activeId = scroll.works[0].id;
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

export function createWork(input: CreateWorkInput): ScrollWork {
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
  patch: Partial<Pick<ScrollChapter, 'title'>>,
): void {
  const work = scroll.works.find((item) => item.id === workId);
  const chapter = work?.chapters.find((item) => item.id === chapterId);
  if (!work || !chapter) return;
  if (typeof patch.title === 'string' && patch.title.trim()) chapter.title = patch.title.trim();
  work.updatedAt = Date.now();
  persist();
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
    work.updatedAt = now;
    if (!work.cover) work.cover = imageSrc(pages[0].path);
    persist();
    showToast(`已加入《${work.title}》${chapter.title}`, 'success');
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
