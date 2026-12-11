<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { copyText, hostDocument, hostWindow, notify } from '@/core/env';
import { parsePrompt, promptForCopy } from '@/core/prompt';
import { settings } from '@/core/settings';
import { jumpToFloor } from '@/core/chatJump';
import {
  album,
  ensureItemMeta,
  isFavorite,
  refreshAlbum,
  removeItem,
  toggleFavorite,
} from '@/state/album';
import type { AlbumItem } from '@/state/album';
import { formatDate, formatClock } from './format';
import Icon from './Icon.vue';

const props = defineProps<{ items: AlbumItem[]; startId: string }>();
const emit = defineEmits<{ (e: 'close'): void }>();

function indexOfId(): number {
  const found = props.items.findIndex((item) => item.id === props.startId);
  return found >= 0 ? found : 0;
}

const mode = computed(() => settings.lightboxMeta);
const index = ref(indexOfId());
const infoOpen = ref(mode.value === 'panel');
const chromeVisible = ref(true);
const zoomed = ref(false);
const expanded = ref(false);
const confirming = ref(false);
const regenerating = ref(false);
const regenError = ref('');
const metaLoading = ref(false);
const dragging = ref(false);
const dragX = ref(0);
const settling = ref(false);
const noTransition = ref(false);
const stageEl = ref<HTMLElement>();
let stageWidth = 0;

const current = computed<AlbumItem | undefined>(() => props.items[index.value]);
const parsed = computed(() => parsePrompt(current.value?.prompt));
const counter = computed(() => `${index.value + 1} / ${props.items.length}`);

/** 前 / 当前 / 后三张并排，像 iOS 相册一样整页滑动 */
const slides = computed(() =>
  [-1, 0, 1].map((offset) => {
    const item = props.items[index.value + offset];
    return { key: item ? item.id : `empty-${offset}`, item, offset };
  }),
);

const trackStyle = computed(() => ({
  transform: `translate3d(calc(-33.3333% + ${dragX.value}px), 0, 0)`,
  transition: dragging.value || noTransition.value ? 'none' : undefined,
}));

watch(
  () => props.startId,
  () => {
    index.value = indexOfId();
  },
);

// 刷新/删除会让数组变短或换序：始终跟着“打开时那张图”的 id 走，而不是死记数字下标。
watch(
  () => props.items.map((item) => item.id).join('|'),
  () => {
    const found = props.items.findIndex((item) => item.id === props.startId);
    if (found >= 0) index.value = found;
  },
);

watch(
  () => current.value?.id,
  () => {
    const item = current.value;
    zoomed.value = false;
    expanded.value = false;
    confirming.value = false;
    dragX.value = 0;
    regenError.value = '';
    if (item) warmImage(item);
    preloadNeighbors();
    void nextTick(() => {
      // 把轨道里已经挂上的三张真的解码掉；只 new Image 预热时，某些浏览器仍会在切页瞬间才解码。
      stageEl.value?.querySelectorAll('img').forEach((img) => {
        img.decode?.().catch(() => {});
      });
    });
    // 提示词/时间/种子属于柏宝绘的 sidecar，打开这张图时按需读一次，不预扫、不入库。
    if (item && !item.prompt && !item.sidecarTried) {
      metaLoading.value = true;
      void ensureItemMeta(item).finally(() => {
        if (current.value?.id === item.id) metaLoading.value = false;
      });
    } else {
      metaLoading.value = false;
    }
  },
  { immediate: true },
);

watch(mode, (m) => {
  infoOpen.value = m === 'panel';
  chromeVisible.value = true;
  if (m === 'hidden') armChromeTimer();
});

