<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { imageSrc } from '@/core/cover';
import { openChatAtFloor } from '@/core/chatJump';
import { listRecipeArtists } from '@/core/recipe';
import { settings } from '@/core/settings';
import {
  backfillPageTexts,
  cancelScrollGeneration,
  chapterActiveArtistName,
  chapterActiveCreatedAt,
  chapterDisplayTitle,
  chapterHasVariants,
  chapterNeedsResume,
  chapterPageCount,
  chapterPlannedCount,
  chapterPages,
  chapterVersionLabel,
  deleteChapter,
  deleteChapterVersion,
  deleteWork,
  generateArtistVariant,
  generateChapterRewrite,
  generateSinglePageRedraw,
  lastReadChapter,
  loadScrolls,
  markWorkSeen,
  pageCount,
  persistScrollCatalog,
  recoverScrollImages,
  rememberReading,
  resumeChapter,
  retryPersist,
  scroll,
  scrollGen,
  scrollSeries,
  setActiveWork,
  setChapterVariant,
  chapterHasNews,
  latestChapterActivity,
  takeScrollFocus,
  unseenChapters,
  visibleWorks,
  updateChapter,
  workChatLabel,
  workFolderName,
  workSizeLabel,
  isWorkChatCurrent,
  type ScrollChapter,
  type ScrollWork,
} from '@/state/scroll';
import { formatDate } from './format';
import AppDialog from './AppDialog.vue';
import ChapterDeleteSheet from './ChapterDeleteSheet.vue';
import WorkDeleteSheet from './WorkDeleteSheet.vue';
import Icon from './Icon.vue';
import SealIcon from './SealIcon.vue';
import RedrawSheet from './RedrawSheet.vue';
import ScrollEditor from './ScrollEditor.vue';
import ScrollReader from './ScrollReader.vue';
import VersionSelect from './VersionSelect.vue';
import { showToast } from './uiState';

const mode = ref<'shelf' | 'detail'>('shelf');
const selectedId = ref('');
const editorOpen = ref(false);
const editorWork = ref<ScrollWork | null>(null);
const reader = ref<{ workId: string; chapterId: string; page: number } | null>(null);
const redraw = ref<{ work: ScrollWork; chapter: ScrollChapter; mode?: 'artist' | 'rewrite' } | null>(null);
const redrawBusy = ref(false);
const deleteTarget = ref<{ work: ScrollWork; chapter: ScrollChapter } | null>(null);
const workDeleteTarget = ref<ScrollWork | null>(null);
const workDeleteBusy = ref(false);

interface DialogRequest {
  title: string;
  text?: string;
  input?: string | null;
  inputLabel?: string;
  confirmText?: string;
  danger?: boolean;
}
const dialog = ref<DialogRequest | null>(null);
const pageRedrawing = ref(false);
let dialogResolve: ((value: string | null) => void) | null = null;

function askDialog(request: DialogRequest): Promise<string | null> {
  dialog.value = request;
  return new Promise((resolve) => {
    dialogResolve = resolve;
  });
}

function finishDialog(value: string | null): void {
  dialogResolve?.(value);
  dialogResolve = null;
  dialog.value = null;
}

async function askConfirm(request: Omit<DialogRequest, 'input'>): Promise<boolean> {
  return (await askDialog({ ...request, input: null })) !== null;
}

const isList = computed(() => settings.scrollSkin === 'list');
const selectedWork = computed(() => scroll.works.find((work) => work.id === selectedId.value) ?? null);
const hiddenByChat = computed(() => Math.max(0, scroll.works.length - visibleWorks.value.length));
const readerWork = computed(() => scroll.works.find((work) => work.id === reader.value?.workId) ?? null);
const readerChapter = computed<ScrollChapter | null>(
  () => readerWork.value?.chapters.find((chapter) => chapter.id === reader.value?.chapterId) ?? null,
);
const readerPages = computed(() => (readerChapter.value ? chapterPages(readerChapter.value) : []));

// 覆盖导入/删除作品后，之前选中的作品可能已经不存在：自动退回书架，避免空白详情页。
watch(selectedWork, (work) => {
  if (!work && mode.value === 'detail') {
    mode.value = 'shelf';
    selectedId.value = '';
  }
});
const readerChapterTitle = computed(() => {
  if (!readerWork.value || !readerChapter.value) return '';
  const title = chapterDisplayTitle(readerWork.value, readerChapter.value);
  return chapterHasVariants(readerChapter.value)
    ? `${title} · ${chapterVersionLabel(readerChapter.value)}`
    : title;
});
const readableChapters = computed(() =>
  (readerWork.value?.chapters ?? []).filter((chapter) => chapterPages(chapter).length > 0),
);
const readerChapterPos = computed(() =>
  readerChapter.value ? readableChapters.value.findIndex((c) => c.id === readerChapter.value!.id) : -1,
);
const prevReaderChapter = computed(() =>
  readerChapterPos.value > 0 ? readableChapters.value[readerChapterPos.value - 1] : null,
);
const nextReaderChapter = computed(() =>
  readerChapterPos.value >= 0 && readerChapterPos.value < readableChapters.value.length - 1
    ? readableChapters.value[readerChapterPos.value + 1]
    : null,
);
const prevReaderLabel = computed(() =>
  readerWork.value && prevReaderChapter.value ? chapterDisplayTitle(readerWork.value, prevReaderChapter.value) : '',
);
const nextReaderLabel = computed(() =>
  readerWork.value && nextReaderChapter.value ? chapterDisplayTitle(readerWork.value, nextReaderChapter.value) : '',
);
function jumpReaderChapter(target: ScrollChapter | null): void {
  if (!readerWork.value || !target) return;
  openReader(readerWork.value, target, 0);
}

