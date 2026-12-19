<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { currentChatId } from '@/core/env';
import {
  activeWork,
  cancelFloorGeneration,
  chapterDisplayTitle,
  chapterInsertionNumber,
  focusScrollChapter,
  generateScrollChapter,
  getFloorTask,
  loadScrolls,
  scroll,
  scrollFloorTasks,
  setActiveWork,
  workSizeLabel,
} from '@/state/scroll';
import Icon from './Icon.vue';
import SealIcon from './SealIcon.vue';
import { openScroll, promptFloor, ui } from './uiState';

const props = defineProps<{ floor: number }>();

const work = computed(() => activeWork.value);
const nextNumber = computed(() =>
  work.value ? chapterInsertionNumber(work.value, [props.floor]) : 0,
);
const drawnChapters = computed(() =>
  work.value
    ? work.value.chapters
        .filter((chapter) => chapter.floors.includes(props.floor))
        .sort((left, right) => right.createdAt - left.createdAt)
    : [],
);
const drawnLabel = computed(() =>
  work.value
    ? drawnChapters.value.map((chapter) => chapterDisplayTitle(work.value!, chapter)).join('、')
    : '',
);
const availableWorks = computed(() => {
  const chatId = currentChatId();
  return scroll.works
    .filter((item) => !chatId || item.chatId === chatId || item.chatId === 'local')
    .sort((left, right) => right.updatedAt - left.updatedAt);
});

/** 没选作品时，自动接住本聊天最近一本；只有一本时用户就不用多点一次。 */
onMounted(async () => {
  if (!scroll.loaded) await loadScrolls();
  if (work.value && availableWorks.value.some((item) => item.id === work.value!.id)) return;
  const first = availableWorks.value[0];
  if (first) setActiveWork(first.id);
  else setActiveWork('');
});

const floorTask = computed(() => getFloorTask(props.floor));
const floorRunning = computed(() => Boolean(floorTask.value?.running));
const floorStage = computed(() => floorTask.value?.stage ?? 'preparing');
const floorError = computed(() => (floorRunning.value ? '' : floorTask.value?.error || ''));
const isTaggingStage = computed(
  () => floorRunning.value && (floorStage.value === 'preparing' || floorStage.value === 'tagging'),
);
const isDrawingStage = computed(
  () => floorRunning.value && (floorStage.value === 'generating' || floorStage.value === 'saving'),
);

const progress = computed(() => {
  const t = floorTask.value;
  if (!t || !t.pages) return 0;
  return Math.min(100, (t.page / t.pages) * 100);
});

const otherRunningTasks = computed(() => {
  const chatKey = currentChatId().trim().replace(/\.jsonl$/i, '') || 'local';
  return Object.values(scrollFloorTasks)
    .filter((t) => t.running && t.floor !== props.floor && (!t.chatId || t.chatId === chatKey))
    .sort((a, b) => b.updatedAt - a.updatedAt);
});

function close(): void {
  ui.floorPrompt = null;
}

function openScrollPanel(): void {
  ui.floorPrompt = null;
  openScroll();
}

function openExisting(mode: 'artist' | 'rewrite' | 'view'): void {
  const chapter = drawnChapters.value[0];
  if (!work.value || !chapter) return;
  focusScrollChapter(
    work.value.id,
    chapter.id,
    mode !== 'view',
    mode === 'view' ? undefined : mode,
  );
  ui.floorPrompt = null;
  openScroll();
}

async function start(): Promise<void> {
  if (!work.value || floorRunning.value || drawnChapters.value.length) return;
  const chapter = await generateScrollChapter(work.value, [props.floor]);
  if (chapter) {
    ui.floorPrompt = null;
  }
}
</script>

