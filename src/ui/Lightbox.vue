<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { copyText, hostDocument, hostWindow, notify } from '@/core/env';
import { deleteUserImage } from '@/core/images';
import { parsePrompt, promptForCopy } from '@/core/prompt';
import {
  album,
  indexOfItem,
  isFavorite,
  jumpToFloor,
  refreshAlbum,
  removeItem,
  toggleFavorite,
} from '@/state/album';
import type { AlbumItem } from '@/state/album';
import { formatDate, formatClock, formatSize } from './format';
import Icon from './Icon.vue';

const props = defineProps<{ items: AlbumItem[]; startIndex: number }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'index', value: number): void }>();

const index = ref(props.startIndex);
const current = computed<AlbumItem | undefined>(() => props.items[index.value]);
const parsed = computed(() => parsePrompt(current.value?.prompt));
const loaded = ref(false);
const zoomed = ref(false);
const expanded = ref(false);
const confirming = ref(false);
const regenerating = ref(false);
const regenError = ref('');
const dragging = ref(false);
const dragX = ref(0);
const dragStartX = ref(0);
const dragStartY = ref(0);
const sheetOpen = ref(false);

watch(
  () => props.startIndex,
  (v) => (index.value = v),
);

watch(
  () => current.value?.id,
  () => {
    loaded.value = false;
    zoomed.value = false;
    expanded.value = false;
    confirming.value = false;
    dragX.value = 0;
    regenError.value = '';
  },
);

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
  if (item.floor != null && item.chatId) rows.push({ label: '楼层', value: `第 ${item.floor + 1} 楼` });
  return rows;
});

const ext = computed(() => {
  const m = /\.([a-z0-9]+)$/i.exec(current.value?.file || '');
  return m ? m[1].toLowerCase() : 'png';
});

function go(delta: number): void {
  const next = index.value + delta;
  if (next < 0 || next >= props.items.length) return;
  index.value = next;
  emit('index', next);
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

function jump(): void {
  if (!jumpToFloor(current.value?.floor)) notify('info', '这张图不在当前聊天里');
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

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
  else if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'ArrowRight') go(1);
}

function onPointerDown(e: PointerEvent): void {
  if ((e.target as HTMLElement).closest('.bba-lb-info, .bba-lb-bar, .bba-lb-actions, button')) return;
  dragStartX.value = e.clientX;
  dragStartY.value = e.clientY;
  dragging.value = true;
  dragX.value = 0;
}

function onPointerMove(e: PointerEvent): void {
  if (!dragging.value) return;
  const dx = e.clientX - dragStartX.value;
  const dy = e.clientY - dragStartY.value;
  if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 20) {
    dragging.value = false;
    dragX.value = 0;
    return;
  }
  dragX.value = dx;
}

function onPointerUp(): void {
  if (!dragging.value) return;
  dragging.value = false;
  const dx = dragX.value;
  dragX.value = 0;
  if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
}

