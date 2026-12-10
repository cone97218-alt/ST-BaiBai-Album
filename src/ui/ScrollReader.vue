<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { imageSrc } from '@/core/cover';
import { copyText, hostWindow } from '@/core/env';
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
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const index = ref(0);
const promptOpen = ref(false);
const promptLoading = ref(false);
const promptText = ref('');
const promptError = ref('');

const page = computed(() => props.pages[index.value] ?? null);
const src = computed(() => (page.value ? imageSrc(page.value.path) : ''));
const progress = computed(() => props.pages.length ? ((index.value + 1) / props.pages.length) * 100 : 0);

function clamp(value: number): number {
  return Math.max(0, Math.min(props.pages.length - 1, value));
}

function go(delta: number): void {
  const next = clamp(index.value + delta);
  if (next !== index.value) index.value = next;
}

function preload(): void {
  for (const offset of [1, 2, -1]) {
    const target = props.pages[index.value + offset];
    if (!target) continue;
    try {
      const img = new hostWindow.Image();
      img.decoding = 'async';
      img.src = imageSrc(target.path);
      img.decode?.().catch(() => {});
    } catch {
      /* ignore */
    }
  }
}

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

let pointerStart: { x: number; y: number } | null = null;

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  pointerStart = { x: event.clientX, y: event.clientY };
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
}

function onPointerUp(event: PointerEvent): void {
  if (!pointerStart) return;
  const dx = event.clientX - pointerStart.x;
  const dy = event.clientY - pointerStart.y;
  pointerStart = null;
  if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
  const forward = settings.scrollRtl ? dx > 0 : dx < 0;
  go(forward ? 1 : -1);
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (promptOpen.value) promptOpen.value = false;
    else emit('close');
    return;
  }
  if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
    event.preventDefault();
    go(settings.scrollRtl ? 1 : -1);
  } else if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
    event.preventDefault();
    go(settings.scrollRtl ? -1 : 1);
  }
}

watch(index, () => {
  promptOpen.value = false;
  promptText.value = '';
  promptError.value = '';
  preload();
});

watch(() => props.startIndex, (value) => {
  index.value = clamp(value || 0);
}, { immediate: true });

onMounted(() => {
  index.value = clamp(props.startIndex || 0);
  preload();
  hostWindow.addEventListener('keydown', onKey);
});

onBeforeUnmount(() => {
  hostWindow.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div
    class="bba-reader"
    :class="{ 'is-pixiv': settings.scrollSkin === 'pixiv' }"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
  >
    <header class="bba-reader-head">
      <button class="bba-reader-btn" type="button" aria-label="返回" @click="emit('close')">
        <Icon name="chevronLeft" :size="18" />
      </button>
      <div class="bba-reader-title">
        <strong>{{ title }}</strong>
        <small>{{ chapterTitle }} · {{ index + 1 }} / {{ pages.length }}</small>
      </div>
      <div class="bba-reader-actions">
        <button class="bba-reader-btn" type="button" :class="{ 'is-on': promptOpen }" aria-label="提示词" @click="togglePrompt">
          <Icon name="info" :size="17" />
        </button>
        <button class="bba-reader-btn" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="18" />
        </button>
      </div>
    </header>

    <div class="bba-reader-stage">
      <button
        class="bba-reader-nav is-left"
        type="button"
        :aria-label="settings.scrollRtl ? '下一页' : '上一页'"
        :disabled="settings.scrollRtl ? index >= pages.length - 1 : index <= 0"
        @click.stop="go(settings.scrollRtl ? 1 : -1)"
      >
        <Icon name="chevronLeft" :size="26" />
      </button>

      <Transition name="bba-page" mode="out-in">
        <img
          v-if="src"
          :key="src"
          class="bba-reader-page"
          :src="src"
          :alt="`${title} ${chapterTitle} 第 ${index + 1} 页`"
          decoding="async"
          draggable="false"
        />
      </Transition>

      <button
        class="bba-reader-nav is-right"
        type="button"
        :aria-label="settings.scrollRtl ? '上一页' : '下一页'"
        :disabled="settings.scrollRtl ? index <= 0 : index >= pages.length - 1"
        @click.stop="go(settings.scrollRtl ? -1 : 1)"
      >
        <Icon name="chevronRight" :size="26" />
      </button>
    </div>

    <footer class="bba-reader-foot">
      <div class="bba-reader-bar"><i :style="{ width: `${progress}%` }" /></div>
      <span>{{ index + 1 }} / {{ pages.length }}</span>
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
  position: fixed;
  inset: 0;
  z-index: 100030;
  display: flex;
  flex-direction: column;
  background: #08080b;
  color: #f4f2ef;
  touch-action: pan-y;
}
.bba-reader-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: max(12px, env(safe-area-inset-top)) 14px 10px;
  background: linear-gradient(to bottom, rgba(8, 8, 11, 0.96), transparent);
  z-index: 3;
}
.bba-reader-title {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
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
  color: rgba(255, 255, 255, 0.45);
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
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.86);
  cursor: pointer;
}
.bba-reader-btn.is-on {
  background: rgba(255, 157, 122, 0.2);
  color: #ffb69c;
}
.bba-reader-btn.is-small {
  width: 28px;
  height: 28px;
  background: rgba(255, 255, 255, 0.07);
}
.bba-reader-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px 6px;
}
.bba-reader-page {
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: 2px;
  box-shadow: 0 20px 60px -20px rgba(0, 0, 0, 0.9);
  user-select: none;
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
  color: rgba(255, 255, 255, 0.5);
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
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 8px 18px max(12px, env(safe-area-inset-bottom));
  font-size: 10px;
  color: rgba(255, 255, 255, 0.36);
  font-variant-numeric: tabular-nums;
}
.bba-reader-bar {
  width: min(420px, 72%);
  height: 2px;
  overflow: hidden;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.12);
}
.bba-reader-bar i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: #ff9d7a;
  transition: width 0.25s ease;
}
/* Pixiv 式阅读：去掉底部进度条，只保留顶部计数，画面更完整 */
.bba-reader.is-pixiv .bba-reader-foot {
  display: none;
}
.bba-reader.is-pixiv .bba-reader-head {
  background: linear-gradient(to bottom, rgba(8, 8, 11, 0.78), transparent);
}
.bba-prompt {
  position: absolute;
  right: 14px;
  bottom: 52px;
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
.bba-page-enter-active,
.bba-page-leave-active {
  transition: opacity 0.16s ease;
}
.bba-page-enter-from,
.bba-page-leave-to {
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
  .bba-reader-page {
    max-height: 100%;
  }
}
</style>
