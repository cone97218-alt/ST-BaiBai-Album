<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { imageSrc } from '@/core/cover';
import { copyText, hostDocument, hostWindow } from '@/core/env';
import { getImageMeta } from '@/core/images';
import { settings } from '@/core/settings';
import { parsePrompt } from '@/core/prompt';
import type { ScrollPage } from '@/state/scroll';
import Icon from './Icon.vue';
import { showToast } from './uiState';

const props = defineProps<{
  pages: ScrollPage[];
  startIndex: number;
  title: string;
  chapterTitle: string;
  redrawing?: boolean;
  hasPrev?: boolean;
  hasNext?: boolean;
  prevLabel?: string;
  nextLabel?: string;
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'progress', index: number): void;
  (e: 'redraw-page', index: number): void;
  (e: 'prev-chapter'): void;
  (e: 'next-chapter'): void;
}>();

const HINT_KEY = 'bba:reader-tap-hint';

const index = ref(0);
const promptOpen = ref(false);
const promptLoading = ref(false);
const promptText = ref('');
const promptError = ref('');
const chromeVisible = ref(true);
const showHint = ref(false);
const ready = ref(false);
const waiting = ref(false);
const failed = ref(false);
const prevSrc = ref('');
const dragX = ref(0);
const dragging = ref(false);
const stageEl = ref<HTMLElement>();
let hintTimer: ReturnType<typeof setTimeout> | null = null;
let waitTimer: ReturnType<typeof setTimeout> | null = null;
/** 已经解码完成的图片地址：切回同一张时直接显示，不再闪转圈。 */
const loadedSrc = new Set<string>();

/* —— 条漫模式：同上同一份 pages，只是排成一列上下滑动 —— */
const strip = computed(() => settings.readerMode === 'strip');
const stripEl = ref<HTMLElement>();
/** 条漫滚动进度（0~100），翻页模式用页码算，条漫用真实滚动位置算。 */
const stripProgress = ref(0);
const stripReady = ref<Set<number>>(new Set());
const stripFailed = ref<Set<number>>(new Set());
/** 双击放大的那一页；null = 全部按原宽度显示。 */
const zoomIndex = ref<number | null>(null);
let stripRaf = 0;
let lastStripTop = -1;
let lastTapAt = 0;
let lastTapPage = -1;

function stripItems(): HTMLElement[] {
  const el = stripEl.value;
  if (!el) return [];
  return Array.from(el.querySelectorAll<HTMLElement>('.bba-strip-item'));
}

/** 把第 target 页滚到视口顶部：恢复阅读位置与切换模式时共用。 */
function scrollToIndex(target: number, smooth = false): void {
  const el = stripEl.value;
  if (!el) return;
  const item = stripItems()[target];
  if (!item) return;
  const top = item.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
  try {
    el.scrollTo({ top, behavior: smooth && settings.motion ? 'smooth' : 'auto' });
  } catch {
    el.scrollTop = top;
  }
}

function scheduleStripFrame(cb: () => void): void {
  if (stripRaf) return;
  const raf = hostWindow.requestAnimationFrame;
  if (typeof raf === 'function') {
    stripRaf = raf.call(hostWindow, () => {
      stripRaf = 0;
      cb();
    });
    return;
  }
  stripRaf = setTimeout(() => {
    stripRaf = 0;
    cb();
  }, 16) as unknown as number;
}

/** 滚动时反推「现在读到第几页」：以视口 40% 处那一行为准。 */
function onStripScroll(): void {
  scheduleStripFrame(() => {
    const el = stripEl.value;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    stripProgress.value = max > 8 ? Math.min(100, Math.max(0, (el.scrollTop / max) * 100)) : 100;

    const items = stripItems();
    if (!items.length) return;
    const mark = el.getBoundingClientRect().top + el.clientHeight * 0.4;
    let best = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].getBoundingClientRect().top <= mark) best = i;
      else break;
    }
    if (best !== index.value) index.value = best;

    // 往下滑收起工具栏，往上滑露出来；点一下仍然可以手动切换。
    // 首次事件（含恢复阅读位置的程序滚动）只记录基准，不改工具栏状态。
    const previous = lastStripTop;
    lastStripTop = el.scrollTop;
    if (previous < 0) return;
    if (el.scrollTop > previous + 8 && el.scrollTop > 90) chromeVisible.value = false;
    else if (el.scrollTop < previous - 8) chromeVisible.value = true;
  });
}

/**
 * 单击隐藏/显示工具栏；同一页两次点在 320ms 内 = 双击放大。
 * 双击先抵消掉两次单击的工具栏切换（净效果不变），再切放大。
 */