const metaRows = computed(() => {
  const item = current.value;
  if (!item) return [] as Array<{ label: string; value: string }>;
  const rows: Array<{ label: string; value: string }> = [];
  const meta = item.meta;
  if (meta?.model) rows.push({ label: '模型', value: String(meta.model) });
  if (meta?.width && meta?.height) rows.push({ label: '尺寸', value: `${meta.width} × ${meta.height}` });
  if (meta?.artist?.name) {
    rows.push({ label: '画师串', value: `${meta.artist.name}${meta.artist.prompt ? ` · ${meta.artist.prompt}` : ''}` });
  }
  const p = meta?.params || {};
  const sampling: string[] = [];
  if (p.sampler) sampling.push(String(p.sampler));
  if (p.steps != null) sampling.push(`${p.steps} 步`);
  if (p.cfg != null) sampling.push(`CFG ${p.cfg}`);
  if (sampling.length) rows.push({ label: '采样', value: sampling.join(' · ') });
  if (meta?.negative) rows.push({ label: '负面', value: String(meta.negative) });
  if (item.seed != null) rows.push({ label: '种子', value: String(item.seed) });
  if (item.floor != null && item.chatId) rows.push({ label: '楼层', value: `#${item.floor}` });
  return rows;
});

const ext = computed(() => {
  const m = /\.([a-z0-9]+)$/i.exec(current.value?.file || '');
  return m ? m[1].toLowerCase() : 'png';
});

function warmImage(item: AlbumItem | undefined): void {
  if (!item) return;
  try {
    const img = new hostWindow.Image();
    img.decoding = 'async';
    img.src = item.src;
    if (typeof img.decode === 'function') img.decode().catch(() => {});
  } catch {
    /* ignore */
  }
}

function preloadNeighbors(): void {
  const list = props.items;
  for (const offset of [1, -1, 2, -2, 3, -3]) {
    warmImage(list[index.value + offset]);
  }
}

const TRACK_MS = 320;

function snapBack(): void {
  settling.value = true;
  dragX.value = 0;
  window.setTimeout(() => {
    settling.value = false;
  }, TRACK_MS);
}

function page(delta: number): void {
  if (settling.value) return;
  const next = index.value + delta;
  if (next < 0 || next >= props.items.length) {
    snapBack();
    return;
  }
  if (!stageWidth) stageWidth = stageEl.value?.clientWidth || 320;
  settling.value = true;
  dragX.value = -delta * stageWidth;
  window.setTimeout(() => {
    // 先把轨道无动画地复位，再换索引，避免回弹
    noTransition.value = true;
    dragX.value = 0;
    index.value = next;
    nextTick(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          noTransition.value = false;
          settling.value = false;
        });
      });
    });
  }, TRACK_MS);
  if (mode.value === 'hidden') armChromeTimer();
}

function go(delta: number): void {
  page(delta);
}

function download(): void {
  const item = current.value;
  if (!item) return;
  const doc = hostDocument;
  const a = doc.createElement('a');
  a.href = item.src;
  a.download = `${item.download}.${ext.value}`;
  a.rel = 'noopener';
  doc.body.appendChild(a);
  a.click();
  a.remove();
}

async function copyPrompt(): Promise<void> {
  const text = promptForCopy(current.value?.prompt);
  if (!text) {
    notify('warning', '这张图没有提示词记录');
    return;
  }
  await copyText(text);
  notify('success', '提示词已复制');
}

async function copySeed(): Promise<void> {
  if (current.value?.seed == null) {
    notify('warning', '这张图没有记录种子');
    return;
  }
  await copyText(String(current.value.seed));
  notify('success', '种子已复制');
}

async function fav(): Promise<void> {
  if (current.value) await toggleFavorite(current.value.id);
}

async function jump(): Promise<void> {
  if (!(await jumpToFloor(current.value?.floor))) notify('info', '这张图不在当前聊天里');
}

async function remove(): Promise<void> {
  if (!current.value) return;
  if (!confirming.value) {
    confirming.value = true;
    return;
  }
  const ok = await removeItem(current.value);
  if (!ok) {
    notify('error', album.error || '删除失败');
    return;
  }
  notify('success', '已删除这张图');
  confirming.value = false;
  if (!props.items.length) emit('close');
  else if (index.value >= props.items.length) index.value = props.items.length - 1;
}

