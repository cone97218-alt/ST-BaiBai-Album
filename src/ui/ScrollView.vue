<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { imageSrc } from '@/core/cover';
import { listRecipeArtists } from '@/core/recipe';
import { settings } from '@/core/settings';
import { jumpToFloor } from '@/state/album';
import {
  cancelScrollGeneration,
  chapterActiveArtistName,
  chapterActiveCreatedAt,
  chapterDisplayTitle,
  chapterHasVariants,
  chapterPageCount,
  chapterPages,
  chapterVersionLabel,
  deleteChapter,
  deleteChapterVersion,
  deleteWork,
  generateArtistVariant,
  generateChapterRewrite,
  loadScrolls,
  pageCount,
  recoverScrollImages,
  retryPersist,
  scroll,
  scrollGen,
  scrollSeries,
  setActiveWork,
  setChapterVariant,
  takeScrollFocus,
  visibleWorks,
  updateChapter,
  type ScrollChapter,
  type ScrollWork,
} from '@/state/scroll';
import { formatDate } from './format';
import AppDialog from './AppDialog.vue';
import ChapterDeleteSheet from './ChapterDeleteSheet.vue';
import Icon from './Icon.vue';
import SealIcon from './SealIcon.vue';
import RedrawSheet from './RedrawSheet.vue';
import ScrollEditor from './ScrollEditor.vue';
import ScrollReader from './ScrollReader.vue';
import { showToast } from './uiState';

const mode = ref<'shelf' | 'detail'>('shelf');
const selectedId = ref('');
const editorOpen = ref(false);
const editorWork = ref<ScrollWork | null>(null);
const reader = ref<{ workId: string; chapterId: string; page: number } | null>(null);
const redraw = ref<{ work: ScrollWork; chapter: ScrollChapter; mode?: 'artist' | 'rewrite' } | null>(null);
const redrawBusy = ref(false);
const deleteTarget = ref<{ work: ScrollWork; chapter: ScrollChapter } | null>(null);

interface DialogRequest {
  title: string;
  text?: string;
  input?: string | null;
  inputLabel?: string;
  confirmText?: string;
  danger?: boolean;
}
const dialog = ref<DialogRequest | null>(null);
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

const isPixiv = computed(() => settings.scrollSkin === 'pixiv');
const selectedWork = computed(() => scroll.works.find((work) => work.id === selectedId.value) ?? null);
const hiddenByChat = computed(() => Math.max(0, scroll.works.length - visibleWorks.value.length));

interface PixivCard {
  work: ScrollWork;
  chapter: ScrollChapter;
}
/** Pixiv 式画集：不先分书，直接把每一话当成一张作品铺开。 */
const pixivFeed = computed<PixivCard[]>(() =>
  visibleWorks.value
    .flatMap((work) => work.chapters.map((chapter) => ({ work, chapter })))
    .sort((left, right) => {
      const leftFloor = left.chapter.floors.length ? Math.min(...left.chapter.floors) : Number.MAX_SAFE_INTEGER;
      const rightFloor = right.chapter.floors.length ? Math.min(...right.chapter.floors) : Number.MAX_SAFE_INTEGER;
      return leftFloor - rightFloor || left.chapter.createdAt - right.chapter.createdAt;
    }),
);
/** 画集里也要能看见“建了但还没画第一话”的作品，否则没有入口编辑。 */
const pixivPendingWorks = computed(() => visibleWorks.value.filter((work) => !work.chapters.length));
const readerWork = computed(() => scroll.works.find((work) => work.id === reader.value?.workId) ?? null);
const readerChapter = computed<ScrollChapter | null>(
  () => readerWork.value?.chapters.find((chapter) => chapter.id === reader.value?.chapterId) ?? null,
);
const readerPages = computed(() => (readerChapter.value ? chapterPages(readerChapter.value) : []));
const readerChapterTitle = computed(() => {
  if (!readerWork.value || !readerChapter.value) return '';
  const title = chapterDisplayTitle(readerWork.value, readerChapter.value);
  return chapterHasVariants(readerChapter.value)
    ? `${title} · ${chapterVersionLabel(readerChapter.value)}`
    : title;
});

function openWork(work: ScrollWork): void {
  selectedId.value = work.id;
  setActiveWork(work.id);
  mode.value = 'detail';
}