function onStripClick(event: MouseEvent): void {
  if ((event.target as HTMLElement).closest('button')) return;
  const host = (event.target as HTMLElement).closest<HTMLElement>('.bba-strip-item');
  const pageIndex = host ? Number(host.dataset.page) : -1;
  const now = Date.now();
  chromeVisible.value = !chromeVisible.value;
  if (pageIndex < 0) return;
  if (now - lastTapAt <= 320 && lastTapPage === pageIndex) {
    lastTapAt = 0;
    lastTapPage = -1;
    chromeVisible.value = !chromeVisible.value;
    toggleStripZoom(pageIndex);
    return;
  }
  lastTapAt = now;
  lastTapPage = pageIndex;
}

/** 双击放大/还原：只放宽这一页，横向拖动看细节，纵向照常常规滚动。 */
function toggleStripZoom(target: number): void {
  if (zoomIndex.value === target) {
    const item = stripItems()[target];
    zoomIndex.value = null;
    if (item) item.scrollLeft = 0;
    return;
  }
  const previous = zoomIndex.value;
  if (previous !== null) {
    const old = stripItems()[previous];
    if (old) old.scrollLeft = 0;
  }
  zoomIndex.value = target;
}

function markStripReady(target: number): void {
  if (stripReady.value.has(target)) return;
  const next = new Set(stripReady.value);
  next.add(target);
  stripReady.value = next;
  if (stripFailed.value.has(target)) {
    const fixed = new Set(stripFailed.value);
    fixed.delete(target);
    stripFailed.value = fixed;
  }
}

function markStripFailed(target: number): void {
  const next = new Set(stripFailed.value);
  next.add(target);
  stripFailed.value = next;
}

/** 条漫里用滚轮/方向键走一段，而不是翻一整页。 */
function stripStep(dir: number, page = false): void {
  const el = stripEl.value;
  if (!el) return;
  const step = el.clientHeight * (page ? 0.88 : 0.45);
  try {
    el.scrollBy({ top: step * dir, behavior: settings.motion ? 'smooth' : 'auto' });
  } catch {
    el.scrollTop += step * dir;
  }
}

function toggleReaderMode(): void {
  settings.readerMode = strip.value ? 'flip' : 'strip';
}

watch(strip, (on) => {
  zoomIndex.value = null;
  if (!on) return;
  // 切进条漫：停在当前读到的那一页，而不是从头开始。
  void nextTick(() => {
    lastStripTop = -1;
    scrollToIndex(index.value);
  });
});

watch(
  () => props.pages,
  () => {
    stripReady.value = new Set();
    stripFailed.value = new Set();
    zoomIndex.value = null;
    index.value = clamp(index.value);
    if (!strip.value) return;
    void nextTick(() => scrollToIndex(index.value));
  },
);

const page = computed(() => props.pages[index.value] ?? null);
const src = computed(() => (page.value ? imageSrc(page.value.path) : ''));
const progress = computed(() => (props.pages.length ? ((index.value + 1) / props.pages.length) * 100 : 0));
const trackStyle = computed(() => ({
  transform: `translate3d(${dragX.value}px, 0, 0)`,
  transition: dragging.value ? 'none' : 'transform 0.18s ease',
}));

function clamp(value: number): number {
  return Math.max(0, Math.min(props.pages.length - 1, value));
}

function go(delta: number): void {
  const next = clamp(index.value + delta);
  dragX.value = 0;
  if (next !== index.value) index.value = next;
}

/** 右→左阅读时，屏幕左侧才是“下一页”。所有入口都走这里，避免两套方向判断。 */
function backwardDir(): number {
  return settings.scrollRtl ? 1 : -1;
}
function forwardDir(): number {
  return settings.scrollRtl ? -1 : 1;
}

function preloadAround(): void {
  for (const offset of [1, 2, 3, -1, -2]) {
    const target = props.pages[index.value + offset];
    if (!target) continue;
    warm(imageSrc(target.path), offset === 1 || offset === -1);
  }
}

const warmed = new Set<string>();
function warm(url: string, decode = false): void {
  if (!url || warmed.has(url)) return;
  if (warmed.size > 240) warmed.clear();
  warmed.add(url);
  try {
    const img = new hostWindow.Image();
    img.decoding = 'async';
    img.onload = () => {
      loadedSrc.add(url);
      if (img.decode && decode) img.decode().then(() => loadedSrc.add(url)).catch(() => {});
    };
    img.onerror = () => loadedSrc.add(url);
    img.src = url;
    if (decode && img.decode) img.decode().then(() => loadedSrc.add(url)).catch(() => {});
  } catch {
    /* ignore */
  }
}