function openWork(work: ScrollWork): void {
  selectedId.value = work.id;
  setActiveWork(work.id);
  mode.value = 'detail';
  markWorkSeen(work.id);
}

function back(): void {
  mode.value = 'shelf';
  selectedId.value = '';
}

function newWork(): void {
  editorWork.value = null;
  editorOpen.value = true;
}

function editWork(work: ScrollWork): void {
  editorWork.value = work;
  editorOpen.value = true;
}

function saved(work: ScrollWork): void {
  editorOpen.value = false;
  editorWork.value = null;
  selectedId.value = work.id;
  mode.value = 'detail';
}

function openReader(work: ScrollWork, chapter: ScrollChapter, page?: number): void {
  const start = page ?? chapter.lastReadPage ?? 0;
  reader.value = { workId: work.id, chapterId: chapter.id, page: start };
  // 打开就算“读过这一话”，并记住位置；翻页时会持续更新。
  rememberReading(work.id, chapter.id, start);
  // 旧画卷没有存每页 Text:：打开时按需从侧写补，供自动嵌字用。
  const pages = chapterPages(chapter);
  void backfillPageTexts(pages).then((changed) => {
    if (changed) persistScrollCatalog();
  });
}

function onReaderProgress(pageIndex: number): void {
  if (!readerWork.value || !readerChapter.value) return;
  rememberReading(readerWork.value.id, readerChapter.value.id, pageIndex);
}

/** 「读最新」：跳到全作品最近一次产出的那一话·那一页（重画出来的话顺带切到新版本）。 */
const sortedChapters = computed(() => {
  const list = selectedWork.value?.chapters ?? [];
  if (settings.scrollChapterOrder === 'desc') return [...list].reverse();
  if (settings.scrollChapterOrder === 'latest') {
    return [...list].sort(
      (a, b) => Math.max(b.lastActivityAt ?? 0, b.createdAt ?? 0) - Math.max(a.lastActivityAt ?? 0, a.createdAt ?? 0),
    );
  }
  return list;
});

const chapterOrderLabel = computed(() => {
  if (settings.scrollChapterOrder === 'desc') return '倒序';
  if (settings.scrollChapterOrder === 'latest') return '最新';
  return '正序';
});

const chapterOrderIcon = computed(() => {
  if (settings.scrollChapterOrder === 'desc') return 'sortDesc';
  if (settings.scrollChapterOrder === 'latest') return 'clock';
  return 'sortAsc';
});

function toggleChapterOrder(): void {
  const next =
    settings.scrollChapterOrder === 'asc'
      ? 'desc'
      : settings.scrollChapterOrder === 'desc'
        ? 'latest'
        : 'asc';
  settings.scrollChapterOrder = next;
}

const latestActivity = computed(() => (selectedWork.value ? latestChapterActivity(selectedWork.value) : null));


function readLatest(): void {
  const work = selectedWork.value;
  const latest = latestActivity.value;
  if (!work || !latest) return;
  if (latest.variantId && latest.chapter.activeVariantId !== latest.variantId) {
    setChapterVariant(work.id, latest.chapter.id, latest.variantId);
  }
  openReader(work, latest.chapter, latest.page);
}

function openRedraw(work: ScrollWork, chapter: ScrollChapter): void {
  if (scrollGen.running) {
    showToast('这一话还在画，等它画完再改', 'warning');
    return;
  }
  if (redrawBusy.value) return;
  redraw.value = { work, chapter };
}

async function doRedraw(payload: {
  mode: 'artist' | 'rewrite';
  artistId: string;
  seed?: number;
}): Promise<void> {
  const target = redraw.value;
  if (!target || redrawBusy.value) return;
  // 点开始后立刻收起弹窗，生成在后台继续；不要把用户锁在弹窗里等完。
  redraw.value = null;
  redrawBusy.value = true;
  try {
    const artistName = payload.artistId
      ? listRecipeArtists().find((artist) => artist.id === payload.artistId)?.name || '画师串'
      : '不使用画师串';
    await (payload.mode === 'rewrite'
      ? generateChapterRewrite(target.work, target.chapter, payload.artistId, artistName)
      : generateArtistVariant(
          target.work,
          target.chapter,
          payload.artistId,
          artistName,
          payload.seed,
        ));
  } finally {
    redrawBusy.value = false;
  }
}

async function resume(chapter: ScrollChapter): Promise<void> {
  if (!selectedWork.value || scrollGen.running) return;
  await resumeChapter(selectedWork.value, chapter);
}

function continueReading(work: ScrollWork): void {
  const chapter = lastReadChapter(work);
  if (chapter) openReader(work, chapter);
}

function removeWork(work: ScrollWork): void {
  if (workDeleteBusy.value) return;
  workDeleteTarget.value = work;
}

async function doDeleteWork(deleteFiles: boolean): Promise<void> {
  const work = workDeleteTarget.value;
  if (!work || workDeleteBusy.value) return;
  workDeleteTarget.value = null;
  workDeleteBusy.value = true;
  try {
    const stats = await deleteWork(work.id, { deleteImages: deleteFiles });
    if (selectedId.value === work.id) back();
    if (!deleteFiles) {
      showToast('画卷目录已删除，图片仍留在柏宝绘', 'info', 6000);
    } else if (stats.failed) {
      showToast(
        `画卷已删除；${stats.files} 张图已删，${stats.failed} 张没删掉，仍留在柏宝绘`,
        'warning',
        8000,
      );
    } else {
      showToast(`画卷和 ${stats.files} 张图已删除`, 'info', 6000);
    }
  } finally {
    workDeleteBusy.value = false;
  }
}