async function regenerate(): Promise<void> {
  const item = current.value;
  if (!item || regenerating.value) return;
  const api = (hostWindow as any).STBaiBaiImage;
  if (!api || typeof api.generate !== 'function') {
    regenError.value = '未检测到柏宝绘插件，无法重生成';
    notify('warning', regenError.value);
    return;
  }
  const p = parsePrompt(item.prompt);
  if (!p.main) {
    regenError.value = '这张图没有可用的提示词';
    notify('warning', regenError.value);
    return;
  }
  regenerating.value = true;
  regenError.value = '';
  try {
    await api.generate({
      prompt: p.main,
      nl: p.nl || undefined,
      seed: item.seed ?? undefined,
      character: item.character,
      save: true,
    });
    notify('success', '重生成完成');
    await refreshAlbum(true);
  } catch (e: any) {
    regenError.value = e?.message || String(e);
    notify('error', `重生成失败：${regenError.value}`);
  } finally {
    regenerating.value = false;
  }
}

/* —— chrome 自动隐藏（只在「隐藏」模式） —— */
let chromeTimer: ReturnType<typeof setTimeout> | null = null;

function armChromeTimer(): void {
  if (chromeTimer) clearTimeout(chromeTimer);
  if (mode.value !== 'hidden' || infoOpen.value) return;
  chromeTimer = setTimeout(() => {
    chromeTimer = null;
    chromeVisible.value = false;
  }, 3400);
}

function showChrome(): void {
  chromeVisible.value = true;
  if (mode.value === 'hidden') armChromeTimer();
}

function onActivity(): void {
  if (!chromeVisible.value) chromeVisible.value = true;
  if (mode.value === 'hidden') armChromeTimer();
}

let lastTap = 0;
let suppressClick = false;
function onStageClick(): void {
  if (suppressClick) {
    suppressClick = false;
    return;
  }
  const now = Date.now();
  if (now - lastTap < 280) {
    zoomed.value = !zoomed.value;
    lastTap = 0;
    return;
  }
  lastTap = now;
  if (!chromeVisible.value) showChrome();
}

/* —— 手势 —— */
let startX = 0;
let startY = 0;
let pointerId = -1;
let captureEl: HTMLElement | null = null;
let lastX = 0;
let lastTime = 0;
let velocity = 0;

function onPointerDown(e: PointerEvent): void {
  if (zoomed.value || settling.value) return;
  if ((e.target as HTMLElement).closest('button, .bba-lb-drawer, .bba-lb-bar, .bba-lb-dock')) return;
  stageWidth = stageEl.value?.clientWidth || 320;
  startX = e.clientX;
  startY = e.clientY;
  lastX = e.clientX;
  lastTime = performance.now();
  velocity = 0;
  pointerId = e.pointerId;
  captureEl = e.currentTarget as HTMLElement;
  dragging.value = true;
  dragX.value = 0;
  try {
    captureEl.setPointerCapture?.(e.pointerId);
  } catch {
    /* ignore */
  }
}

function onPointerMove(e: PointerEvent): void {
  if (!dragging.value) return;
  const dx = e.clientX - startX;
  const dy = e.clientY - startY;
  if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 24) {
    dragging.value = false;
    snapBack();
    return;
  }
  const now = performance.now();
  const dt = now - lastTime;
  if (dt > 0) velocity = (e.clientX - lastX) / dt;
  lastX = e.clientX;
  lastTime = now;

  const atStart = index.value === 0;
  const atEnd = index.value === props.items.length - 1;
  let offset = dx;
  if ((offset > 0 && atStart) || (offset < 0 && atEnd)) offset *= 0.26;
  dragX.value = offset;
  if (!chromeVisible.value) showChrome();
}

function onPointerUp(): void {
  if (!dragging.value) return;
  dragging.value = false;
  const dx = dragX.value;
  if (pointerId >= 0) {
    try {
      captureEl?.releasePointerCapture?.(pointerId);
    } catch {
      /* ignore */
    }
    captureEl = null;
    pointerId = -1;
  }
  const threshold = Math.min(90, stageWidth * 0.18);
  const flick = Math.abs(velocity) > 0.38;
  if (Math.abs(dx) > threshold || flick) {
    suppressClick = true;
    setTimeout(() => {
      suppressClick = false;
    }, 360);
    page(dx < 0 ? 1 : -1);
  } else {
    snapBack();
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    if (infoOpen.value && mode.value !== 'panel') {
      infoOpen.value = false;
      return;
    }
    emit('close');
  } else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'ArrowRight') go(1);
  else if (e.key === 'i' || e.key === 'I') infoOpen.value = !infoOpen.value;
}