function onImageLoad(): void {
  ready.value = true;
  waiting.value = false;
  failed.value = false;
  if (src.value) loadedSrc.add(src.value);
  clearWaitTimer();
}

function onImageError(): void {
  ready.value = true;
  waiting.value = false;
  failed.value = true;
  clearWaitTimer();
}

function clearWaitTimer(): void {
  if (waitTimer) clearTimeout(waitTimer);
  waitTimer = null;
}

watch(
  src,
  (value, previous) => {
    if (previous && previous !== value) prevSrc.value = previous;
    // 预加载过的图直接当作已就绪，避免切页时先闪一下转圈。
    ready.value = Boolean(value && loadedSrc.has(value));
    failed.value = false;
    clearWaitTimer();
    waiting.value = false;
    if (value && !ready.value) {
      waitTimer = setTimeout(() => {
        if (!ready.value) waiting.value = true;
      }, 180);
    }
    if (!value) return;
    warm(value, true);
    preloadAround();
    // 缓存命中时 load 事件可能已经错过，下一拍再确认一次。
    void nextTick(() => {
      const img = stageEl.value?.querySelector<HTMLImageElement>('.bba-reader-page.is-top');
      if (img?.complete && img.naturalWidth > 0) {
        ready.value = true;
        waiting.value = false;
        loadedSrc.add(value);
        clearWaitTimer();
      }
    });
  },
  { immediate: true },
);

watch(index, (value) => {
  promptOpen.value = false;
  promptText.value = '';
  promptError.value = '';
  emit('progress', value);
  preloadAround();
});

watch(
  () => props.startIndex,
  (value) => {
    index.value = clamp(value || 0);
  },
  { immediate: true },
);

async function loadPrompt(): Promise<void> {
  const current = page.value;
  if (!current) return;
  promptLoading.value = true;
  promptError.value = '';
  try {
    const meta = await getImageMeta(`/${current.path.replace(/^\/+/, '')}`);
    const raw = meta?.prompt || '';
    promptText.value = parsePrompt(raw).plain || raw || '';
    if (!promptText.value) promptError.value = '这张图没有可读的侧写提示词';
  } catch (e) {
    promptError.value = e instanceof Error ? e.message : String(e);
  } finally {
    promptLoading.value = false;
  }
}

async function togglePrompt(): Promise<void> {
  promptOpen.value = !promptOpen.value;
  if (promptOpen.value) await loadPrompt();
}

async function copyPrompt(): Promise<void> {
  if (!promptText.value) return;
  await copyText(promptText.value);
  showToast('提示词已复制', 'success');
}

/** 保存当前这一页原图：不经过截图，文件名带作品/话/页码。 */
async function downloadPage(): Promise<void> {
  const current = page.value;
  if (!current) return;
  const url = imageSrc(current.path);
  const ext = /\.([a-z0-9]+)$/i.exec(current.path)?.[1]?.toLowerCase() || 'png';
  const safe = (value: string): string => value.replace(/[\\/:*?"<>|]/g, '_').trim() || '画卷';
  const name = `${safe(props.title)}_${safe(props.chapterTitle)}_第${index.value + 1}页.${ext}`;
  try {
    const response = await fetch(url, { cache: 'force-cache' });
    if (!response.ok) throw new Error(String(response.status));
    const blob = await response.blob();
    const objectUrl = hostWindow.URL.createObjectURL(blob);
    const anchor = hostDocument.createElement('a');
    anchor.href = objectUrl;
    anchor.download = name;
    anchor.style.display = 'none';
    hostDocument.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => hostWindow.URL.revokeObjectURL(objectUrl), 5000);
    showToast('这一页已保存', 'success');
  } catch {
    // 取不到二进制时退回新窗口打开原图，至少还能右键另存。
    try {
      hostWindow.open(url, '_blank', 'noopener');
    } catch {
      showToast('保存失败，试试长按图片另存', 'warning');
    }
  }
}

/* —— 点按 / 拖动：整块舞台都是翻页区，中间留给“显示/隐藏工具栏” —— */
let start: { x: number; y: number; at: number } | null = null;
let pointerId = -1;
let moved = false;

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  if ((event.target as HTMLElement).closest('button')) return;
  start = { x: event.clientX, y: event.clientY, at: Date.now() };
  pointerId = event.pointerId;
  moved = false;
  dragX.value = 0;
  dragging.value = true;
  try {
    stageEl.value?.setPointerCapture?.(event.pointerId);
  } catch {
    /* 合成事件/老浏览器不支持捕获时不影响点按 */
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging.value || !start) return;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;
  moved = true;
  const atEdge = (index.value <= 0 && dx > 0) || (index.value >= props.pages.length - 1 && dx < 0);
  dragX.value = atEdge ? dx * 0.32 : dx;
}