function openPixivWork(work: ScrollWork): void {
  openWork(work);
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

function openReader(work: ScrollWork, chapter: ScrollChapter, page = 0): void {
  reader.value = { workId: work.id, chapterId: chapter.id, page };
}

function openRedraw(work: ScrollWork, chapter: ScrollChapter): void {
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

function switchVersion(work: ScrollWork, chapter: ScrollChapter, event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  setChapterVariant(work.id, chapter.id, value);
}

function continueReading(work: ScrollWork): void {
  const chapter = work.chapters[work.chapters.length - 1];
  if (chapter) openReader(work, chapter, 0);
}

async function removeWork(work: ScrollWork): Promise<void> {
  const ok = await askConfirm({
    title: '删除这本画卷？',
    text: `共 ${work.chapters.length} 话、${pageCount(work)} 页。只删除画卷目录，图片仍然留在柏宝汇图库里（目录：柏宝绘_画卷_${work.title}）。`,
    confirmText: '删除画卷',
    danger: true,
  });
  if (!ok) return;
  deleteWork(work.id);
  if (selectedId.value === work.id) back();
  showToast('画卷目录已删除，图片仍在柏宝汇', 'info');
}

async function recoverImages(work: ScrollWork): Promise<void> {
  if (scrollGen.running) {
    showToast('正在画图，等这一轮结束再找回；否则会把画到一半的页也收进来', 'warning', 6000);
    return;
  }
  const ok = await askConfirm({
    title: '找回画卷图片？',
    text: `会扫描柏宝汇里的「柏宝绘_画卷_${work.title}」文件夹，把还没进画卷的图接回来。已经收录的图不会重复加入。`,
    confirmText: '开始找回',
  });
  if (!ok) return;
  await recoverScrollImages(work);
}

function removeChapter(work: ScrollWork, chapter: ScrollChapter): void {
  deleteTarget.value = { work, chapter };
}

function doDeleteCurrent(): void {
  const target = deleteTarget.value;
  if (!target) return;
  const label = chapterVersionLabel(target.chapter);
  deleteTarget.value = null;
  if (deleteChapterVersion(target.work.id, target.chapter.id)) {
    showToast(`已删除当前版本「${label}」；图片仍留在柏宝汇`, 'info', 5000);
  }
}

function doDeleteAll(): void {
  const target = deleteTarget.value;
  if (!target) return;
  deleteTarget.value = null;
  deleteChapter(target.work.id, target.chapter.id);
  showToast('已删除这一话的所有版本；图片仍留在柏宝汇', 'info', 5000);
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
  if (floors.length === 1) return `第 ${floors[0] + 1} 楼`;
  return `第 ${floors[0] + 1}-${floors[floors.length - 1] + 1} 楼`;
}

function chapterCover(chapter: ScrollChapter): string {
  const first = chapterPages(chapter)[0];
  return first ? imageSrc(first.path) : '';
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
  if (focus.openRedraw) {
    redraw.value = { work, chapter, mode: focus.redrawMode };
  }
}

watch([() => scroll.focus, () => scroll.loaded], applyFocus, { immediate: true });

onMounted(() => {
  void loadScrolls();
});
</script>

<template>
  <div class="bba-scroll-view" :class="isPixiv ? 'is-pixiv' : 'is-picacg'">
    <header class="bba-scroll-head">
      <div class="bba-scroll-brand">
        <button v-if="mode === 'detail'" class="bba-scroll-icon-btn" type="button" aria-label="返回书柜" @click="back">
          <Icon name="chevronLeft" :size="18" />
        </button>
        <div>
          <h1>{{ mode === 'detail' ? (isPixiv ? '画集' : '书架') : isPixiv ? '画集' : '书柜' }}</h1>
          <p v-if="mode === 'detail'">返回作品列表</p>
          <p v-else-if="isPixiv">{{ pixivFeed.length }} 篇作品 · {{ scroll.works.length }} 本</p>
          <p v-else>{{ scrollSeries.length }} 个系列 · {{ scroll.works.length }} 本</p>
        </div>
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

        <div v-else-if="isPixiv && !pixivFeed.length && !pixivPendingWorks.length" class="bba-scroll-empty">
          <span class="bba-scroll-empty-seal"><SealIcon :size="30" /></span>
          <h2>{{ hiddenByChat ? '本聊天还没有画卷' : '画集还是空的' }}</h2>
          <p v-if="hiddenByChat">其他聊天还有 {{ hiddenByChat }} 本。当前只筛「本聊天」，可能你要找的在别的聊天里。</p>
          <p v-else>新建一本，回正文点楼层上的「画卷」画第一话；这里会把每一话当成一张作品铺开。</p>
          <div class="bba-scroll-empty-actions">
            <button v-if="hiddenByChat" class="bba-scroll-chip" type="button" @click="scroll.showAll = true">查看全部聊天</button>
            <button class="bba-scroll-primary" type="button" @click="newWork">新建第一本</button>
          </div>
        </div>

        <div v-else-if="!isPixiv && !scrollSeries.length" class="bba-scroll-empty">
          <span class="bba-scroll-empty-seal"><SealIcon :size="30" /></span>
          <h2>{{ hiddenByChat ? '本聊天还没有画卷' : '还没有画卷' }}</h2>
          <p v-if="hiddenByChat">其他聊天还有 {{ hiddenByChat }} 本。当前只筛「本聊天」，可能你要找的在别的聊天里。</p>
          <p v-else>新建一本，回正文翻到喜欢的一楼，点楼层上的「画卷」，就能把那一楼画成第一话。</p>
          <div class="bba-scroll-empty-actions">
            <button v-if="hiddenByChat" class="bba-scroll-chip" type="button" @click="scroll.showAll = true">查看全部聊天</button>
            <button class="bba-scroll-primary" type="button" @click="newWork">新建第一本画卷</button>
          </div>
        </div>

        <!-- Pixiv 式：按「话」铺开的作品流，不先经过书架 -->
        <div v-else-if="isPixiv" class="bba-pixiv-feed">
          <article v-for="card in pixivFeed" :key="`${card.work.id}-${card.chapter.id}`" class="bba-pixiv-card" @click="openPixivWork(card.work)">
            <div class="bba-pixiv-cover">
              <img v-if="chapterCover(card.chapter)" :src="chapterCover(card.chapter)" :alt="`${card.work.title} ${card.chapter.title}`" loading="lazy" />
              <span v-else class="bba-pixiv-empty"><SealIcon :size="24" /></span>
              <span class="bba-pixiv-pages">{{ chapterPageCount(card.chapter) }}P</span>
              <span class="bba-pixiv-open"><Icon name="play" :size="12" /> 查看</span>
            </div>
            <div class="bba-pixiv-info">
              <h3>{{ card.work.title }}</h3>
              <p>{{ chapterDisplayTitle(card.work, card.chapter) }} · {{ card.work.character }}</p>
              <small>
                {{ card.work.recipe.presetName }} · {{ chapterActiveArtistName(card.chapter) || '无画师串' }}
                <template v-if="chapterHasVariants(card.chapter)"> · {{ chapterVersionLabel(card.chapter) }}</template>
              </small>
            </div>
          </article>
          <article v-for="work in pixivPendingWorks" :key="`pending-${work.id}`" class="bba-pixiv-card is-pending" @click="openPixivWork(work)">
            <div class="bba-pixiv-cover">
              <img v-if="work.cover" :src="work.cover" :alt="work.title" loading="lazy" />
              <span v-else class="bba-pixiv-empty"><SealIcon :size="24" /></span>
              <span class="bba-pixiv-pages">待画</span>
            </div>
            <div class="bba-pixiv-info">
              <h3>{{ work.title }}</h3>
              <p>还没有第一话 · {{ work.character }}</p>
              <small>{{ work.recipe.presetName }}</small>
            </div>
          </article>
        </div>

        <!-- 哔咔式：先书架，再进作品看话 -->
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
            <div class="bba-detail-chips">
              <span>{{ selectedWork.recipe.presetName }}</span>
              <span>{{ selectedWork.recipe.artistName || '无画师串' }}</span>
              <span>{{ selectedWork.recipe.minPages }}{{ selectedWork.recipe.maxPages !== selectedWork.recipe.minPages ? `-${selectedWork.recipe.maxPages}` : '' }} 页/话</span>
              <span>{{ selectedWork.recipe.size === 'auto' ? '自动画幅' : selectedWork.recipe.size === 'landscape' ? '横屏' : '竖屏' }}</span>
            </div>
            <p v-if="selectedWork.note" class="bba-detail-note">{{ selectedWork.note }}</p>
            <div class="bba-detail-actions">
              <button v-if="selectedWork.chapters.length" class="bba-scroll-primary" type="button" @click="continueReading(selectedWork)">
                <Icon name="play" :size="12" /> 继续阅读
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

        <!-- Pixiv 式作品页：每一话是一张作品卡，而不是章节行 -->
        <section v-else-if="isPixiv" class="bba-pixiv-chapters">
          <header class="bba-chapters-head">
            <h2>作品</h2>
            <span>{{ selectedWork.chapters.length }}</span>
            <i />
          </header>
          <div class="bba-pixiv-chapter-grid">
            <article v-for="chapter in selectedWork.chapters" :key="chapter.id" class="bba-pixiv-chapter-card">
              <button class="bba-pixiv-chapter-cover" type="button" @click="openReader(selectedWork, chapter, 0)">
                <img v-if="chapterCover(chapter)" :src="chapterCover(chapter)" alt="" loading="lazy" />
                <span v-else><SealIcon :size="22" /></span>
                <em>{{ chapterPageCount(chapter) }}P</em>
              </button>
              <div class="bba-pixiv-chapter-info">
                <div class="bba-chapter-title-row">
                  <h3>{{ chapterDisplayTitle(selectedWork, chapter) }}</h3>
                  <label v-if="chapterHasVariants(chapter)" class="bba-version-select" @click.stop>
                    <select :value="chapter.activeVariantId || ''" aria-label="切换这一话的版本" @change="switchVersion(selectedWork, chapter, $event)">
                      <option value="">原版 · {{ chapter.recipe.artistName || '无画师串' }}</option>
                      <option v-for="variant in chapter.variants" :key="variant.id" :value="variant.id">{{ variant.label }}</option>
                    </select>
                  </label>
                </div>
                <p>
                  {{ floorText(chapter.floors) }} · {{ chapterPageCount(chapter) }} 页 ·
                  {{ chapterActiveArtistName(chapter) || '无画师串' }} · {{ formatDate(chapterActiveCreatedAt(chapter)) }}
                </p>
                <div class="bba-pixiv-chapter-actions">
                  <button type="button" @click="openReader(selectedWork, chapter, 0)">阅读</button>
                  <button type="button" @click="openRedraw(selectedWork, chapter)">重画</button>
                  <button type="button" @click="renameChapter(selectedWork, chapter)">改名</button>
                  <button type="button" class="is-danger" @click="removeChapter(selectedWork, chapter)">删除</button>
                </div>
              </div>
            </article>
          </div>
        </section>

        <!-- 哔咔式作品页：章节列表 -->
        <section v-else class="bba-chapters">
          <header class="bba-chapters-head">
            <h2>话</h2>
            <span>{{ selectedWork.chapters.length }}</span>
            <i />
          </header>
          <article v-for="chapter in selectedWork.chapters" :key="chapter.id" class="bba-chapter">
            <header class="bba-chapter-head">
              <div>
                <div class="bba-chapter-title-row">
                  <h3>{{ chapterDisplayTitle(selectedWork, chapter) }}</h3>
                  <label v-if="chapterHasVariants(chapter)" class="bba-version-select" @click.stop>
                    <select :value="chapter.activeVariantId || ''" aria-label="切换这一话的版本" @change="switchVersion(selectedWork, chapter, $event)">
                      <option value="">原版 · {{ chapter.recipe.artistName || '无画师串' }}</option>
                      <option v-for="variant in chapter.variants" :key="variant.id" :value="variant.id">{{ variant.label }}</option>
                    </select>
                  </label>
                </div>
                <p>
                  <button type="button" @click="jumpToFloor(chapter.floors[0])">{{ floorText(chapter.floors) }}</button>
                  · {{ chapterPageCount(chapter) }} 页 ·
                  {{ chapterActiveArtistName(chapter) || '无画师串' }} · {{ formatDate(chapterActiveCreatedAt(chapter)) }}
                </p>
              </div>
              <div class="bba-chapter-actions">
                <button type="button" title="换画师或重写提示词" @click="openRedraw(selectedWork, chapter)">重画</button>
                <button type="button" title="改名" @click="renameChapter(selectedWork, chapter)">改名</button>
                <button type="button" class="is-danger" title="删除这一话" @click="removeChapter(selectedWork, chapter)">删除</button>
              </div>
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
              </button>
              <button class="bba-page-more" type="button" @click="openReader(selectedWork, chapter, 0)">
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
      :pages="readerPages"
      :start-index="reader.page"
      :title="readerWork.title"
      :chapter-title="readerChapterTitle"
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
.bba-scroll-brand h1 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 18px;
  font-weight: 600;
  letter-spacing: 0.03em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-scroll-brand p {
  margin: 2px 0 0;
  font-size: 10.5px;
  color: var(--bba-dim);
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
.bba-scroll-view img {
  display: block;
}
.bba-work-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  align-items: start;
  gap: 12px;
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
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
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
/* —— Pixiv 式画集：按话铺开的作品流 —— */
.bba-pixiv-feed {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  align-items: start;
  gap: 18px 14px;
  padding: 8px 2px 20px;
}
.bba-pixiv-card {
  min-width: 0;
  cursor: pointer;
}
.bba-pixiv-cover {
  position: relative;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  border-radius: 5px;
  background: rgba(var(--bba-ink-rgb), 0.055);
}
.bba-pixiv-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.35s var(--bba-ease);
}
.bba-pixiv-card:hover .bba-pixiv-cover img {
  transform: scale(1.025);
}
.bba-pixiv-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: rgba(var(--bba-ink-rgb), 0.28);
}
.bba-pixiv-card.is-pending .bba-pixiv-cover {
  border: 1px dashed rgba(var(--bba-ink-rgb), 0.14);
  box-shadow: none;
}
.bba-pixiv-pages {
  position: absolute;
  right: 7px;
  top: 7px;
  padding: 2px 7px;
  border-radius: 20px;
  background: rgba(0, 0, 0, 0.55);
  color: rgba(255, 255, 255, 0.88);
  font-size: 9px;
  letter-spacing: 0.04em;
  backdrop-filter: blur(6px);
}
.bba-pixiv-open {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 27px;
  border-radius: 7px;
  background: rgba(0, 0, 0, 0.52);
  color: #fff;
  font-size: 10px;
  opacity: 0;
  transform: translateY(5px);
  transition: opacity 0.22s ease, transform 0.22s ease;
  backdrop-filter: blur(8px);
}
.bba-pixiv-card:hover .bba-pixiv-open {
  opacity: 1;
  transform: none;
}
.bba-pixiv-info {
  padding: 7px 1px 0;
}
.bba-pixiv-info h3 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-pixiv-info p {
  margin: 2px 0;
  font-size: 10.5px;
  color: var(--bba-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-pixiv-info small {
  display: block;
  font-size: 9.5px;
  color: rgba(var(--bba-ink-rgb), 0.32);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-pixiv-chapters {
  padding-bottom: 20px;
}
.bba-pixiv-chapter-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  align-items: start;
  gap: 18px 14px;
}
.bba-pixiv-chapter-card {
  min-width: 0;
}
.bba-pixiv-chapter-cover {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: rgba(var(--bba-ink-rgb), 0.055);
  color: rgba(var(--bba-ink-rgb), 0.28);
  cursor: pointer;
}
.bba-pixiv-chapter-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bba-pixiv-chapter-cover > span {
  height: 100%;
  display: grid;
  place-items: center;
}
.bba-pixiv-chapter-cover em {
  position: absolute;
  right: 7px;
  bottom: 7px;
  padding: 2px 7px;
  border-radius: 20px;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 9px;
  font-style: normal;
  backdrop-filter: blur(6px);
}
.bba-pixiv-chapter-info {
  padding: 7px 1px 0;
}
.bba-pixiv-chapter-info h3 {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}
.bba-pixiv-chapter-info p {
  margin: 2px 0 5px;
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-pixiv-chapter-actions {
  display: flex;
  gap: 4px;
}
.bba-pixiv-chapter-actions button {
  border: 0;
  padding: 3px 7px;
  border-radius: 6px;
  background: rgba(var(--bba-ink-rgb), 0.045);
  color: var(--bba-dim);
  font-size: 9.5px;
  cursor: pointer;
}
.bba-pixiv-chapter-actions button.is-danger {
  color: #ff9a92;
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
.bba-chapters {
  padding-bottom: 10px;
}
.bba-chapter {
  padding: 10px 0 13px;
  border-bottom: 1px solid rgba(var(--bba-ink-rgb), 0.055);
}
.bba-chapter-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.bba-chapter-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
}
.bba-version-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 100%;
  color: var(--bba-dim);
}
.bba-version-select select {
  appearance: none;
  -webkit-appearance: none;
  height: 23px;
  max-width: 172px;
  padding: 0 20px 0 8px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.11);
  border-radius: 6px;
  background: rgba(var(--bba-ink-rgb), 0.035);
  color: var(--bba-dim);
  font: inherit;
  font-size: 9.5px;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  outline: none;
}
.bba-version-select select:focus {
  border-color: var(--bba-accent-line);
}
.bba-version-select::after {
  content: '';
  position: absolute;
  right: 7px;
  top: 50%;
  width: 5px;
  height: 5px;
  border-right: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  transform: translateY(-72%) rotate(45deg);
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
  gap: 4px;
}
.bba-chapter-actions button {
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
  .bba-scroll-brand h1 {
    font-size: 17px;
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
  .bba-pixiv-feed {
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 14px 9px;
  }
  .bba-pixiv-chapter-grid {
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 14px 9px;
  }
}
</style>