onMounted(() => {
  hostWindow.addEventListener('keydown', onKey);
  if (mode.value === 'hidden') armChromeTimer();
});

onBeforeUnmount(() => {
  hostWindow.removeEventListener('keydown', onKey);
  if (chromeTimer) clearTimeout(chromeTimer);
});
</script>

<template>
  <div
    v-if="current"
    class="bba-lb"
    :class="[`is-${mode}`, { 'is-zoomed': zoomed, 'is-dragging': dragging, 'is-chrome-hidden': !chromeVisible }]"
    @pointermove="onActivity"
  >
    <div class="bba-lb-aurora" :style="{ backgroundImage: `url(${current.src})` }" />

    <header class="bba-lb-bar">
      <button class="bba-lb-icon" type="button" aria-label="关闭" @click="emit('close')">
        <Icon name="close" :size="20" />
      </button>
      <div class="bba-lb-heading">
        <span class="bba-lb-char">{{ current.character }}</span>
        <span class="bba-lb-num">{{ counter }}</span>
      </div>
      <div class="bba-lb-bar-actions">
        <button class="bba-lb-icon" :class="{ 'is-on': infoOpen }" type="button" aria-label="提示词与参数" title="提示词与参数（I）" @click="infoOpen = !infoOpen">
          <Icon name="info" :size="19" />
        </button>
        <button class="bba-lb-icon is-fav" :class="{ 'is-on': isFavorite(current.id) }" type="button" aria-label="收藏" @click="fav">
          <Icon name="heart" :size="19" />
        </button>
        <button class="bba-lb-icon" type="button" aria-label="下载" @click="download">
          <Icon name="download" :size="19" />
        </button>
      </div>
    </header>

    <div
      ref="stageEl"
      class="bba-lb-stage"
      @click="onStageClick"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <button v-if="index > 0" class="bba-lb-arrow is-left" type="button" aria-label="上一张" @click.stop="go(-1)">
        <Icon name="chevronLeft" :size="22" />
      </button>

      <div class="bba-lb-track" :class="{ 'is-dragging': dragging }" :style="trackStyle">
        <div v-for="slide in slides" :key="slide.key" class="bba-lb-slide">
          <img
            v-if="slide.item"
            class="bba-lb-img"
            :src="slide.item.src"
            :alt="slide.item.character"
            loading="eager"
            decoding="async"
            :fetchpriority="slide.offset === 0 ? 'high' : 'auto'"
            draggable="false"
          />
        </div>
      </div>

      <button v-if="index < items.length - 1" class="bba-lb-arrow is-right" type="button" aria-label="下一张" @click.stop="go(1)">
        <Icon name="chevronRight" :size="22" />
      </button>
    </div>

    <!-- 精简模式：只留一个很小的悬浮条 -->
    <footer v-if="mode === 'compact'" class="bba-lb-dock">
      <button class="bba-dock-btn" type="button" title="提示词与参数（I）" @click="infoOpen = true">
        <Icon name="info" :size="15" />
        <span>提示词</span>
      </button>
      <span class="bba-dock-dot" />
      <span class="bba-dock-counter">{{ counter }}</span>
      <span class="bba-dock-dot" />
      <button class="bba-dock-btn is-icon" type="button" :aria-label="isFavorite(current.id) ? '取消收藏' : '收藏'" @click="fav">
        <Icon name="heart" :size="15" />
      </button>
      <button class="bba-dock-btn is-icon" type="button" aria-label="下载" @click="download">
        <Icon name="download" :size="15" />
      </button>
    </footer>

    <!-- 隐藏模式：底部只有一条极淡的翻页提示 -->
    <div v-if="mode === 'hidden'" class="bba-lb-pager">
      <button type="button" aria-label="上一张" :disabled="index === 0" @click.stop="go(-1)">‹</button>
      <span>{{ counter }}</span>
      <button type="button" aria-label="下一张" :disabled="index === items.length - 1" @click.stop="go(1)">›</button>
    </div>

    <Transition name="bba-fade">
      <div v-if="infoOpen && mode !== 'panel'" class="bba-lb-drawer-scrim" @click="infoOpen = false" />
    </Transition>

    <Transition name="bba-drawer">
      <aside v-if="infoOpen" class="bba-lb-drawer" @click.stop>
        <div class="bba-lb-grab"><span /></div>
        <header class="bba-lb-drawer-head">
          <div>
            <h2>{{ current.character }}</h2>
            <p>{{ formatDate(current.createdAt) }} {{ formatClock(current.createdAt) }}</p>
          </div>
          <div class="bba-lb-drawer-tools">
            <button v-if="current.floor != null && current.chatId" class="bba-chip-btn" type="button" @click="jump">
              <Icon name="jump" :size="13" /> 去楼层
            </button>
            <button class="bba-lb-icon is-small" type="button" aria-label="关闭信息" @click="infoOpen = false">
              <Icon name="close" :size="16" />
            </button>
          </div>
        </header>

        <div class="bba-lb-drawer-body">
          <div v-if="parsed.main || parsed.nl" class="bba-lb-prompt" :class="{ 'is-expanded': expanded }">
            <div class="bba-lb-label">
              提示词
              <button v-if="(parsed.main + parsed.nl).length > 140" class="bba-lb-more" type="button" @click="expanded = !expanded">
                {{ expanded ? '收起' : '展开' }}
              </button>
            </div>
            <p v-if="parsed.main" class="bba-lb-main">{{ parsed.main }}</p>
            <p v-if="parsed.nl" class="bba-lb-nl">{{ parsed.nl }}</p>
          </div>
          <p v-else-if="metaLoading" class="bba-lb-noprompt">正在读取提示词…</p>
          <p v-else class="bba-lb-noprompt">这张图没有留下提示词记录</p>

          <div class="bba-lb-actions">
            <button type="button" class="bba-act" @click="copyPrompt"><Icon name="copy" :size="16" /><span>复制提示词</span></button>
            <button type="button" class="bba-act" :disabled="current.seed == null" @click="copySeed">
              <Icon name="check" :size="16" /><span>复制种子</span>
            </button>
            <button type="button" class="bba-act" :disabled="regenerating" @click="regenerate">
              <Icon name="sparkles" :size="16" /><span>{{ regenerating ? '生成中…' : '重生成' }}</span>
            </button>
            <button type="button" class="bba-act is-danger" :class="{ 'is-confirm': confirming }" @click="remove">
              <Icon name="trash" :size="16" /><span>{{ confirming ? '确认删除' : '删除' }}</span>
            </button>
          </div>

          <p v-if="confirming" class="bba-lb-warn">删除会同时移除磁盘文件，柏宝绘里这张图也会失效。</p>
          <p v-if="regenError" class="bba-lb-error">{{ regenError }}</p>

          <div v-if="metaRows.length" class="bba-lb-meta">
            <div v-for="row in metaRows" :key="row.label" class="bba-lb-row">
              <span class="bba-lb-key">{{ row.label }}</span>
              <span class="bba-lb-val" :title="row.value">{{ row.value }}</span>
            </div>
          </div>
        </div>
      </aside>
    </Transition>
  </div>