function onPointerUp(event: PointerEvent): void {
  if (!dragging.value || !start) return;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  const elapsed = Date.now() - start.at;
  dragging.value = false;
  start = null;
  if (pointerId >= 0) {
    try {
      stageEl.value?.releasePointerCapture?.(pointerId);
    } catch {
      /* ignore */
    }
    pointerId = -1;
  }
  if (Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy)) {
    go(dx < 0 ? forwardDir() : backwardDir());
    return;
  }
  dragX.value = 0;
  if (moved || Math.abs(dy) > 12 || elapsed > 700) return;
  const rect = stageEl.value?.getBoundingClientRect();
  if (!rect) return;
  const x = event.clientX - rect.left;
  if (x < rect.width * 0.34) go(backwardDir());
  else if (x > rect.width * 0.66) go(forwardDir());
  else chromeVisible.value = !chromeVisible.value;
}

function onPointerCancel(): void {
  dragging.value = false;
  dragX.value = 0;
  start = null;
  pointerId = -1;
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (promptOpen.value) promptOpen.value = false;
    else emit('close');
    return;
  }
  if (event.key === '[' && props.hasPrev) {
    event.preventDefault();
    emit('prev-chapter');
    return;
  }
  if (event.key === ']' && props.hasNext) {
    event.preventDefault();
    emit('next-chapter');
    return;
  }
  if (strip.value) {
    if (event.key === 'ArrowDown' || event.key === 's' || event.key === 'S' || event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
      event.preventDefault();
      stripStep(1);
    } else if (event.key === 'ArrowUp' || event.key === 'w' || event.key === 'W' || event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
      event.preventDefault();
      stripStep(-1);
    } else if (event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      stripStep(event.shiftKey ? -1 : 1, true);
    } else if (event.key === 'PageDown') {
      event.preventDefault();
      stripStep(1, true);
    } else if (event.key === 'PageUp') {
      event.preventDefault();
      stripStep(-1, true);
    } else if (event.key === 'Home') {
      event.preventDefault();
      stripEl.value?.scrollTo({ top: 0 });
    } else if (event.key === 'End') {
      event.preventDefault();
      const el = stripEl.value;
      if (el) el.scrollTop = el.scrollHeight;
    }
    return;
  }
  if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
    event.preventDefault();
    go(backwardDir());
  } else if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
    event.preventDefault();
    go(forwardDir());
  } else if (event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault();
    go(event.shiftKey ? backwardDir() : forwardDir());
  }
}

function markHintSeen(): void {
  try {
    hostWindow.localStorage.setItem(HINT_KEY, '1');
  } catch {
    /* ignore */
  }
}

onMounted(() => {
  index.value = clamp(props.startIndex || 0);
  preloadAround();
  if (strip.value) {
    // 「继续阅读」在条漫里要落到那一页，不是从头开始。
    void nextTick(() => {
      lastStripTop = -1;
      scrollToIndex(index.value);
    });
  }
  // 第一次进阅读器才提示“点左右两侧翻页”，之后不再打扰。
  try {
    if (!hostWindow.localStorage.getItem(HINT_KEY) && props.pages.length > 1) {
      showHint.value = true;
      hintTimer = setTimeout(() => {
        showHint.value = false;
        markHintSeen();
      }, 3200);
    }
  } catch {
    /* ignore */
  }
  hostWindow.addEventListener('keydown', onKey);
});

onBeforeUnmount(() => {
  hostWindow.removeEventListener('keydown', onKey);
  if (stripRaf) {
    try {
      hostWindow.cancelAnimationFrame?.(stripRaf);
    } catch {
      /* ignore */
    }
    clearTimeout(stripRaf as unknown as ReturnType<typeof setTimeout>);
    stripRaf = 0;
  }
  if (hintTimer) clearTimeout(hintTimer);
  clearWaitTimer();
  if (showHint.value) markHintSeen();
});
</script>