<template>
  <div class="bba-floor-prompt" @click.self="close">
    <section class="bba-floor-card" role="dialog" aria-label="画卷">
      <header class="bba-floor-head">
        <span class="bba-floor-seal"><SealIcon :size="20" /></span>
        <div>
          <h2>{{ floorRunning ? '正在画这一话' : '画这一话' }}</h2>
          <p>来源：#{{ floor }}</p>
        </div>
        <button class="bba-floor-x" type="button" aria-label="关闭" @click="close">
          <Icon name="close" :size="16" />
        </button>
      </header>

      <div v-if="!work" class="bba-floor-empty">
        <p>这个聊天档还没有画卷。先建一本，再回来点这一楼。</p>
        <button class="bba-floor-primary" type="button" @click="openScrollPanel">去新建一本画卷</button>
      </div>

      <template v-else>
        <div class="bba-floor-work">
          <div class="bba-floor-cover">
            <img v-if="work.cover" :src="work.cover" alt="" />
            <SealIcon v-else :size="22" />
          </div>
          <div class="bba-floor-meta">
            <h3>{{ work.title }}</h3>
            <p>{{ work.character }} · 第 {{ nextNumber }} 话</p>
            <div class="bba-floor-chips">
              <span>{{ work.recipe.presetName }}</span>
              <span>{{ work.recipe.artistName || '无画师串' }}</span>
              <span>{{ work.recipe.minPages }}{{ work.recipe.maxPages !== work.recipe.minPages ? `-${work.recipe.maxPages}` : '' }} 页</span>
              <span>{{ workSizeLabel(work.recipe) }}</span>
            </div>
          </div>
        </div>

        <p v-if="work.note" class="bba-floor-note">{{ work.note }}</p>

        <div v-if="drawnChapters.length && !floorRunning" class="bba-floor-dupe">
          <div class="bba-floor-dupe-text">
            <span><Icon name="alert" :size="16" /></span>
            <div>
              <strong>#{{ floor }} 已经画过</strong>
              <p>已有：{{ drawnLabel }}。要改这一话，用下面两个入口；不会再新建一话。</p>
            </div>
          </div>
          <div class="bba-floor-dupe-actions">
            <button class="is-primary" type="button" @click="openExisting('artist')">
              <strong>换画师</strong>
              <small>保留提示词，只换画风</small>
            </button>
            <button type="button" @click="openExisting('rewrite')">
              <strong>重写提示词</strong>
              <small>重新写 tag 再画</small>
            </button>
          </div>
        </div>

        <div v-if="floorRunning" class="bba-floor-progress">
          <div class="bba-floor-stages">
            <span class="bba-floor-stage" :class="{ 'is-active': isTaggingStage, 'is-done': isDrawingStage }">
              <b>1</b> 写 tag / 分镜
            </span>
            <span class="bba-floor-stage-sep" />
            <span class="bba-floor-stage" :class="{ 'is-active': isDrawingStage }">
              <b>2</b> NAI 生图
            </span>
          </div>
          <div class="bba-floor-progress-top">
            <span><i />{{ floorTask?.phase || '正在生成…' }}</span>
            <button type="button" @click="cancelFloorGeneration(floor)">取消</button>
          </div>
          <div class="bba-floor-bar" :class="{ 'is-indeterminate': isTaggingStage || !floorTask?.pages }">
            <i :style="{ width: isTaggingStage || !floorTask?.pages ? '42%' : `${progress}%` }" />
          </div>
        </div>

        <p v-if="floorError" class="bba-floor-error">{{ floorError }}</p>

        <p class="bba-floor-tip">
          画完的图会进「画卷」，不会出现在相册的图片网格里；可切去其他楼层继续画，不阻塞。
        </p>

        <div class="bba-floor-actions">
          <button v-if="!floorRunning" class="bba-floor-quiet" type="button" @click="openScrollPanel">换作品 / 设置</button>
          <button v-if="floorRunning" class="bba-floor-primary" type="button" @click="close">
            后台继续画
          </button>
          <button
            v-else-if="!drawnChapters.length"
            class="bba-floor-primary"
            type="button"
            @click="start"
          >
            开始画这一话
          </button>
          <button v-else class="bba-floor-primary" type="button" @click="openExisting('view')">
            打开这一话
          </button>
        </div>

        <div v-if="otherRunningTasks.length" class="bba-floor-others">
          <div class="bba-floor-others-head">其他正在画的楼层（{{ otherRunningTasks.length }}）</div>
          <div v-for="task in otherRunningTasks" :key="task.key" class="bba-floor-other">
            <button type="button" class="bba-floor-other-main" @click="promptFloor(task.floor)">
              <b>#{{ task.floor }}</b>
              <span>{{ task.phase || (task.stage === 'tagging' ? '写 tag 中…' : '生图中…') }}</span>
            </button>
            <button
              type="button"
              class="bba-floor-other-cancel"
              @click="cancelFloorGeneration(task.floor, task.chatId)"
            >
              取消
            </button>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.bba-floor-prompt {
  position: fixed;
  inset: 0;
  z-index: 100020;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.46);
}
.bba-floor-card {
  width: min(440px, 100%);
  max-height: 86%;
  overflow: auto;
  border-radius: 20px;
  padding: 18px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
}
.bba-floor-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.bba-floor-seal {
  width: 38px;
  height: 38px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 11px;
  color: var(--bba-accent);
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
}
.bba-floor-head > div {
  flex: 1;
  min-width: 0;
}
.bba-floor-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 20px;
  font-weight: 600;
}
.bba-floor-head p {
  margin: 2px 0 0;
  font-size: 10.5px;
  color: var(--bba-dim);
}
.bba-floor-x {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-text);
  cursor: pointer;
}
.bba-floor-empty {
  padding: 28px 4px 8px;
  text-align: center;
  color: var(--bba-dim);
  font-size: 12px;
}
.bba-floor-empty p {
  margin: 0 0 14px;
}
.bba-floor-work {
  display: flex;
  gap: 12px;
  margin-top: 16px;
}
.bba-floor-cover {
  width: 78px;
  aspect-ratio: 3 / 4;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: rgba(var(--bba-ink-rgb), 0.3);
}
.bba-floor-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.bba-floor-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.bba-floor-meta h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.bba-floor-meta p {
  margin: 2px 0 7px;
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-floor-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.bba-floor-chips span {
  padding: 2px 7px;
  border-radius: 5px;
  background: rgba(var(--bba-ink-rgb), 0.055);
  color: var(--bba-dim);
  font-size: 9px;
}
.bba-floor-note {
  margin: 12px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-dim);
  font-size: 10px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.bba-floor-dupe {
  margin-top: 12px;
  padding: 10px;
  border: 1px solid var(--bba-warn-line);
  border-radius: 10px;
  background: var(--bba-warn-soft);
}
.bba-floor-dupe-text {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.bba-floor-dupe-text > span {
  flex: none;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: var(--bba-warn-soft);
  color: var(--bba-warn-text);
}
.bba-floor-dupe-text strong {
  display: block;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--bba-text);
}
.bba-floor-dupe-text p {
  margin: 2px 0 0;
  color: var(--bba-dim);
  font-size: 10px;
  line-height: 1.55;
}
.bba-floor-dupe-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-top: 9px;
}
.bba-floor-dupe-actions button {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  padding: 7px 9px;
  border: 1px solid var(--bba-warn-line);
  border-radius: 8px;
  background: transparent;
  color: var(--bba-warn-text);
  text-align: left;
  cursor: pointer;
}
.bba-floor-dupe-actions button strong {
  font-size: 12px;
  font-weight: 600;
}
.bba-floor-dupe-actions button small {
  font-size: 9px;
  color: var(--bba-dim);
  line-height: 1.35;
}
.bba-floor-dupe-actions button.is-primary {
  background: var(--bba-warn-soft);
  border-color: var(--bba-warn-line);
}
.bba-floor-error {
  margin: 10px 0 0;
  padding: 8px 10px;
  border: 1px solid rgba(255, 120, 110, 0.3);
  border-radius: 8px;
  background: rgba(255, 120, 110, 0.08);
  color: #ffb0a8;
  font-size: 10px;
  line-height: 1.55;
}
.bba-floor-tip {
  margin: 11px 0 0;
  color: var(--bba-dim);
  font-size: 9.5px;
  line-height: 1.5;
  text-align: center;
}
.bba-floor-progress {
  margin-top: 14px;
  padding: 10px 11px;
  border-radius: 10px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.08);
  background: rgba(var(--bba-ink-rgb), 0.03);
}
.bba-floor-stages {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.bba-floor-stage {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--bba-dim);
  opacity: 0.65;
  transition: color 0.16s, opacity 0.16s;
}
.bba-floor-stage b {
  display: inline-grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  font-size: 9px;
  font-weight: 700;
  background: rgba(var(--bba-ink-rgb), 0.1);
}
.bba-floor-stage.is-active {
  color: var(--bba-accent);
  opacity: 1;
  font-weight: 600;
}
.bba-floor-stage.is-active b {
  background: var(--bba-accent);
  color: #fff;
}
.bba-floor-stage.is-done {
  color: var(--bba-text);
  opacity: 0.9;
}
.bba-floor-stage.is-done b {
  background: rgba(82, 196, 120, 0.25);
  color: #6ee79a;
}
.bba-floor-stage-sep {
  flex: 1;
  height: 1px;
  background: rgba(var(--bba-ink-rgb), 0.12);
}
.bba-floor-progress-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
  color: var(--bba-text);
}
.bba-floor-progress-top span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bba-floor-progress-top i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bba-accent);
  animation: bba-floor-pulse 1s ease-in-out infinite;
}
@keyframes bba-floor-pulse {
  50% { opacity: 0.3; }
}
.bba-floor-progress-top button {
  border: 0;
  background: none;
  color: var(--bba-dim);
  font-size: 10px;
  cursor: pointer;
}
.bba-floor-bar {
  height: 2px;
  margin-top: 7px;
  border-radius: 2px;
  background: rgba(var(--bba-ink-rgb), 0.1);
  overflow: hidden;
}
.bba-floor-bar i {
  display: block;
  height: 100%;
  background: var(--bba-accent);
  transition: width 0.25s ease;
}
.bba-floor-bar.is-indeterminate i {
  animation: bba-floor-slide 1.2s ease-in-out infinite;
}
@keyframes bba-floor-slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(260%); }
}
.bba-floor-others {
  margin-top: 14px;
  padding-top: 11px;
  border-top: 1px solid rgba(var(--bba-ink-rgb), 0.08);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bba-floor-others-head {
  font-size: 10.5px;
  color: var(--bba-dim);
}
.bba-floor-other {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  border: 1px solid rgba(var(--bba-ink-rgb), 0.08);
}
.bba-floor-other-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  border: 0;
  padding: 0;
  background: none;
  color: var(--bba-text);
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}
.bba-floor-other-main b {
  flex: none;
  color: var(--bba-accent);
}
.bba-floor-other-main span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--bba-dim);
}
.bba-floor-other-cancel {
  flex: none;
  border: 0;
  background: none;
  color: var(--bba-dim);
  font-size: 10px;
  cursor: pointer;
  padding: 2px 4px;
}
.bba-floor-other-cancel:hover {
  color: #ff9c94;
}
.bba-floor-actions {
  display: flex;
  justify-content: flex-end;
  gap: 7px;
  margin-top: 18px;
}
.bba-floor-primary,
.bba-floor-quiet {
  height: 33px;
  padding: 0 14px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--bba-strong-bg);
  color: var(--bba-strong-text);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.bba-floor-quiet {
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: var(--bba-dim);
  border-color: rgba(var(--bba-ink-rgb), 0.08);
  font-weight: 400;
}
.bba-floor-primary:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