</template>

<style scoped>
.bba-lb {
  position: fixed;
  inset: 0;
  z-index: 100002;
  display: flex;
  flex-direction: column;
  color: var(--bba-lb-text);
  background: var(--bba-lb-bg);
  animation: bba-lb-in 0.3s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
  touch-action: pan-y;
  overflow: hidden;
}
@keyframes bba-lb-in {
  from {
    opacity: 0;
  }
}
.bba-lb-aurora {
  position: absolute;
  inset: -15%;
  background-size: cover;
  background-position: center;
  filter: blur(90px) saturate(1.3);
  opacity: 0.2;
  transform: scale(1.15);
  pointer-events: none;
  transition: background-image 0.5s ease;
}
.bba-root[data-mode='light'] .bba-lb-aurora {
  opacity: 0.12;
}
.bba-lb::after {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at 50% 40%, transparent 32%, rgba(0, 0, 0, 0.5) 100%);
  pointer-events: none;
  opacity: 0.7;
}
.bba-lb-bar {
  position: relative;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: max(12px, env(safe-area-inset-top)) 18px 12px;
  background: linear-gradient(to bottom, rgba(var(--bba-lb-ink-rgb), 0.08), transparent);
  transition: opacity 0.3s ease;
}
.bba-lb-icon {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: var(--bba-lb-text);
  background: rgba(var(--bba-lb-ink-rgb), 0.08);
  backdrop-filter: blur(12px);
  cursor: pointer;
  transition: background 0.2s ease, transform 0.2s ease;
}
.bba-lb-icon:hover {
  background: rgba(var(--bba-lb-ink-rgb), 0.16);
}
.bba-lb-icon:active {
  transform: scale(0.94);
}
.bba-lb-icon.is-on {
  color: var(--bba-accent);
}
.bba-lb-icon.is-fav.is-on :deep(path) {
  fill: currentColor;
}
.bba-lb-icon.is-on :deep(path) {
  stroke: currentColor;
}
.bba-lb-icon.is-small {
  width: 32px;
  height: 32px;
}
.bba-lb-heading {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.bba-lb-char {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-lb-num {
  font-size: 10.5px;
  color: rgba(var(--bba-lb-ink-rgb), 0.46);
  letter-spacing: 0.1em;
}
.bba-lb-bar-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
}
.bba-lb-stage {
  position: relative;
  z-index: 2;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  /*
   * 必须是 flex-start，不能 center：轨道宽 300%，居中会让它整体左移一屏，
   * 再叠加下面 translate3d(-33.3333%) 就变成「永远显示下一张」——
   * 计数是 index+1，于是出现「显示第 1 张、实际是第 2 张」。
   */
  justify-content: flex-start;
  padding: 8px 76px 26px;
  user-select: none;
}
.bba-lb.is-compact .bba-lb-stage {
  padding-bottom: 96px;
}
.bba-lb-track {
  flex: 0 0 300%;
  width: 300%;
  height: 100%;
  display: flex;
  align-items: stretch;
  transition: transform 0.32s cubic-bezier(0.32, 0.72, 0, 1);
  will-change: transform;
}
.bba-lb-track.is-dragging {
  transition: none;
}
.bba-lb-slide {
  flex: 0 0 33.3333%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 2px;
}
.bba-lb-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: calc(var(--bba-radius-card) - 2px);
  box-shadow: 0 30px 80px -24px rgba(0, 0, 0, 0.75);
  -webkit-user-drag: none;
  user-select: none;
  transform-origin: center center;
  transition: transform 0.3s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.is-zoomed .bba-lb-img {
  transform: scale(1.9);
  cursor: zoom-out;
}
.bba-lb-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(var(--bba-lb-ink-rgb), 0.08);
  border-radius: 50%;
  color: var(--bba-lb-text);
  background: rgba(var(--bba-lb-ink-rgb), 0.07);
  backdrop-filter: blur(12px);
  cursor: pointer;
  z-index: 3;
  opacity: 0;
  transition: opacity 0.25s ease, background 0.2s ease, transform 0.25s ease;
}
.bba-lb-stage:hover .bba-lb-arrow {
  opacity: 1;
}
.bba-lb-arrow:hover {
  background: rgba(var(--bba-lb-ink-rgb), 0.16);
}
.bba-lb-arrow:active {
  transform: translateY(-50%) scale(0.94);
}
.bba-lb-arrow.is-left {
  left: 18px;
}
.bba-lb-arrow.is-right {
  right: 18px;
}
.bba-lb-dock {
  position: absolute;
  left: 50%;
  bottom: max(22px, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 44px;
  padding: 0 8px;
  border-radius: 22px;
  background: color-mix(in srgb, var(--bba-lb-panel) 78%, transparent);
  border: 1px solid rgba(var(--bba-lb-ink-rgb), 0.1);
  box-shadow: 0 16px 40px -16px rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(20px) saturate(1.2);
  -webkit-backdrop-filter: blur(20px) saturate(1.2);
  transition: opacity 0.3s ease, transform 0.3s var(--bba-ease);
}
.bba-dock-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 11px;
  border: 0;
  border-radius: 17px;
  background: none;
  color: rgba(var(--bba-lb-ink-rgb), 0.8);
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.2s ease;
}
.bba-dock-btn:hover {
  background: rgba(var(--bba-lb-ink-rgb), 0.1);
}
.bba-dock-btn.is-icon {
  width: 34px;
  padding: 0;
  justify-content: center;
}
.bba-dock-dot {
  width: 1px;
  height: 16px;
  background: rgba(var(--bba-lb-ink-rgb), 0.1);
}
.bba-dock-counter {
  padding: 0 8px;
  font-size: 10.5px;
  letter-spacing: 0.1em;
  color: rgba(var(--bba-lb-ink-rgb), 0.4);
  font-variant-numeric: tabular-nums;
}
.bba-lb-pager {
  position: absolute;
  left: 50%;
  bottom: max(20px, env(safe-area-inset-bottom));
  transform: translateX(-50%);
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 12px;
  border-radius: 14px;
  color: rgba(var(--bba-lb-ink-rgb), 0.42);
  font-size: 11px;
  letter-spacing: 0.1em;
  background: color-mix(in srgb, var(--bba-lb-panel) 42%, transparent);
  backdrop-filter: blur(10px);
  transition: opacity 0.3s ease;
}
.bba-lb-pager button {
  border: 0;
  background: none;
  color: rgba(var(--bba-lb-ink-rgb), 0.65);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 0 4px;
}
.bba-lb-pager button:disabled {
  opacity: 0.25;
  cursor: default;
}
.is-chrome-hidden .bba-lb-bar,
.is-chrome-hidden .bba-lb-pager,
.is-chrome-hidden .bba-lb-arrow {
  opacity: 0;
  pointer-events: none;
}
.bba-lb-drawer-scrim {
  position: absolute;
  inset: 0;
  z-index: 7;
  background: rgba(0, 0, 0, 0.18);
}
.bba-lb-drawer {
  position: absolute;
  z-index: 8;
  display: flex;
  flex-direction: column;
  color: var(--bba-lb-text);
  background: color-mix(in srgb, var(--bba-lb-panel) 94%, transparent);
  border: 1px solid rgba(var(--bba-lb-ink-rgb), 0.1);
  box-shadow: 0 40px 100px -30px rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(28px) saturate(1.2);
  -webkit-backdrop-filter: blur(28px) saturate(1.2);
  overflow: hidden;
}
@media (min-width: 900px) {
  .bba-lb-drawer {
    top: 16px;
    right: 16px;
    bottom: 16px;
    width: 392px;
    border-radius: 18px;
  }
}
@media (max-width: 899px) {
  .bba-lb-drawer {
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 74vh;
    border-radius: 20px 20px 0 0;
    border-bottom: 0;
  }
  .bba-lb-grab {
    display: flex;
    justify-content: center;
    padding: 9px 0 3px;
    flex: none;
  }
  .bba-lb-grab span {
    width: 34px;
    height: 4px;
    border-radius: 3px;
    background: rgba(var(--bba-lb-ink-rgb), 0.22);
  }
}
.bba-lb-drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 12px;
  flex: none;
}
.bba-lb-drawer-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  letter-spacing: 0.01em;
}
.bba-lb-drawer-head p {
  margin: 3px 0 0;
  font-size: 11px;
  color: rgba(var(--bba-lb-ink-rgb), 0.46);
}
.bba-lb-drawer-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.bba-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: 1px solid rgba(var(--bba-lb-ink-rgb), 0.14);
  border-radius: 20px;
  background: rgba(var(--bba-lb-ink-rgb), 0.06);
  color: rgba(var(--bba-lb-ink-rgb), 0.86);
  font-size: 11px;
  cursor: pointer;
}
.bba-lb-drawer-body {
  flex: 1;
  overflow: auto;
  padding: 2px 18px max(20px, env(safe-area-inset-bottom));
  scrollbar-width: thin;
  scrollbar-color: rgba(var(--bba-lb-ink-rgb), 0.18) transparent;
}
.bba-lb-prompt {
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(var(--bba-lb-ink-rgb), 0.055);
  border: 1px solid rgba(var(--bba-lb-ink-rgb), 0.06);
}
.bba-lb-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  letter-spacing: 0.14em;
  color: rgba(var(--bba-lb-ink-rgb), 0.4);
  margin-bottom: 7px;
}
.bba-lb-more {
  border: 0;
  background: none;
  color: var(--bba-accent);
  font-size: 10.5px;
  cursor: pointer;
  padding: 0;
}
.bba-lb-main {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.65;
  color: rgba(var(--bba-lb-ink-rgb), 0.82);
  max-height: 5.2em;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}
