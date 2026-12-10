<script setup lang="ts">
import { computed } from 'vue';
import { album } from '@/state/album';
import { chapterPageCount, loadScrolls, scroll, totalUnseen } from '@/state/scroll';
import { loadVoiceWorks, voice } from '@/state/voice';
import { player } from '@/state/voicePlayer';
import SealIcon from './SealIcon.vue';
import Icon from './Icon.vue';
import { setView, ui } from './uiState';

const scrollPages = computed(() =>
  scroll.works.reduce(
    (sum, work) => sum + work.chapters.reduce((n, chapter) => n + chapterPageCount(chapter), 0),
    0,
  ),
);

function go(view: 'album' | 'scroll' | 'voice'): void {
  setView(view);
  ui.viewMenuOpen = false;
  if (view === 'scroll') void loadScrolls();
  if (view === 'voice') void loadVoiceWorks();
}
</script>

<template>
  <div class="bba-view-menu" @click.self="ui.viewMenuOpen = false">
    <nav class="bba-view-card" aria-label="切换视图">
      <header class="bba-view-card-head">
        <span>柏宝绘</span>
        <button type="button" aria-label="关闭" @click="ui.viewMenuOpen = false">
          <Icon name="close" :size="15" />
        </button>
      </header>

      <button class="bba-view-item" :class="{ 'is-on': ui.view === 'album' }" type="button" @click="go('album')">
        <i class="fa-solid fa-images" aria-hidden="true" />
        <span>
          <strong>相册</strong>
          <small>{{ album.items.length }} 张 · 按角色浏览</small>
        </span>
        <em v-if="ui.view === 'album'">当前</em>
      </button>

      <button class="bba-view-item" :class="{ 'is-on': ui.view === 'scroll' }" type="button" @click="go('scroll')">
        <SealIcon :size="16" />
        <span>
          <strong>画卷</strong>
          <small>{{ scroll.works.length }} 本 · {{ scrollPages }} 页</small>
        </span>
        <em v-if="totalUnseen" class="bba-view-new">{{ totalUnseen > 9 ? '9+' : totalUnseen }} 新</em>
        <em v-else-if="ui.view === 'scroll'">当前</em>
      </button>

      <button class="bba-view-item" :class="{ 'is-on': ui.view === 'voice' }" type="button" @click="go('voice')">
        <Icon name="record" :size="16" />
        <span>
          <strong>留声</strong>
          <small>{{ voice.works.length }} 篇 · 生成文稿与配音</small>
        </span>
        <em v-if="player.phase === 'playing' || player.phase === 'loading'" class="bba-view-new">播放中</em>
        <em v-else-if="ui.view === 'voice'">当前</em>
      </button>

      <footer class="bba-view-card-foot">以后的新功能也从这里进</footer>
    </nav>
  </div>
</template>

<style scoped>
.bba-view-menu {
  position: absolute;
  inset: 0;
  z-index: 25;
  background: rgba(0, 0, 0, 0.26);
  border-radius: inherit;
}
.bba-view-card {
  position: absolute;
  left: 14px;
  top: 60px;
  width: 232px;
  padding: 7px;
  border-radius: 14px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  animation: bba-view-in 0.18s ease;
}
@keyframes bba-view-in {
  from {
    opacity: 0;
    transform: translateY(-4px) scale(0.985);
  }
}
.bba-view-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5px 7px 7px;
  color: var(--bba-dim);
  font-size: 9.5px;
  letter-spacing: 0.14em;
}
.bba-view-card-head button {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-dim);
  cursor: pointer;
}
.bba-view-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 9px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--bba-text);
  text-align: left;
  cursor: pointer;
}
.bba-view-item:hover {
  background: rgba(var(--bba-ink-rgb), 0.055);
}
.bba-view-item.is-on {
  background: var(--bba-accent-soft);
}
.bba-view-item > i,
.bba-view-item > :deep(.bba-seal-icon),
.bba-view-item > :deep(.bba-icon) {
  width: 22px;
  flex: none;
  text-align: center;
  color: var(--bba-accent);
}
.bba-view-item > span {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.bba-view-item strong {
  font-size: 12.5px;
  font-weight: 600;
}
.bba-view-item small {
  font-size: 9.5px;
  color: var(--bba-dim);
}
.bba-view-item em {
  flex: none;
  font-size: 9px;
  font-style: normal;
  color: var(--bba-accent);
}
.bba-view-item em.bba-view-new {
  padding: 2px 6px;
  border-radius: 20px;
  background: var(--bba-accent);
  color: var(--bba-strong-text);
  font-weight: 600;
}
.bba-view-card-foot {
  padding: 8px 9px 5px;
  color: rgba(var(--bba-ink-rgb), 0.26);
  font-size: 9px;
  letter-spacing: 0.04em;
}
@media (max-width: 760px) {
  .bba-view-card {
    left: 12px;
    top: 54px;
    width: min(240px, calc(100% - 24px));
  }
}
</style>