<template>
  <div
    class="bba-reader"
    :class="{ 'is-list': settings.scrollSkin === 'list', 'is-strip': strip, 'is-chrome-hidden': !chromeVisible }"
  >
    <div
      v-if="!strip"
      ref="stageEl"
      class="bba-reader-stage"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
    >
      <div class="bba-reader-track" :style="trackStyle">
        <img
          v-if="prevSrc"
          class="bba-reader-page is-under"
          :src="prevSrc"
          alt=""
          decoding="async"
          draggable="false"
        />
        <img
          v-if="src"
          :key="src"
          class="bba-reader-page is-top"
          :class="{ 'is-ready': ready }"
          :src="src"
          :alt="`${title} ${chapterTitle} 第 ${index + 1} 页`"
          decoding="async"
          draggable="false"
          @load="onImageLoad"
          @error="onImageError"
        />
      </div>

      <div v-if="src && waiting && !ready" class="bba-reader-wait"><i /></div>
      <p v-if="failed" class="bba-reader-error">这一页图片没加载出来，检查柏宝绘图库里的文件是否还在。</p>

      <button
        class="bba-reader-nav is-left"
        type="button"
        :aria-label="settings.scrollRtl ? '下一页' : '上一页'"
        :disabled="settings.scrollRtl ? index >= pages.length - 1 : index <= 0"
        @click.stop="go(backwardDir())"
      >
        <Icon name="chevronLeft" :size="26" />
      </button>

      <button
        class="bba-reader-nav is-right"
        type="button"
        :aria-label="settings.scrollRtl ? '上一页' : '下一页'"
        :disabled="settings.scrollRtl ? index <= 0 : index >= pages.length - 1"
        @click.stop="go(forwardDir())"
      >
        <Icon name="chevronRight" :size="26" />
      </button>
    </div>

    <!-- 条漫：同一批 pages 铺成一列，只换排布，不换数据、不换翻页记法 -->
    <div
      v-else
      ref="stripEl"
      class="bba-reader-strip"
      :style="{ '--bba-strip-gap': `${settings.stripGap}px` }"
      @scroll.passive="onStripScroll"
      @click="onStripClick"
    >
      <div
        v-for="(item, i) in pages"
        :key="`${i}:${item.path}`"
        class="bba-strip-item"
        :data-page="i"
        :class="{ 'is-ready': stripReady.has(i), 'is-failed': stripFailed.has(i), 'is-zoomed': zoomIndex === i }"
      >
        <img
          v-if="!stripFailed.has(i)"
          class="bba-strip-page"
          :src="imageSrc(item.path)"
          :alt="`${title} ${chapterTitle} 第 ${i + 1} 页`"
          loading="lazy"
          decoding="async"
          draggable="false"
          @load="markStripReady(i)"
          @error="markStripFailed(i)"
        />
        <div v-else class="bba-strip-broken">
          <p>第 {{ i + 1 }} 页没加载出来</p>
          <small>检查柏宝绘图库里的文件是否还在</small>
        </div>
        <span class="bba-strip-no">{{ i + 1 }}</span>
        <span v-if="zoomIndex === i" class="bba-strip-zoom-tag">放大中 · 双击还原</span>
      </div>

      <div v-if="hasPrev || hasNext" class="bba-strip-end" @click.stop>
        <p class="bba-strip-end-note">{{ chapterTitle }} · 本话完</p>
        <div class="bba-strip-end-actions">
          <button
            class="bba-strip-end-btn"
            type="button"
            :disabled="!hasPrev"
            @click="emit('prev-chapter')"
          >
            <Icon name="chevronLeft" :size="16" />
            <span>{{ prevLabel ? `上一话：${prevLabel}` : '没有上一话了' }}</span>
          </button>
          <button
            class="bba-strip-end-btn is-primary"
            type="button"
            :disabled="!hasNext"
            @click="emit('next-chapter')"
          >
            <span>{{ nextLabel ? `下一话：${nextLabel}` : '已是最新一话' }}</span>
            <Icon name="chevronRight" :size="16" />
          </button>
        </div>
      </div>
    </div>

    <div v-if="redrawing" class="bba-reader-redraw"><i /><span>正在重画这一页…</span></div>

    <Transition name="bba-hint">
      <p v-if="showHint" class="bba-reader-hint">
        {{ strip ? '上下滑动阅读 · 双击放大 · 单击隐藏工具栏' : '点左右两侧翻页 · 中间隐藏工具栏' }}
      </p>
    </Transition>

    <header class="bba-reader-head" :class="{ 'is-hidden': !chromeVisible }">
      <button class="bba-reader-btn" type="button" aria-label="返回" @click="emit('close')">
        <Icon name="chevronLeft" :size="18" />
      </button>
      <div class="bba-reader-title">
        <strong>{{ title }}</strong>
        <small>{{ chapterTitle }} · {{ index + 1 }} / {{ pages.length }}</small>
      </div>
      <div class="bba-reader-actions">
        <button
          class="bba-reader-btn"
          type="button"
          :aria-label="strip ? '切换为翻页阅读' : '切换为条漫阅读'"
          :title="strip ? '切换为翻页阅读' : '切换为条漫阅读'"
          @click="toggleReaderMode"
        >
          <Icon :name="strip ? 'page' : 'strip'" :size="17" />
        </button>
        <button class="bba-reader-btn" type="button" aria-label="重画这一页" title="重画这一页" :disabled="redrawing" @click="emit('redraw-page', index)">
          <Icon name="refresh" :size="17" />
        </button>
        <button class="bba-reader-btn" type="button" aria-label="保存这一页" title="保存这一页" @click="downloadPage">
          <Icon name="download" :size="17" />
        </button>
        <button class="bba-reader-btn" type="button" :class="{ 'is-on': promptOpen }" aria-label="提示词" @click="togglePrompt">
          <Icon name="info" :size="17" />
        </button>
        <button class="bba-reader-btn" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="18" />
        </button>
      </div>
    </header>

    <footer
      class="bba-reader-foot"
      :class="{ 'is-hidden': !chromeVisible, 'has-chapters': hasPrev || hasNext }"
    >
      <div class="bba-reader-bar"><i :style="{ width: `${strip ? stripProgress : progress}%` }" /></div>
      <div class="bba-reader-foot-row">
        <button
          v-if="hasPrev || hasNext"
          class="bba-reader-chap-btn"
          type="button"
          :disabled="!hasPrev"
          :title="prevLabel ? `上一话：${prevLabel}` : '没有上一话了'"
          @click.stop="emit('prev-chapter')"
        >
          <Icon name="chevronLeft" :size="14" />
          <span>上一话</span>
        </button>
        <span class="bba-reader-count">{{ index + 1 }} / {{ pages.length }}</span>
        <button
          v-if="hasPrev || hasNext"
          class="bba-reader-chap-btn is-next"
          type="button"
          :disabled="!hasNext"
          :title="nextLabel ? `下一话：${nextLabel}` : '已是最新一话'"
          @click.stop="emit('next-chapter')"
        >
          <span>下一话</span>
          <Icon name="chevronRight" :size="14" />
        </button>
      </div>
    </footer>

    <Transition name="bba-prompt">
      <aside v-if="promptOpen" class="bba-prompt" @pointerdown.stop @pointerup.stop>
        <header>
          <h3>提示词</h3>
          <div>
            <button class="bba-reader-btn is-small" type="button" :disabled="promptLoading || !promptText" @click="copyPrompt">
              <Icon name="copy" :size="14" />
            </button>
            <button class="bba-reader-btn is-small" type="button" @click="promptOpen = false">
              <Icon name="close" :size="14" />
            </button>
          </div>
        </header>
        <div class="bba-prompt-body">
          <p v-if="promptLoading">正在读侧写…</p>
          <p v-else-if="promptError" class="is-error">{{ promptError }}</p>
          <pre v-else>{{ promptText }}</pre>
        </div>
      </aside>
    </Transition>
  </div>