.is-expanded .bba-lb-main {
  max-height: none;
  display: block;
  -webkit-line-clamp: unset;
}
.bba-lb-nl {
  margin: 8px 0 0;
  padding-top: 8px;
  border-top: 1px dashed rgba(var(--bba-lb-ink-rgb), 0.1);
  font-size: 12px;
  line-height: 1.7;
  color: rgba(var(--bba-lb-ink-rgb), 0.58);
  max-height: 4.4em;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.is-expanded .bba-lb-nl {
  max-height: none;
  display: block;
  -webkit-line-clamp: unset;
}
.bba-lb-noprompt {
  margin: 0;
  font-size: 12px;
  color: rgba(var(--bba-lb-ink-rgb), 0.34);
}
.bba-lb-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.bba-act {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid rgba(var(--bba-lb-ink-rgb), 0.1);
  border-radius: 12px;
  background: rgba(var(--bba-lb-ink-rgb), 0.05);
  color: rgba(var(--bba-lb-ink-rgb), 0.84);
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}
.bba-act:hover:not(:disabled) {
  background: rgba(var(--bba-lb-ink-rgb), 0.1);
}
.bba-act:disabled {
  opacity: 0.35;
  cursor: default;
}
.bba-act.is-danger:hover {
  color: #ff8f87;
  border-color: rgba(255, 120, 110, 0.4);
  background: rgba(255, 90, 80, 0.1);
}
.bba-act.is-confirm {
  color: #fff;
  background: #c94a42;
  border-color: #c94a42;
}
.bba-lb-warn {
  margin: 8px 0 0;
  font-size: 10.5px;
  line-height: 1.6;
  color: #e08a5f;
}
.bba-lb-error {
  margin: 8px 0 0;
  font-size: 11px;
  color: #ff9a92;
}
.bba-lb-meta {
  margin-top: 14px;
  display: grid;
  gap: 2px;
}
.bba-lb-row {
  display: flex;
  gap: 12px;
  padding: 6px 2px;
  font-size: 11.5px;
  border-bottom: 1px solid rgba(var(--bba-lb-ink-rgb), 0.055);
}
.bba-lb-key {
  flex: 0 0 52px;
  color: rgba(var(--bba-lb-ink-rgb), 0.36);
}
.bba-lb-val {
  color: rgba(var(--bba-lb-ink-rgb), 0.72);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bba-drawer-enter-active,
.bba-drawer-leave-active {
  transition: opacity 0.24s ease, transform 0.34s var(--bba-ease);
}
.bba-drawer-enter-from,
.bba-drawer-leave-to {
  opacity: 0;
  transform: translateX(22px);
}
.bba-fade-enter-active,
.bba-fade-leave-active {
  transition: opacity 0.24s ease;
}
.bba-fade-enter-from,
.bba-fade-leave-to {
  opacity: 0;
}
@media (max-width: 899px) {
  .bba-lb-bar {
    padding: max(12px, env(safe-area-inset-top)) 14px 10px;
  }
  .bba-lb-stage {
    padding: 6px 10px 108px;
  }
  .bba-lb-arrow {
    display: none;
  }
  .bba-lb-drawer-enter-from,
  .bba-lb-drawer-leave-to {
    transform: translateY(28px);
  }
  .bba-lb-dock {
    gap: 2px;
  }
  .bba-dock-btn span {
    display: none;
  }
  .bba-dock-btn {
    padding: 0 10px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .bba-lb,
  .bba-lb-img,
  .bba-lb-dock,
  .bba-lb-bar {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
</style>