async function recoverImages(work: ScrollWork): Promise<void> {
  if (scrollGen.running) {
    showToast('正在画图，等这一轮结束再找回；否则会把画到一半的页也收进来', 'warning', 6000);
    return;
  }
  const ok = await askConfirm({
    title: '找回画卷图片？',
    text: `会扫描柏宝汇里的「${workFolderName(work)}」文件夹，把还没进画卷的图接回来。已经收录的图不会重复加入。`,
    confirmText: '开始找回',
  });
  if (!ok) return;
  await recoverScrollImages(work);
}

function removeChapter(work: ScrollWork, chapter: ScrollChapter): void {
  deleteTarget.value = { work, chapter };
}

async function doDeleteCurrent(deleteFiles: boolean): Promise<void> {
  const target = deleteTarget.value;
  if (!target) return;
  const label = chapterVersionLabel(target.chapter);
  deleteTarget.value = null;
  const stats = await deleteChapterVersion(target.work.id, target.chapter.id, {
    deleteImages: deleteFiles,
  });
  if (!deleteFiles) {
    showToast(`已删除当前版本「${label}」；图片仍留在柏宝绘`, 'info', 5000);
  } else if (stats.failed) {
    showToast(`已删除「${label}」；${stats.files} 张图已删，${stats.failed} 张没删掉`, 'warning', 7000);
  } else {
    showToast(`已删除「${label}」和 ${stats.files} 张图`, 'info', 5000);
  }
}

async function doDeleteAll(deleteFiles: boolean): Promise<void> {
  const target = deleteTarget.value;
  if (!target) return;
  deleteTarget.value = null;
  const stats = await deleteChapter(target.work.id, target.chapter.id, {
    deleteImages: deleteFiles,
  });
  if (!deleteFiles) {
    showToast('已删除这一话的所有版本；图片仍留在柏宝绘', 'info', 5000);
  } else if (stats.failed) {
    showToast(`这一话已删除；${stats.files} 张图已删，${stats.failed} 张没删掉`, 'warning', 7000);
  } else {
    showToast(`这一话和 ${stats.files} 张图已删除`, 'info', 5000);
  }
}

async function renameChapter(work: ScrollWork, chapter: ScrollChapter): Promise<void> {
  const title = await askDialog({
    title: '改这一话的名字',
    input: chapterDisplayTitle(work, chapter),
    inputLabel: '话标题',
    confirmText: '保存',
  });
  if (!title) return;
  updateChapter(work.id, chapter.id, { title, titleCustom: true });
}

function floorText(floors: number[]): string {
  if (!floors.length) return '未记录来源';
  if (floors.length === 1) return `#${floors[0]}`;
  return `#${floors[0]}-#${floors[floors.length - 1]}`;
}

/** 打开这本作品所属的聊天档，顺手滚到第一话的来源楼层。 */
async function jumpToWorkChat(work: ScrollWork): Promise<void> {
  const chapter = work.chapters[0];
  await openChatAtFloor(work.chatId, chapter?.floors?.[0] ?? null, {
    avatar: work.avatar,
    isGroup: work.isGroup,
    name: work.character,
  });
}

/** 回到某一话的来源楼层；跨聊天档会先切档再滚过去。 */
async function jumpToChapterFloor(work: ScrollWork, chapter: ScrollChapter): Promise<void> {
  await openChatAtFloor(work.chatId, chapter.floors?.[0] ?? null, {
    avatar: work.avatar,
    isGroup: work.isGroup,
    name: work.character,
  });
}

async function redrawCurrentPage(pageIndex: number): Promise<void> {
  const work = readerWork.value;
  const chapter = readerChapter.value;
  if (!work || !chapter) return;
  const ok = await askConfirm({
    title: '重画这一页',
    text: '会用当前画师串重画这一页，并替换当前版本里的这一页。原图仍留在柏宝绘。',
    confirmText: '重画',
  });
  if (!ok) return;
  if (pageRedrawing.value) return;
  pageRedrawing.value = true;
  try {
    await generateSinglePageRedraw(work, chapter, pageIndex);
  } finally {
    pageRedrawing.value = false;
  }
}


function percent(): number {
  if (!scrollGen.pages) return 0;
  return Math.min(100, (scrollGen.page / scrollGen.pages) * 100);
}

/** 从楼层“已画过”提示跳进来时，直接定位作品/话，必要时打开重画弹窗。 */
function applyFocus(): void {
  if (!scroll.loaded || !scroll.focus) return;
  const focus = takeScrollFocus();
  if (!focus) return;
  const work = scroll.works.find((item) => item.id === focus.workId);
  const chapter = work?.chapters.find((item) => item.id === focus.chapterId);
  if (!work || !chapter) return;
  selectedId.value = work.id;
  setActiveWork(work.id);
  mode.value = 'detail';
  markWorkSeen(work.id);
  if (focus.openRedraw) {
    redraw.value = { work, chapter, mode: focus.redrawMode };
  } else {
    openReader(work, chapter);
  }
}

watch([() => scroll.focus, () => scroll.loaded], applyFocus, { immediate: true });

onMounted(() => {
  void loadScrolls();
});
</script>