onMounted(() => {
  hostWindow.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  hostWindow.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div
    v-if="current"
    class="bba-lb"
    :class="{ 'is-zoomed': zoomed, 'is-dragging': dragging }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <div class="bba-lb-glow" :style="{ backgroundImage: `url(${current.src})` }" />

    <header class="bba-lb-bar">
      <button class="bba-lb-icon" type="button" aria-label="关闭" @click="emit('close')">
        <Icon name="close" :size="20" />
      </button>
      <div class="bba-lb-count">
        <span class="bba-lb-char">{{ current.character }}</span>
        <span class="bba-lb-num">{{ index + 1 }} / {{ items.length }}</span>
      </div>
      <div class="bba-lb-bar-actions">
        <button class="bba-lb-icon" :class="{ 'is-on': isFavorite(current.id) }" type="button" aria-label="收藏" @click="fav">
          <Icon name="heart" :size="19" />
        </button>
        <button class="bba-lb-icon" type="button" aria-label="下载" @click="download">
          <Icon name="download" :size="19" />
        </button>
      </div>
    </header>

    <div class="bba-lb-stage" @dblclick="zoomed = !zoomed">
      <button v-if="index > 0" class="bba-lb-arrow is-left" type="button" aria-label="上一张" @click="go(-1)">
        <Icon name="chevronLeft" :size="22" />
      </button>
      <div class="bba-lb-frame" :style="{ transform: `translateX(${dragX}px)` }">
        <img
          class="bba-lb-img"
          :class="{ 'is-loaded': loaded }"
          :src="current.src"
          :alt="current.character"
          decoding="async"
          @load="loaded = true"
        />
        <div class="bba-lb-loader" :class="{ 'is-hidden': loaded }"><span /></div>
      </div>
      <button v-if="index < items.length - 1" class="bba-lb-arrow is-right" type="button" aria-label="下一张" @click="go(1)">
        <Icon name="chevronRight" :size="22" />
      </button>
      <div class="bba-lb-tip">双击放大 · 左右滑动切换</div>
    </div>

    <button class="bba-lb-sheet-handle" type="button" aria-label="展开信息" @click="sheetOpen = !sheetOpen">
      <span />
    </button>

    <aside class="bba-lb-info" :class="{ 'is-open': sheetOpen }">
      <button class="bba-lb-grab" type="button" aria-label="展开信息" @click="sheetOpen = !sheetOpen"><span /></button>
      <div class="bba-lb-info-head">
        <div>
          <h2 class="bba-lb-title">{{ current.character }}</h2>
          <p class="bba-lb-sub">{{ formatDate(current.createdAt) }} {{ formatClock(current.createdAt) }}</p>
        </div>
        <button v-if="current.floor != null && current.chatId" class="bba-chip-btn" type="button" @click="jump">
          <Icon name="jump" :size="13" /> 去楼层
        </button>
      </div>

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

      <p v-if="regenError" class="bba-lb-error">{{ regenError }}</p>

      <div v-if="metaRows.length" class="bba-lb-meta">
        <div v-for="row in metaRows" :key="row.label" class="bba-lb-row">
          <span class="bba-lb-key">{{ row.label }}</span>
          <span class="bba-lb-val" :title="row.value">{{ row.value }}</span>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
.bba-lb {
  position: fixed;
  inset: 0;
  z-index: 100002;
  display: flex;
  flex-direction: column;
  color: #f6f4f1;
  background: #08080b;
  animation: bba-lb-in 0.32s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
  touch-action: pan-y;
  overflow: hidden;
}
@keyframes bba-lb-in {
  from {
    opacity: 0;
  }
}
.bba-lb-glow {
  position: absolute;
  inset: -20%;
  background-size: cover;
  background-position: center;
  filter: blur(80px) saturate(1.4);
  opacity: 0.22;
  transform: scale(1.2);
  pointer-events: none;
}
.bba-lb::after {
  content: '';
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at 50% 40%, transparent 30%, rgba(0, 0, 0, 0.55) 100%);
  pointer-events: none;
}
.bba-lb-bar {
  position: relative;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: max(12px, env(safe-area-inset-top)) 18px 12px;
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0.6), transparent);
}
.bba-lb-icon {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: #f6f4f1;
  background: rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(12px);
  cursor: pointer;
  transition: background 0.2s ease, transform 0.2s ease;
}
.bba-lb-icon:hover {
  background: rgba(255, 255, 255, 0.16);
}
.bba-lb-icon:active {
  transform: scale(0.94);
}
.bba-lb-icon.is-on {
  color: #ff8f87;
}
.bba-lb-icon.is-on :deep(path) {
  fill: currentColor;
}
.bba-lb-count {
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
  font-size: 11px;
  color: rgba(255, 255, 255, 0.5);
  letter-spacing: 0.08em;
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
  justify-content: center;
  padding: 4px 12px 0;
  user-select: none;
}
.bba-lb-frame {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.28s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.is-dragging .bba-lb-frame {
  transition: none;
}
.bba-lb-img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: 8px;
  opacity: 0;
  transition: opacity 0.35s ease, transform 0.4s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
  box-shadow: 0 30px 80px -20px rgba(0, 0, 0, 0.8);
}
.bba-lb-img.is-loaded {
  opacity: 1;
}
.is-zoomed .bba-lb-img {
  transform: scale(1.9);
  cursor: zoom-out;
}
.bba-lb-loader {
  position: absolute;
  width: 30px;
  height: 30px;
  opacity: 1;
  transition: opacity 0.3s ease;
}
.bba-lb-loader.is-hidden {
  opacity: 0;
}
.bba-lb-loader span {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.15);
  border-top-color: rgba(255, 255, 255, 0.8);
  animation: bba-spin 0.8s linear infinite;
}
@keyframes bba-spin {
  to {
    transform: rotate(360deg);
  }
}
.bba-lb-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(10px);
  cursor: pointer;
  z-index: 3;
  transition: background 0.2s ease;
}
.bba-lb-arrow:hover {
  background: rgba(255, 255, 255, 0.18);
}
.bba-lb-arrow.is-left {
  left: 18px;
}
.bba-lb-arrow.is-right {
  right: 18px;
}
.bba-lb-tip {
  position: absolute;
  bottom: 10px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 10.5px;
  letter-spacing: 0.1em;
  color: rgba(255, 255, 255, 0.3);
  pointer-events: none;
  opacity: 0;
  animation: bba-tip 4s ease 1.2s both;
}
@keyframes bba-tip {
  0%,
  100% {
    opacity: 0;
  }
  15%,
  75% {
    opacity: 1;
  }
}
.bba-lb-sheet-handle {
  display: none;
}
.bba-lb-grab {
  display: none;
}
.bba-lb-info {
  position: relative;
  z-index: 4;
  flex: 0 0 auto;
  max-height: 42vh;
  overflow: auto;
  padding: 14px 20px max(18px, env(safe-area-inset-bottom));
  background: rgba(16, 16, 21, 0.86);
  backdrop-filter: blur(26px) saturate(1.2);
  -webkit-backdrop-filter: blur(26px) saturate(1.2);
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.bba-lb-info-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.bba-lb-title {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: 0.01em;
}
.bba-lb-sub {
  margin: 3px 0 0;
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.46);
}
.bba-chip-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 11px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.06);
  color: rgba(255, 255, 255, 0.86);
  font-size: 11px;
  cursor: pointer;
}
.bba-lb-prompt {
  position: relative;
  padding: 12px 14px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid rgba(255, 255, 255, 0.06);
}
.bba-lb-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  letter-spacing: 0.14em;
  color: rgba(255, 255, 255, 0.4);
  margin-bottom: 7px;
}
.bba-lb-more {
  border: 0;
  background: none;
  color: #ffb08f;
  font-size: 10.5px;
  cursor: pointer;
  padding: 0;
}
.bba-lb-main {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.65;
  color: rgba(255, 255, 255, 0.82);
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
  border-top: 1px dashed rgba(255, 255, 255, 0.09);
  font-size: 12px;
  line-height: 1.7;
  color: rgba(255, 255, 255, 0.58);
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
  color: rgba(255, 255, 255, 0.34);
}
.bba-lb-meta {
  margin-top: 10px;
  display: grid;
  gap: 2px;
}
.bba-lb-row {
  display: flex;
  gap: 12px;
  padding: 5px 2px;
  font-size: 11.5px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.04);
}
.bba-lb-key {
  flex: 0 0 52px;
  color: rgba(255, 255, 255, 0.36);
}
.bba-lb-val {
  color: rgba(255, 255, 255, 0.72);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-lb-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin-top: 14px;
}
.bba-act {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(255, 255, 255, 0.84);
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}
.bba-act:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
}
.bba-act:disabled {
  opacity: 0.35;
  cursor: default;
}
.bba-act.is-danger:hover {
  color: #ff9a92;
  border-color: rgba(255, 120, 110, 0.4);
  background: rgba(255, 90, 80, 0.1);
}
.bba-act.is-confirm {
  color: #fff;
  background: #c94a42;
  border-color: #c94a42;
}
.bba-lb-error {
  margin: 10px 0 0;
  font-size: 11px;
  color: #ff9a92;
}
@media (min-width: 900px) {
  .bba-lb {
    flex-direction: row;
    background: #07070a;
  }
  .bba-lb-bar {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
  }
  .bba-lb-stage {
    padding: 64px 24px 24px;
  }
  .bba-lb-info {
    align-self: flex-start;
    width: 380px;
    max-height: calc(100vh - 96px);
    margin: 64px 16px 16px 0;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 20px;
    background: rgba(18, 18, 24, 0.72);
  }
  .bba-lb-tip {
    bottom: 16px;
  }
}
@media (max-width: 899px) {
  .bba-lb-sheet-handle {
    display: none;
  }
  .bba-lb-grab {
    display: block;
    width: 100%;
    height: 14px;
    margin: -4px 0 6px;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .bba-lb-grab span {
    display: block;
    width: 34px;
    height: 4px;
    margin: 0 auto;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.26);
  }
  .bba-lb-info {
    max-height: 46vh;
    padding-top: 10px;
    transition: max-height 0.32s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
  }
  .bba-lb-info.is-open {
    max-height: 78vh;
  }
  .bba-lb-tip {
    display: none;
  }
  .bba-lb-arrow {
    display: none;
  }
}
</style>