</template>

<style scoped>
.bba-reader {
  /* 阅读器挂在相册面板里，而面板的 backdrop-filter 会让 fixed 退化成“相对面板”。
     用 vw/vh + 居中位移强制铺满真实视口，而不是面板的 90vh。 */
  position: fixed;
  left: 50%;
  top: 50%;
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  transform: translate(-50%, -50%);
  z-index: 100030;
  overflow: hidden;
  background: #08080b;
  color: #f4f2ef;
  touch-action: pinch-zoom;
}
.bba-reader-stage {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: pinch-zoom;
  cursor: default;
}
.bba-reader-track {
  position: absolute;
  inset: 0;
  will-change: transform;
}
/* —— 条漫（上下连续滑动）：一列到底，只换排布，不换数据 —— */
.bba-reader-strip {
  position: absolute;
  inset: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  touch-action: pan-y pinch-zoom;
  background: #08080b;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  padding-bottom: max(8px, env(safe-area-inset-bottom));
}
.bba-reader-strip::-webkit-scrollbar {
  width: 0;
  height: 0;
}
.bba-strip-item {
  position: relative;
  /* 画卷画幅 704×1408（见 core/recipe）：桌面按原尺寸 1:1，手机撑满宽度 */
  width: min(100%, 704px);
  margin: 0 auto;
  background: #101014;
}
.bba-strip-item + .bba-strip-item {
  margin-top: var(--bba-strip-gap, 6px);
}
/* 图片没到位时先按 1:2 占住位置：滚动位置和页码才不会因为图片加载而跳 */
.bba-strip-item:not(.is-ready) {
  aspect-ratio: 1 / 2;
}
.bba-strip-item.is-failed {
  aspect-ratio: auto;
}
.bba-strip-page {
  display: block;
  width: 100%;
  height: auto;
  user-select: none;
  -webkit-user-drag: none;
}
/* 双击放大：这一页放到 2 倍宽，自己横向拖，纵向仍然滚整条 */
.bba-strip-item.is-zoomed {
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  touch-action: pan-x pan-y;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
}
.bba-strip-item.is-zoomed::-webkit-scrollbar {
  height: 0;
}
.bba-strip-item.is-zoomed .bba-strip-page {
  width: 200%;
  max-width: none;
}
.bba-strip-zoom-tag {
  position: absolute;
  right: 8px;
  top: 8px;
  padding: 1px 7px;
  border-radius: 8px;
  background: rgba(255, 157, 122, 0.2);
  color: #ffb69c;
  font-size: 9.5px;
  pointer-events: none;
  backdrop-filter: blur(6px);
}
.bba-strip-no {
  position: absolute;
  left: 8px;
  top: 8px;
  padding: 1px 6px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.42);
  color: rgba(255, 255, 255, 0.48);
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  transition: opacity 0.2s ease;
}
.bba-reader.is-chrome-hidden .bba-strip-no {
  opacity: 0;
}
.bba-strip-broken {
  display: grid;
  place-content: center;
  gap: 5px;
  padding: 48px 18px;
  text-align: center;
  color: #ffb3ac;
}
.bba-strip-broken p {
  margin: 0;
  font-size: 12px;
}
.bba-strip-broken small {
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.4);
}
/* 整页铺满：竖图占满高度、横图占满宽度，不再缩成中间一小块 */
.bba-reader-page {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center;
  user-select: none;
  -webkit-user-drag: none;
}
.bba-reader-page.is-under {
  opacity: 0.85;
}
.bba-reader-page.is-top {
  opacity: 0;
  transition: opacity 0.16s ease;
}
.bba-reader-page.is-top.is-ready {
  opacity: 1;
}
.bba-reader-wait {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 26px;
  height: 26px;
  margin: -13px 0 0 -13px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.16);
  border-top-color: rgba(255, 255, 255, 0.7);
  animation: bba-reader-spin 0.8s linear infinite, bba-reader-wait-in 0.2s ease both;
  pointer-events: none;
}
.bba-reader-redraw {
  position: absolute;
  left: 50%;
  top: calc(max(12px, env(safe-area-inset-top)) + 54px);
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  transform: translateX(-50%);
  border-radius: 20px;
  background: rgba(0, 0, 0, 0.64);
  color: rgba(255, 255, 255, 0.9);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  white-space: nowrap;
  pointer-events: none;
  backdrop-filter: blur(8px);
}
.bba-reader-redraw i {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.5px solid rgba(255, 255, 255, 0.22);
  border-top-color: rgba(255, 255, 255, 0.85);
  animation: bba-reader-spin 0.8s linear infinite;
}
@keyframes bba-reader-spin {
  to { transform: rotate(360deg); }
}
@keyframes bba-reader-wait-in {
  from { opacity: 0; }
}
.bba-reader-error {
  position: absolute;
  left: 50%;
  top: 54%;
  width: min(320px, 82%);
  margin: 0;
  transform: translateX(-50%);
  text-align: center;
  font-size: 11px;
  line-height: 1.7;
  color: #ffb3ac;
  pointer-events: none;
}
.bba-reader-head {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: max(12px, env(safe-area-inset-top)) 14px 22px;
  background: linear-gradient(to bottom, rgba(8, 8, 11, 0.9), rgba(8, 8, 11, 0.55) 55%, transparent);
  transition: opacity 0.2s ease;
}
.bba-reader-head.is-hidden,
.bba-reader-foot.is-hidden {
  opacity: 0;
  pointer-events: none;
}
.bba-reader-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.6);
}
.bba-reader-title strong {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-reader-title small {
  font-size: 10px;
  color: rgba(255, 255, 255, 0.6);
  letter-spacing: 0.04em;
}
.bba-reader-actions {
  display: flex;
  gap: 6px;
}
.bba-reader-btn {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.88);
  cursor: pointer;
  backdrop-filter: blur(6px);
}
.bba-reader-btn.is-on {
  background: rgba(255, 157, 122, 0.22);
  color: #ffb69c;
}
.bba-reader-btn.is-small {
  width: 28px;
  height: 28px;
  background: rgba(255, 255, 255, 0.07);
}
.bba-reader-nav {
  position: absolute;
  top: 50%;
  z-index: 2;
  width: 44px;
  height: 64px;
  display: grid;
  place-items: center;
  transform: translateY(-50%);
  border: 0;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.045);
  color: rgba(255, 255, 255, 0.55);
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.2s ease, background 0.2s ease;
}
.bba-reader-stage:hover .bba-reader-nav {
  opacity: 1;
}
.bba-reader-nav:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.bba-reader-nav:disabled {
  cursor: default;
  opacity: 0 !important;
}
.bba-reader-nav.is-left {
  left: 12px;
}
.bba-reader-nav.is-right {
  right: 12px;
}
.bba-reader-foot {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 20px 18px max(12px, env(safe-area-inset-bottom));
  font-size: 10px;
  color: rgba(255, 255, 255, 0.45);
  font-variant-numeric: tabular-nums;
  background: linear-gradient(to top, rgba(8, 8, 11, 0.86), transparent);
  transition: opacity 0.2s ease;
}
.bba-reader-bar {
  width: min(420px, 72%);
  height: 2px;
  overflow: hidden;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.14);
}
.bba-reader-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: #ff9d7a;
  transition: width 0.25s ease;
}
.bba-reader-foot-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  width: min(420px, 92%);
}
.bba-reader-count {
  min-width: 56px;
  text-align: center;
}
.bba-reader-chap-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.88);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.16s ease, opacity 0.16s ease;
}
.bba-reader-chap-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.18);
}
.bba-reader-chap-btn.is-next:not(:disabled) {
  border-color: rgba(255, 157, 122, 0.45);
  background: rgba(255, 157, 122, 0.16);
  color: #ffc5af;
}
.bba-reader-chap-btn:disabled {
  opacity: 0.32;
  cursor: default;
}
.bba-strip-end {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 28px 16px calc(76px + env(safe-area-inset-bottom));
  text-align: center;
}
.bba-strip-end-note {
  margin: 0;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.48);
}
.bba-strip-end-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  width: min(520px, 100%);
}
.bba-strip-end-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: 1 1 180px;
  max-width: 240px;
  min-height: 40px;
  padding: 8px 14px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.08);
  color: #f4f2ef;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.bba-strip-end-btn span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-strip-end-btn.is-primary:not(:disabled) {
  border-color: rgba(255, 157, 122, 0.55);
  background: rgba(255, 157, 122, 0.22);
  color: #ffd0be;
}
.bba-strip-end-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
/* Pixiv 式阅读：去掉底部进度条，只保留顶部计数；有上下话时保留章节跳转按钮 */
.bba-reader.is-list .bba-reader-foot:not(.has-chapters) {
  display: none;
}
.bba-reader.is-list .bba-reader-foot.has-chapters .bba-reader-bar,
.bba-reader.is-list .bba-reader-foot.has-chapters .bba-reader-count {
  display: none;
}
.bba-reader.is-list .bba-reader-head {
  background: linear-gradient(to bottom, rgba(8, 8, 11, 0.72), transparent);
}
.bba-reader-hint {
  position: absolute;
  left: 50%;
  bottom: calc(64px + env(safe-area-inset-bottom));
  z-index: 4;
  margin: 0;
  padding: 7px 13px;
  transform: translateX(-50%);
  border-radius: 20px;
  background: rgba(0, 0, 0, 0.62);
  color: rgba(255, 255, 255, 0.82);
  font-size: 11px;
  white-space: nowrap;
  pointer-events: none;
  backdrop-filter: blur(8px);
}
.bba-prompt {
  position: absolute;
  right: 14px;
  bottom: 64px;
  z-index: 5;
  width: min(380px, calc(100% - 28px));
  max-height: 52%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  background: rgba(18, 18, 24, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.9);
}
.bba-prompt header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 10px 6px 13px;
}
.bba-prompt header h3 {
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgba(255, 255, 255, 0.6);
}
.bba-prompt header > div {
  display: flex;
  gap: 4px;
}
.bba-prompt-body {
  overflow: auto;
  padding: 2px 13px 12px;
}
.bba-prompt-body pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  line-height: 1.65;
  color: rgba(255, 255, 255, 0.76);
}
.bba-prompt-body p {
  margin: 0;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.5);
}
.bba-prompt-body p.is-error {
  color: #ffb3ac;
}
.bba-hint-enter-active,
.bba-hint-leave-active {
  transition: opacity 0.25s ease;
}
.bba-hint-enter-from,
.bba-hint-leave-to {
  opacity: 0;
}
.bba-prompt-enter-active,
.bba-prompt-leave-active {
  transition: opacity 0.18s ease, transform 0.2s ease;
}
.bba-prompt-enter-from,
.bba-prompt-leave-to {
  opacity: 0;
  transform: translateY(6px);
}
@media (max-width: 760px) {
  .bba-reader-nav {
    display: none;
  }
}
</style>