<template>
  <div class="bba-scroll-view" :class="{ 'is-list': isList }">
    <header class="bba-scroll-head">
      <div class="bba-scroll-brand">
        <template v-if="mode === 'detail'">
          <button class="bba-scroll-icon-btn" type="button" aria-label="返回作品列表" @click="back">
            <Icon name="chevronLeft" :size="18" />
          </button>
          <button class="bba-scroll-crumb" type="button" @click="back">作品列表</button>
        </template>
        <p v-else class="bba-scroll-sub">{{ scrollSeries.length }} 个系列 · {{ visibleWorks.length }} 本</p>
      </div>
      <div v-if="mode === 'shelf'" class="bba-scroll-tools">
        <button class="bba-scroll-chip" type="button" :class="{ 'is-on': scroll.showAll }" @click="scroll.showAll = !scroll.showAll">
          {{ scroll.showAll ? '全部聊天' : '本聊天' }}
        </button>
        <button class="bba-scroll-primary" type="button" :disabled="!scroll.loaded || Boolean(scroll.loadError)" @click="newWork">
          <SealIcon :size="13" /> 新建
        </button>
      </div>
    </header>

    <div v-if="scroll.saveError" class="bba-save-banner">
      <span><Icon name="alert" :size="16" /> {{ scroll.saveError }}</span>
      <button type="button" @click="retryPersist">重新保存</button>
    </div>

    <div class="bba-scroll-body">
      <div v-if="scrollGen.running" class="bba-gen-banner">
        <div class="bba-gen-top">
          <span><i class="bba-gen-dot" />{{ scrollGen.phase || '正在生成…' }}</span>
          <button type="button" @click="cancelScrollGeneration">取消</button>
        </div>
        <div class="bba-gen-bar"><i :style="{ width: `${percent()}%` }" /></div>
      </div>

      <template v-if="mode === 'shelf'">
        <div v-if="scroll.loadError" class="bba-scroll-empty">
          <span class="bba-scroll-empty-seal"><SealIcon :size="30" /></span>
          <h2>画卷目录读取失败</h2>
          <p>{{ scroll.loadError }}</p>
          <button class="bba-scroll-primary is-large" type="button" @click="loadScrolls">重试</button>
        </div>

        <div v-else-if="!scroll.loaded" class="bba-scroll-loading">正在读取画卷…</div>

        <div v-else-if="!scrollSeries.length" class="bba-scroll-empty">
          <span class="bba-scroll-empty-seal"><SealIcon :size="30" /></span>
          <h2>{{ hiddenByChat ? '本聊天还没有画卷' : '还没有画卷' }}</h2>
          <p v-if="hiddenByChat">其他聊天还有 {{ hiddenByChat }} 本。当前只筛「本聊天」，可能你要找的在别的聊天里。</p>
          <p v-else>新建一本，回正文翻到喜欢的一楼，点楼层上的「画卷」，就能把那一楼画成第一话。</p>
          <div class="bba-scroll-empty-actions">
            <button v-if="hiddenByChat" class="bba-scroll-chip" type="button" @click="scroll.showAll = true">查看全部聊天</button>
            <button class="bba-scroll-primary" type="button" @click="newWork">新建第一本画卷</button>
          </div>
        </div>

        <template v-else>
          <section v-for="series in scrollSeries" :key="series.name" class="bba-series">
            <header class="bba-series-head">
              <h2>{{ series.name }}</h2>
              <span>{{ series.works.length }} 本</span>
              <i />
            </header>
            <div class="bba-work-grid">
              <article v-for="work in series.works" :key="work.id" class="bba-work-card" @click="openWork(work)">
                <div class="bba-work-cover">
                  <img v-if="work.cover" :src="work.cover" :alt="work.title" loading="lazy" />
                  <span v-else class="bba-work-cover-empty"><SealIcon :size="24" /></span>
                  <em v-if="work.id === scroll.activeId">当前</em>
                  <span v-if="unseenChapters(work)" class="bba-work-new">新 {{ unseenChapters(work) }}</span>
                  <span v-if="work.chapters.length" class="bba-work-progress">已画 {{ work.chapters.length }} 话</span>
                </div>
                <div class="bba-work-info">
                  <h3>{{ work.title }}</h3>
                  <p>{{ work.chapters.length }} 话 · {{ pageCount(work) }} 页</p>
                  <small>{{ work.recipe.presetName }}<template v-if="work.recipe.artistName"> · {{ work.recipe.artistName }}</template></small>
                </div>
              </article>
            </div>
          </section>
        </template>
      </template>

      <template v-else-if="selectedWork">
        <div class="bba-detail-hero">
          <div class="bba-detail-cover">
            <img v-if="selectedWork.cover" :src="selectedWork.cover" :alt="selectedWork.title" />
            <span v-else><SealIcon :size="28" /></span>
          </div>
          <div class="bba-detail-info">
            <div class="bba-detail-kicker">
              {{ selectedWork.character }} · {{ formatDate(selectedWork.createdAt) }}
              <em v-if="selectedWork.id === scroll.activeId">当前作品</em>
            </div>
            <h2>{{ selectedWork.title }}</h2>
            <div class="bba-detail-chat">
              <span class="bba-detail-chat-k">聊天档</span>
              <b :title="workChatLabel(selectedWork)">{{ workChatLabel(selectedWork) }}</b>
              <em v-if="isWorkChatCurrent(selectedWork)" class="is-here">当前</em>
              <button
                v-else
                type="button"
                class="bba-scroll-chip is-tiny"
                :disabled="!selectedWork.chatId || selectedWork.chatId === 'local'"
                @click="jumpToWorkChat(selectedWork)"
              >
                打开
              </button>
            </div>
            <div class="bba-detail-chips">
              <span>{{ selectedWork.recipe.presetName }}</span>
              <span>{{ selectedWork.recipe.artistName || '无画师串' }}</span>
              <span>{{ selectedWork.recipe.minPages }}{{ selectedWork.recipe.maxPages !== selectedWork.recipe.minPages ? `-${selectedWork.recipe.maxPages}` : '' }} 页/话</span>
              <span>{{ workSizeLabel(selectedWork.recipe) }}</span>
            </div>
            <p v-if="selectedWork.note" class="bba-detail-note">{{ selectedWork.note }}</p>
            <div class="bba-detail-actions">
              <button v-if="selectedWork.chapters.length" class="bba-scroll-primary" type="button" @click="continueReading(selectedWork)">
                <Icon name="play" :size="12" /> 继续阅读
              </button>
              <button
                v-if="latestActivity"
                class="bba-scroll-chip is-fresh"
                type="button"
                :title="`最近生成：${chapterDisplayTitle(selectedWork, latestActivity.chapter)} · 第 ${latestActivity.page + 1} 页`"
                @click="readLatest"
              >
                <Icon name="sparkles" :size="12" /> 读最新
              </button>
              <button class="bba-scroll-chip" type="button" @click="editWork(selectedWork)">设置</button>
              <button class="bba-scroll-chip" type="button" :disabled="scrollGen.running" @click="recoverImages(selectedWork)">找回图片</button>
              <button class="bba-scroll-chip is-danger" type="button" @click="removeWork(selectedWork)">删除</button>
            </div>
          </div>
        </div>

        <div v-if="!selectedWork.chapters.length" class="bba-detail-empty">
          <SealIcon :size="24" />
          <h3>还没有第一话</h3>
          <p>回正文，在喜欢的楼层点「画卷」，选这本作品，就能画第一话。</p>
          <p>如果柏宝汇里已经有图，也可以直接找回。</p>
          <button class="bba-scroll-chip" type="button" :disabled="scrollGen.running" @click="recoverImages(selectedWork)">找回图片</button>
        </div>

        <section class="bba-chapters">
          <header class="bba-chapters-head">
            <h2>话</h2>
            <span>{{ selectedWork.chapters.length }}</span>
            <i />
            <button
              v-if="selectedWork.chapters.length > 1"
              type="button"
              class="bba-chapters-sort"
              :aria-label="`当前：${chapterOrderLabel}，点击切换排序`"
              :title="`当前：${chapterOrderLabel}（点击切换：正序 / 倒序 / 最新）`"
              @click="toggleChapterOrder"
            >
              <Icon :name="chapterOrderIcon" :size="13" />
              <span>{{ chapterOrderLabel }}</span>
            </button>
          </header>
          <article v-for="chapter in sortedChapters" :key="chapter.id" class="bba-chapter">
            <header class="bba-chapter-head">
              <!-- 第一行：话标题（左）+ 「继续画 / 重画 / 改名 / 删除」（右） -->
              <div class="bba-chapter-top">
                <div class="bba-chapter-title-row">
                  <h3>{{ chapterDisplayTitle(selectedWork, chapter) }}</h3>
                  <span
                    v-if="chapterHasNews(chapter)"
                    class="bba-chapter-new"
                    title="上次打开这一话之后又画了新内容"
                  >新</span>
                  <VersionSelect
                    v-if="chapterHasVariants(chapter)"
                    :chapter="chapter"
                    @change="setChapterVariant(selectedWork.id, chapter.id, $event)"
                  />
                </div>
                <div class="bba-chapter-actions">
                  <button v-if="chapterNeedsResume(chapter)" type="button" class="is-resume" @click="resume(chapter)">继续画</button>
                  <button type="button" title="换画师或重写提示词" @click="openRedraw(selectedWork, chapter)">重画</button>
                  <button type="button" title="改名" @click="renameChapter(selectedWork, chapter)">改名</button>
                  <button type="button" class="is-danger" title="删除这一话" @click="removeChapter(selectedWork, chapter)">删除</button>
                </div>
              </div>
              <!-- 第二行：楼层 / 页数 / 读到哪里 / 画师串 / 时间，独占整行宽度 -->
              <p class="bba-chapter-meta">
                <button type="button" title="回到这一话的来源楼层（跨聊天档也能跳）" @click="jumpToChapterFloor(selectedWork, chapter)">{{ floorText(chapter.floors) }}</button>
                <span>{{ chapterPageCount(chapter) }}<template v-if="chapterPlannedCount(chapter)">/{{ chapterPlannedCount(chapter) }}</template> 页</span>
                <span v-if="chapterNeedsResume(chapter)">未完成</span>
                <span v-if="chapter.lastReadPage">读到第 {{ chapter.lastReadPage + 1 }} 页</span>
                <span>{{ chapterActiveArtistName(chapter) || '无画师串' }}</span>
                <span class="bba-meta-date">{{ formatDate(chapterActiveCreatedAt(chapter)) }}</span>
              </p>
            </header>
            <div class="bba-page-strip">
              <button
                v-for="(pageItem, pageIndex) in chapterPages(chapter).slice(0, 10)"
                :key="`${chapter.id}-${pageIndex}`"
                type="button"
                class="bba-page-thumb"
                @click="openReader(selectedWork, chapter, pageIndex)"
              >
                <img :src="imageSrc(pageItem.path)" alt="" loading="lazy" />
                <span>{{ pageIndex + 1 }}</span>
                <i
                  v-if="chapterHasNews(chapter) && pageIndex >= (chapter.lastReadPage ?? 0)"
                  class="bba-page-new"
                  title="新的一页"
                />
              </button>
              <button class="bba-page-more" type="button" @click="openReader(selectedWork, chapter)">
                阅读本话
              </button>
            </div>
          </article>
        </section>
      </template>
    </div>

    <RedrawSheet
      v-if="redraw"
      :work="redraw.work"
      :chapter="redraw.chapter"
      :initial-mode="redraw.mode"
      @close="redraw = null"
      @confirm="doRedraw"
    />

    <ChapterDeleteSheet
      v-if="deleteTarget"
      :work="deleteTarget.work"
      :chapter="deleteTarget.chapter"
      @close="deleteTarget = null"
      @delete-current="doDeleteCurrent"
      @delete-all="doDeleteAll"
    />

    <WorkDeleteSheet
      v-if="workDeleteTarget"
      :work="workDeleteTarget"
      @close="workDeleteTarget = null"
      @delete-catalog="doDeleteWork(false)"
      @delete-all="doDeleteWork(true)"
    />

    <AppDialog
      v-if="dialog"
      v-bind="dialog"
      @confirm="finishDialog"
      @cancel="finishDialog(null)"
    />

    <ScrollEditor
      v-if="editorOpen"
      :work="editorWork"
      @close="editorOpen = false"
      @saved="saved"
    />

    <ScrollReader
      v-if="reader && readerWork && readerChapter"
      :key="readerChapter.id"
      :pages="readerPages"
      :start-index="reader.page"
      :title="readerWork.title"
      :chapter-title="readerChapterTitle"
      :redrawing="pageRedrawing"
      :has-prev="Boolean(prevReaderChapter)"
      :has-next="Boolean(nextReaderChapter)"
      :prev-label="prevReaderLabel"
      :next-label="nextReaderLabel"
      @progress="onReaderProgress"
      @redraw-page="redrawCurrentPage"
      @prev-chapter="jumpReaderChapter(prevReaderChapter)"
      @next-chapter="jumpReaderChapter(nextReaderChapter)"
      @close="reader = null"
    />
  </div>
</template>

<style scoped>
.bba-scroll-view {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--bba-text);
}
.bba-scroll-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 20px 4px;
}
.bba-scroll-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.bba-scroll-icon-btn {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 10px;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-text);
  cursor: pointer;
}
.bba-scroll-crumb {
  border: 0;
  padding: 3px 6px;
  border-radius: 7px;
  background: none;
  color: var(--bba-dim);
  font-size: 12px;
  cursor: pointer;
}
.bba-scroll-crumb:hover {
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-text);
}
.bba-scroll-sub {
  margin: 0;
  font-size: 11px;
  color: var(--bba-dim);
  letter-spacing: 0.03em;
}
.bba-scroll-tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.bba-scroll-chip,
.bba-scroll-primary {
  height: 31px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 12px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.08);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.045);
  color: var(--bba-dim);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
}
.bba-scroll-chip.is-on {
  color: var(--bba-accent);
  background: var(--bba-accent-soft);
  border-color: var(--bba-accent-line);
}
.bba-scroll-chip.is-danger {
  color: #ff9a92;
}
.bba-scroll-chip:disabled {
  opacity: 0.4;
  cursor: default;
}
.bba-scroll-primary {
  background: var(--bba-strong-bg);
  color: var(--bba-strong-text);
  border-color: transparent;
  font-weight: 600;
}
.bba-scroll-primary.is-large {
  height: 36px;
  padding: 0 18px;
  margin-top: 15px;
  font-size: 12px;
}
.bba-scroll-primary:disabled {
  opacity: 0.45;
  cursor: default;
}
.bba-scroll-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 20px 26px;
}
.bba-scroll-loading,
.bba-scroll-empty {
  padding: 60px 20px;
  text-align: center;
  color: var(--bba-dim);
  font-size: 12px;
}
.bba-scroll-empty-seal {
  width: 68px;
  height: 68px;
  display: inline-grid;
  place-items: center;
  margin-bottom: 14px;
  border-radius: 20px;
  color: var(--bba-accent);
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
}
.bba-scroll-empty h2 {
  margin: 0 0 6px;
  font-family: var(--bba-serif);
  font-size: 24px;
  color: var(--bba-text);
}
.bba-scroll-empty p {
  max-width: 360px;
  margin: 0 auto;
  line-height: 1.8;
}
.bba-scroll-empty-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 15px;
}
.bba-scroll-empty-actions .bba-scroll-primary {
  margin-top: 0;
}
.bba-save-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 20px 8px;
  padding: 8px 11px;
  border: 1px solid rgba(255, 120, 110, 0.3);
  border-radius: 10px;
  background: rgba(255, 120, 110, 0.09);
  color: #ffb0a8;
  font-size: 10.5px;
  line-height: 1.5;
}
.bba-save-banner span {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.bba-save-banner button {
  flex: none;
  height: 26px;
  padding: 0 10px;
  border: 1px solid rgba(255, 120, 110, 0.3);
  border-radius: 7px;
  background: transparent;
  color: #ffb0a8;
  font-size: 9.5px;
  cursor: pointer;
}
.bba-series {
  margin-bottom: 14px;
}
.bba-series-head,
.bba-chapters-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 14px 2px 9px;
}
.bba-series-head h2,
.bba-chapters-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.bba-series-head span,
.bba-chapters-head span {
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-series-head i,
.bba-chapters-head i {
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, rgba(var(--bba-ink-rgb), 0.08), transparent);
}
.bba-chapters-sort {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 999px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-dim);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  flex: none;
  align-self: center;
  transition: background 0.16s, color 0.16s;
}
.bba-chapters-sort:hover {
  background: rgba(var(--bba-ink-rgb), 0.1);
  color: var(--bba-text);
}
.bba-scroll-view img {
  display: block;
}
.bba-work-grid {
  align-items: start;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  align-items: start;
  gap: 12px;
}
/* 列表版式：同一套「系列 → 作品 → 话」，只是作品行横向排。 */
.bba-scroll-view.is-list .bba-work-grid {
  display: flex;
  flex-direction: column;
  gap: 0;
}
.bba-scroll-view.is-list .bba-work-card {
  display: grid;
  grid-template-columns: 74px minmax(0, 1fr);
  gap: 12px;
  align-items: center;
  padding: 9px 2px;
  border-bottom: 1px solid rgba(var(--bba-ink-rgb), 0.06);
}
.bba-scroll-view.is-list .bba-work-cover {
  width: 74px;
  aspect-ratio: 3 / 4;
  border-radius: 8px;
}
.bba-scroll-view.is-list .bba-work-card:hover .bba-work-cover {
  transform: none;
}
.bba-scroll-view.is-list .bba-work-info {
  padding: 0;
  min-width: 0;
}
.bba-scroll-view.is-list .bba-work-info p {
  margin: 3px 0;
}
.bba-scroll-view.is-list .bba-work-progress {
  left: 5px;
  bottom: 5px;
  padding: 1px 5px;
  font-size: 8px;
}
.bba-work-card {
  min-width: 0;
  cursor: pointer;
}
.bba-work-cover {
  position: relative;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  border-radius: 12px;
  background: rgba(var(--bba-ink-rgb), 0.055);
  transition: transform 0.24s var(--bba-ease);
}
.bba-work-card:hover .bba-work-cover {
  transform: translateY(-3px);
}
.bba-work-cover img {
  display: block;
  width: 100%;
  height: 100%;
  /* 固定 3:4 格子，任何比例都裁切填满，不留模糊底 */
  object-fit: cover;
}
.bba-work-cover-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: rgba(var(--bba-ink-rgb), 0.28);
}
.bba-work-cover em {
  position: absolute;
  left: 8px;
  top: 8px;
  padding: 2px 7px;
  border-radius: 20px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 9px;
  font-style: normal;
  letter-spacing: 0.06em;
  backdrop-filter: blur(6px);
}
.bba-work-info {
  padding: 7px 2px 0;
}
.bba-work-info h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-work-info p {
  margin: 2px 0 2px;
  font-size: 10.5px;
  color: var(--bba-dim);
}
.bba-work-info small {
  display: block;
  font-size: 9.5px;
  color: rgba(var(--bba-ink-rgb), 0.34);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-work-progress {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 2px 7px;
  border-radius: 20px;
  background: rgba(0, 0, 0, 0.5);
  color: rgba(255, 255, 255, 0.86);
  font-size: 9px;
  letter-spacing: 0.04em;
  backdrop-filter: blur(6px);
}
/* 新章节角标：比“当前”更醒目，点进作品后自动消失。 */
.bba-work-new {
  position: absolute;
  right: 8px;
  top: 8px;
  padding: 2px 7px;
  border-radius: 20px;
  background: var(--bba-accent);
  color: var(--bba-strong-text);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.03em;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
}
.bba-scroll-view.is-list .bba-work-new {
  right: 4px;
  top: 4px;
  font-size: 8px;
}
.bba-detail-hero {
  position: relative;
  isolation: isolate;
  display: flex;
  gap: 18px;
  margin: 4px 0 18px;
  padding: 10px 2px 14px;
  overflow: hidden;
  border-radius: 0;
}
.bba-detail-cover {
  width: 148px;
  aspect-ratio: 3 / 4;
  flex: none;
  overflow: hidden;
  border-radius: 13px;
  background: rgba(var(--bba-ink-rgb), 0.06);
}
.bba-detail-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.bba-detail-cover span {
  height: 100%;
  display: grid;
  place-items: center;
  color: rgba(var(--bba-ink-rgb), 0.28);
}
.bba-detail-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.bba-detail-kicker {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  font-size: 10px;
  color: var(--bba-dim);
  letter-spacing: 0.05em;
}
.bba-detail-kicker em {
  padding: 1px 7px;
  border-radius: 20px;
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
  color: var(--bba-accent);
  font-size: 9px;
  font-style: normal;
  letter-spacing: 0.04em;
}
.bba-detail-info h2 {
  margin: 6px 0 10px;
  font-family: var(--bba-serif);
  font-size: 32px;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.08;
}
.bba-detail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
/* 作品属于哪个聊天档：长名字要能省略，但 hover 能看全。 */
.bba-detail-chat {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 9px;
  min-width: 0;
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-detail-chat-k {
  flex: none;
  opacity: 0.7;
  letter-spacing: 0.05em;
}
.bba-detail-chat b {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
  color: var(--bba-ink);
  opacity: 0.82;
}
.bba-detail-chat em.is-here {
  flex: none;
  padding: 1px 6px;
  border-radius: 20px;
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
  color: var(--bba-accent);
  font-size: 9px;
  font-style: normal;
}
.bba-detail-chat .bba-scroll-chip.is-tiny {
  flex: none;
  padding: 2px 8px;
  font-size: 9.5px;
}
.bba-detail-chips span {
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(var(--bba-ink-rgb), 0.055);
  color: var(--bba-dim);
  font-size: 9.5px;
}
.bba-detail-note {
  margin: 9px 0 0;
  max-height: 66px;
  overflow: auto;
  color: var(--bba-dim);
  font-size: 10.5px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.bba-detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 11px;
}
.bba-detail-empty {
  padding: 38px 16px;
  text-align: center;
  border: 1px dashed rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 14px;
  color: var(--bba-dim);
}
.bba-detail-empty h3 {
  margin: 8px 0 4px;
  color: var(--bba-text);
  font-size: 13px;
}
.bba-detail-empty p {
  margin: 0;
  font-size: 11px;
}
.bba-detail-empty .bba-scroll-chip {
  margin-top: 10px;
}
/* 「读最新」：比普通 chip 更显眼一点，但不抢主按钮 */
.bba-scroll-chip.is-fresh {
  border-color: var(--bba-accent-line);
  background: var(--bba-accent-soft);
  color: var(--bba-accent);
}
.bba-chapters {
  padding-bottom: 10px;
}
.bba-chapter {
  padding: 10px 0 13px;
  border-bottom: 1px solid rgba(var(--bba-ink-rgb), 0.055);
}
.bba-chapter-head {
  /* 两行结构：第一行标题+按钮，第二行信息；信息行永远占满整行宽度 */
  display: flex;
  flex-direction: column;
  gap: 3px;
}
/* 第一行：标题在左、按钮在右；放不下时按钮整块换行，不挤标题 */
.bba-chapter-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
/* 右列：不收缩、靠右；独占一行时也右对齐 */
.bba-chapter-actions {
  margin-left: auto;
}
.bba-chapter-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
  /* 第一行里占据剩余宽度，按钮靠右；标题过长时省略而不是把按钮挤走 */
  flex: 1 1 auto;
}
/* 「这一话自上次打开后有新内容」的角标：小而实，不抢标题 */
.bba-chapter-new {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
  color: var(--bba-accent);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.5;
}
/* 缩略图右上角的小红点 = 这一页是新增的（打开这一话后消失） */
.bba-page-new {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--bba-accent);
  box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.28);
  pointer-events: none;
}
.bba-chapter-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.bba-chapter-head p {
  margin: 3px 0 0;
  font-size: 10px;
  color: var(--bba-dim);
}
/*
 * 信息行：每个片段都是「不可断开」的原子块，段与段之间才允许换行。
 * 这样日期（含时间）永远整块出现，不会被折成「2026/12/10」+「21:30」两行；
 * 分隔点用 ::before 画，省得模板里到处塞「·」还要跟着换行逻辑走。
 */
.bba-chapter-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  row-gap: 1px;
}
.bba-chapter-meta > * {
  white-space: nowrap;
}
.bba-chapter-meta > * + *::before {
  content: '·';
  margin: 0 5px;
  opacity: 0.55;
}
/* 时间是最后一块：即使整行折行，它也只是整体换到下一行 */
.bba-meta-date {
  font-variant-numeric: tabular-nums;
}
.bba-chapter-head p button {
  border: 0;
  padding: 0;
  background: none;
  color: var(--bba-accent);
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.bba-chapter-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex-shrink: 0;
}
.bba-chapter-actions button {
  flex: 0 0 auto;
  white-space: nowrap;
  writing-mode: horizontal-tb;
  border: 0;
  padding: 3px 7px;
  border-radius: 6px;
  background: rgba(var(--bba-ink-rgb), 0.045);
  color: var(--bba-dim);
  font-size: 9.5px;
  cursor: pointer;
}
.bba-chapter-actions button.is-danger {
  color: #ff9a92;
}
.bba-chapter-actions button.is-resume {
  color: var(--bba-accent);
  background: var(--bba-accent-soft);
}
.bba-page-strip {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 8px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}
.bba-page-strip::-webkit-scrollbar {
  display: none;
}
.bba-page-thumb {
  position: relative;
  width: 64px;
  aspect-ratio: 3 / 4;
  flex: none;
  overflow: hidden;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: rgba(var(--bba-ink-rgb), 0.055);
  cursor: pointer;
}
.bba-page-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bba-page-thumb span {
  position: absolute;
  right: 3px;
  bottom: 2px;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 8px;
}
.bba-page-more {
  flex: none;
  width: 64px;
  border: 1px dashed rgba(var(--bba-ink-rgb), 0.14);
  border-radius: 6px;
  background: none;
  color: var(--bba-dim);
  font-size: 9px;
  cursor: pointer;
}
.bba-gen-banner {
  position: sticky;
  top: 0;
  z-index: 6;
  margin: 0 0 8px;
  padding: 8px 11px;
  border-radius: 10px;
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
}
.bba-gen-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
  color: var(--bba-text);
}
.bba-gen-top span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bba-gen-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bba-accent);
  animation: bba-gen-pulse 1s ease-in-out infinite;
}
@keyframes bba-gen-pulse {
  50% { opacity: 0.3; }
}
.bba-gen-top button {
  border: 0;
  background: none;
  color: var(--bba-dim);
  font-size: 10px;
  cursor: pointer;
}
.bba-gen-bar {
  height: 2px;
  margin-top: 7px;
  border-radius: 2px;
  background: rgba(var(--bba-ink-rgb), 0.1);
  overflow: hidden;
}
.bba-gen-bar i {
  display: block;
  height: 100%;
  background: var(--bba-accent);
  transition: width 0.25s ease;
}
@media (max-width: 760px) {
  .bba-scroll-head {
    padding: 7px 14px 3px;
  }
  .bba-scroll-body {
    padding: 0 14px 22px;
  }
  .bba-save-banner {
    margin: 0 14px 8px;
  }
  .bba-scroll-sub {
    font-size: 10.5px;
  }
  .bba-detail-hero {
    gap: 11px;
  }
  .bba-detail-cover {
    width: 104px;
  }
  .bba-detail-info h2 {
    font-size: 22px;
  }
  .bba-work-grid {
    grid-template-columns: repeat(auto-fill, minmax(122px, 1fr));
    gap: 9px;
  }
  .bba-scroll-view.is-list .bba-work-card {
    grid-template-columns: 62px minmax(0, 1fr);
    gap: 10px;
  }
  .bba-scroll-view.is-list .bba-work-cover {
    width: 62px;
  }
}
</style>
