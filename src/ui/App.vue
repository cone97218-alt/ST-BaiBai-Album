<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { hostDocument, hostWindow } from '@/core/env';
import { settings } from '@/core/settings';
import {
  album,
  characters,
  filteredItems,
  persistIndex,
  refreshAlbum,
  toggleFavorite,
  type AlbumItem,
} from '@/state/album';
import { formatDate, formatClock, formatShortDate, monthKey, monthLabel } from './format';
import { showToast, ui } from './uiState';
import Cover from './Cover.vue';
import Icon from './Icon.vue';
import Lightbox from './Lightbox.vue';
import SettingsSheet from './SettingsSheet.vue';
import Tile from './Tile.vue';

const scrollEl = ref<HTMLElement>();
const searchEl = ref<HTMLInputElement>();
let savedScroll = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const hero = computed<AlbumItem | null>(() => (filteredItems.value.length ? filteredItems.value[0] : null));

const totalChars = computed(() => characters.value.length);

/** 一次最多渲染这么多张；大相册靠「加载更多」递增，避免上千个节点拖垮滚动。 */
const PAGE = 240;
const limit = ref(PAGE);
const visibleItems = computed(() => filteredItems.value.slice(0, limit.value));
const hasMore = computed(() => filteredItems.value.length > visibleItems.value.length);

watch([() => album.character, () => album.query, () => album.favoritesOnly], () => {
  limit.value = PAGE;
});

function loadMore(): void {
  limit.value += PAGE;
}

interface Section {
  key: string;
  label: string;
  items: AlbumItem[];
}

const sections = computed<Section[]>(() => {
  const items = visibleItems.value;
  if (!settings.timeline) return [{ key: 'all', label: '', items }];
  const map = new Map<string, Section>();
  for (const item of items) {
    const key = monthKey(item.createdAt);
    const existing = map.get(key);
    if (existing) existing.items.push(item);
    else map.set(key, { key, label: monthLabel(item.createdAt), items: [item] });
  }
  const out = [...map.values()];
  out.sort((a, b) => {
    if (a.key === 'unknown') return 1;
    if (b.key === 'unknown') return -1;
    return a.key < b.key ? 1 : -1;
  });
  return out;
});

const progress = computed(() => {
  if (!album.hydrateTotal) return 0;
  return Math.min(100, Math.round((album.hydrateDone / album.hydrateTotal) * 100));
});

const lightboxIndex = computed(() => filteredItems.value.findIndex((x) => x.id === ui.lightboxId));

function openAt(index: number): void {
  const item = filteredItems.value[index];
  if (item) ui.lightboxId = item.id;
}

function openCharacter(name: string): void {
  album.character = album.character === name ? '__all__' : name;
  scrollEl.value?.scrollTo({ top: 0, behavior: settings.motion ? 'smooth' : 'auto' });
}

async function doRefresh(): Promise<void> {
  await refreshAlbum(true);
  if (!album.error) showToast('相册已刷新', 'success');
  else showToast(album.error, 'warning');
}

function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (ui.open) void refreshAlbum(true);
  }, 700);
}

function close(): void {
  savedScroll = scrollEl.value?.scrollTop ?? 0;
  ui.open = false;
  ui.lightboxId = '';
  ui.settingsOpen = false;
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  void persistIndex();
}

function onKey(e: KeyboardEvent): void {
  if (!ui.open) return;
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    e.preventDefault();
    searchEl.value?.focus();
    return;
  }
  if (e.key === 'Escape') {
    if (ui.lightboxId) return;
    if (ui.settingsOpen) ui.settingsOpen = false;
    else close();
  }
}

function onFav(item: AlbumItem): void {
  void toggleFavorite(item.id);
}

let onChatChange: (() => void) | null = null;
let eventSource: any = null;
let eventTypes: any = null;

function bindChatEvents(): void {
  try {
    const ctx = (hostWindow as any).SillyTavern?.getContext?.();
    eventSource = ctx?.eventSource;
    eventTypes = ctx?.eventTypes;
    if (!eventSource || !eventTypes) return;
    onChatChange = () => {
      if (ui.open) scheduleRefresh();
    };
    for (const key of ['MESSAGE_RECEIVED', 'MESSAGE_SENT', 'MESSAGE_EDITED', 'MESSAGE_DELETED', 'CHAT_CHANGED']) {
      const evt = eventTypes[key];
      if (evt) eventSource.on(evt, onChatChange);
    }
  } catch {
    /* ignore */
  }
}

function unbindChatEvents(): void {
  try {
    if (!eventSource || !onChatChange) return;
    for (const key of ['MESSAGE_RECEIVED', 'MESSAGE_SENT', 'MESSAGE_EDITED', 'MESSAGE_DELETED', 'CHAT_CHANGED']) {
      const evt = eventTypes?.[key];
      if (evt) eventSource.removeListener(evt, onChatChange);
    }
  } catch {
    /* ignore */
  }
}

let bodyWasLocked = false;

function lockBody(lock: boolean): void {
  try {
    if (lock) {
      hostDocument.body.classList.add('bba-lock');
      bodyWasLocked = true;
    } else if (bodyWasLocked) {
      hostDocument.body.classList.remove('bba-lock');
      bodyWasLocked = false;
    }
  } catch {
    /* ignore */
  }
}

watch(
  () => ui.open,
  async (open) => {
    lockBody(open);
    if (open) {
      await nextTick();
      if (scrollEl.value && savedScroll) scrollEl.value.scrollTop = savedScroll;
      void refreshAlbum();
      if (ui.pendingCharacter) {
        album.character = ui.pendingCharacter;
        ui.pendingCharacter = '';
      }
    }
  },
  { immediate: true },
);

watch([() => album.character, () => album.query, () => album.favoritesOnly], () => {
  if (ui.lightboxId) ui.lightboxId = '';
});

onMounted(() => {
  hostWindow.addEventListener('keydown', onKey);
  bindChatEvents();
});

onBeforeUnmount(() => {
  hostWindow.removeEventListener('keydown', onKey);
  unbindChatEvents();
  lockBody(false);
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <div class="bba-root" :class="{ 'bba-no-motion': !settings.motion }">
    <Transition name="bba-scrim">
      <div v-if="ui.open" class="bba-scrim" @click="close" />
    </Transition>

    <Transition name="bba-panel">
      <section v-if="ui.open" class="bba-panel" role="dialog" aria-label="柏宝绘相册">
        <div class="bba-ambient" aria-hidden="true"><i /><i /><i /></div>

        <header class="bba-head">
          <div class="bba-brand">
            <span class="bba-logo"><Icon name="image" :size="17" /></span>
            <div class="bba-brand-text">
              <strong>柏宝绘相册</strong>
              <small>{{ album.items.length }} 张 · {{ totalChars }} 个角色</small>
            </div>
          </div>
          <div class="bba-head-actions">
            <button class="bba-round-btn" type="button" aria-label="刷新" @click="doRefresh">
              <Icon name="refresh" :size="17" />
            </button>
            <button class="bba-round-btn" type="button" aria-label="设置" @click="ui.settingsOpen = true">
              <Icon name="settings" :size="17" />
            </button>
            <button class="bba-round-btn is-close" type="button" aria-label="关闭" @click="close">
              <Icon name="close" :size="18" />
            </button>
          </div>
        </header>

        <div ref="scrollEl" class="bba-scroll">
          <div v-if="hero && !album.query.trim() && !album.favoritesOnly" class="bba-hero" @click="openAt(0)">
            <img class="bba-hero-img" :src="hero.src" :alt="hero.character" decoding="async" />
            <div class="bba-hero-veil" />
            <div class="bba-hero-body">
              <span class="bba-hero-eyebrow">最近生成</span>
              <h1 class="bba-hero-title">{{ hero.character }}</h1>
              <p class="bba-hero-sub">{{ formatDate(hero.createdAt) }} · {{ formatClock(hero.createdAt) }}</p>
              <div class="bba-hero-actions">
                <button class="bba-cta" type="button" @click.stop="openAt(0)">
                  <Icon name="play" :size="13" /> 查看大图
                </button>
                <button class="bba-cta is-ghost" type="button" @click.stop="openCharacter(hero.character)">
                  只看这个角色
                </button>
              </div>
            </div>
          </div>

          <div v-if="characters.length" class="bba-rail" role="tablist" aria-label="角色">
            <button
              class="bba-char"
              type="button"
              role="tab"
              :aria-selected="album.character === '__all__'"
              :class="{ 'is-active': album.character === '__all__' }"
              @click="album.character = '__all__'"
            >
              <span class="bba-char-avatar is-all"><Icon name="sparkles" :size="20" /></span>
              <span class="bba-char-name">全部</span>
              <span class="bba-char-count">{{ album.items.length }}</span>
            </button>
            <button
              v-for="c in characters"
              :key="c.name"
              class="bba-char"
              type="button"
              role="tab"
              :aria-selected="album.character === c.name"
              :class="{ 'is-active': album.character === c.name }"
              @click="openCharacter(c.name)"
            >
              <span class="bba-char-avatar"><Cover :item="c.cover" /></span>
              <span class="bba-char-name">{{ c.name }}</span>
              <span class="bba-char-count">{{ c.count }}</span>
            </button>
          </div>

          <div class="bba-filterbar">
            <label class="bba-search">
              <Icon name="search" :size="15" />
              <input ref="searchEl" v-model="album.query" type="search" placeholder="搜索角色或提示词" enterkeyhint="search" />
              <button v-if="album.query" class="bba-search-clear" type="button" aria-label="清空" @click="album.query = ''">
                <Icon name="close" :size="12" />
              </button>
            </label>
            <button
              class="bba-chip"
              :class="{ 'is-on': album.favoritesOnly }"
              type="button"
              @click="album.favoritesOnly = !album.favoritesOnly"
            >
              <Icon name="heart" :size="13" /> 收藏
            </button>
            <div class="bba-viewtoggle" role="group" aria-label="布局">
              <button type="button" :class="{ 'is-on': settings.layout === 'grid' }" aria-label="方格" @click="settings.layout = 'grid'">
                <Icon name="grid" :size="14" />
              </button>
              <button type="button" :class="{ 'is-on': settings.layout === 'masonry' }" aria-label="瀑布" @click="settings.layout = 'masonry'">
                <Icon name="masonry" :size="14" />
              </button>
            </div>
            <span class="bba-filter-count">{{ filteredItems.length }}</span>
          </div>

          <div v-if="album.hydrating" class="bba-progress"><i :style="{ width: progress + '%' }" /></div>

          <div class="bba-body">
            <div v-if="album.loading && !album.items.length" class="bba-grid is-skeleton">
              <div v-for="n in 12" :key="n" class="bba-skel" :style="{ animationDelay: n * 40 + 'ms' }" />
            </div>

            <div v-else-if="!filteredItems.length" class="bba-empty">
              <span class="bba-empty-icon">
                <Icon :name="album.items.length ? 'search' : 'image'" :size="26" />
              </span>
              <h3>{{ album.items.length ? '没有找到匹配的图片' : '相册还是空的' }}</h3>
              <p v-if="album.items.length">换个关键词，或点「全部」回到所有角色。</p>
              <p v-else>让柏宝绘生成第一张图，它会自动出现在这里。</p>
              <div class="bba-empty-actions">
                <button v-if="album.items.length" class="bba-cta" type="button" @click="album.query = ''; album.character = '__all__'; album.favoritesOnly = false">
                  清除筛选
                </button>
                <button v-else class="bba-cta" type="button" @click="doRefresh">
                  <Icon name="refresh" :size="13" /> 重新读取
                </button>
              </div>
            </div>

            <template v-else>
              <section v-for="section in sections" :key="section.key" class="bba-month">
                <header v-if="settings.timeline" class="bba-month-head">
                  <h2>{{ section.label }}</h2>
                  <span>{{ section.items.length }}</span>
                  <i />
                </header>
                <div class="bba-grid" :class="{ 'is-masonry': settings.layout === 'masonry' }">
                  <Tile
                    v-for="item in section.items"
                    :key="item.id"
                    :item="item"
                    :masonry="settings.layout === 'masonry'"
                    @open="ui.lightboxId = item.id"
                    @fav="onFav(item)"
                  />
                </div>
              </section>

              <div v-if="hasMore" class="bba-more">
                <button class="bba-cta" type="button" @click="loadMore">
                  加载更多 · 还剩 {{ filteredItems.length - visibleItems.length }} 张
                </button>
              </div>
            </template>
          </div>

          <footer class="bba-foot">
            <span v-if="filteredItems.length">已展示 {{ filteredItems.length }} 张</span>
            <span class="bba-dot">·</span>
            <span>只读取图片，不改动聊天</span>
          </footer>
        </div>
      </section>
    </Transition>

    <Lightbox
      v-if="ui.lightboxId && lightboxIndex >= 0"
      :items="filteredItems"
      :start-index="lightboxIndex"
      @close="ui.lightboxId = ''"
    />

    <SettingsSheet :open="ui.settingsOpen" @close="ui.settingsOpen = false" />

    <Transition name="bba-toast">
      <div v-if="ui.toast" class="bba-toast" :class="`is-${ui.toastKind}`">{{ ui.toast }}</div>
    </Transition>
  </div>
</template>

<style scoped>
.bba-root {
  position: fixed;
  inset: 0;
  z-index: 100000;
  pointer-events: none;
  font-family: var(--bba-font);
  color: var(--bba-text);
}
.bba-root > * {
  pointer-events: auto;
}
.bba-scrim {
  position: fixed;
  inset: 0;
  background: rgba(4, 4, 8, 0.62);
  backdrop-filter: blur(10px) saturate(0.9);
  -webkit-backdrop-filter: blur(10px) saturate(0.9);
}
.bba-panel {
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(1180px, calc(100vw - 56px));
  height: min(90vh, 920px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 26px;
  background: var(--bba-panel-bg);
  border: 1px solid var(--bba-line);
  box-shadow:
    0 60px 140px -40px rgba(0, 0, 0, 0.85),
    0 0 0 1px rgba(255, 255, 255, 0.02) inset;
  backdrop-filter: blur(30px) saturate(1.15);
  -webkit-backdrop-filter: blur(30px) saturate(1.15);
}
.bba-ambient {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: inherit;
  pointer-events: none;
}
.bba-ambient i {
  position: absolute;
  border-radius: 50%;
  filter: blur(90px);
  opacity: 0.5;
}
.bba-ambient i:nth-child(1) {
  width: 420px;
  height: 420px;
  left: -120px;
  top: -160px;
  background: radial-gradient(circle, rgba(255, 137, 105, 0.34), transparent 70%);
}
.bba-ambient i:nth-child(2) {
  width: 380px;
  height: 380px;
  right: -100px;
  top: 120px;
  background: radial-gradient(circle, rgba(126, 140, 255, 0.22), transparent 70%);
}
.bba-ambient i:nth-child(3) {
  width: 460px;
  height: 460px;
  left: 30%;
  bottom: -260px;
  background: radial-gradient(circle, rgba(255, 190, 120, 0.16), transparent 70%);
}
.bba-head {
  position: relative;
  z-index: 6;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px 12px 22px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  background: linear-gradient(to bottom, rgba(20, 20, 26, 0.6), transparent);
}
.bba-brand {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}
.bba-logo {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 11px;
  color: #2a170f;
  background: linear-gradient(140deg, #ffd1a8, #ff9d7a 55%, #ff7f9a);
  box-shadow: 0 6px 18px -6px rgba(255, 130, 110, 0.6);
}
.bba-brand-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.bba-brand-text strong {
  font-size: 15px;
  font-weight: 650;
  letter-spacing: 0.04em;
}
.bba-brand-text small {
  font-size: 10.5px;
  color: var(--bba-dim);
  letter-spacing: 0.04em;
}
.bba-head-actions {
  display: flex;
  gap: 7px;
}
.bba-round-btn {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid transparent;
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.72);
  background: rgba(255, 255, 255, 0.055);
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease, transform 0.2s ease;
}
.bba-round-btn:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.bba-round-btn:active {
  transform: scale(0.93);
}
.bba-round-btn.is-close:hover {
  background: rgba(255, 100, 90, 0.18);
  color: #ffb3ac;
}
.bba-scroll {
  position: relative;
  z-index: 2;
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 22px 0;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.16) transparent;
  overscroll-behavior: contain;
}
.bba-scroll::-webkit-scrollbar {
  width: 8px;
}
.bba-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.14);
  border-radius: 8px;
}
.bba-hero {
  position: relative;
  margin-top: 14px;
  height: 250px;
  border-radius: 20px;
  overflow: hidden;
  cursor: pointer;
  isolation: isolate;
  background: #1a1a22;
}
.bba-hero-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 28%;
  transform: scale(1.02);
  transition: transform 1.2s var(--bba-ease);
}
.bba-hero:hover .bba-hero-img {
  transform: scale(1.055);
}
.bba-hero-veil {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(to top, rgba(8, 8, 12, 0.9) 2%, rgba(8, 8, 12, 0.25) 48%, transparent 75%),
    linear-gradient(100deg, rgba(8, 8, 12, 0.36), transparent 55%);
}
.bba-hero-body {
  position: absolute;
  left: 22px;
  right: 22px;
  bottom: 18px;
  color: #fff;
}
.bba-hero-eyebrow {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  margin-bottom: 7px;
  border-radius: 6px;
  font-size: 9.5px;
  letter-spacing: 0.16em;
  color: rgba(255, 255, 255, 0.86);
  background: rgba(255, 255, 255, 0.13);
  backdrop-filter: blur(8px);
}
.bba-hero-title {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 30px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.15;
  text-shadow: 0 2px 24px rgba(0, 0, 0, 0.5);
}
.bba-hero-sub {
  margin: 4px 0 0;
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.6);
  letter-spacing: 0.05em;
}
.bba-hero-actions {
  display: flex;
  gap: 8px;
  margin-top: 13px;
}
.bba-cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 33px;
  padding: 0 15px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.94);
  color: #1a1414;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  cursor: pointer;
  transition: transform 0.2s ease, background 0.2s ease;
}
.bba-cta:hover {
  background: #fff;
  transform: translateY(-1px);
}
.bba-cta.is-ghost {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.88);
  backdrop-filter: blur(10px);
  font-weight: 500;
}
.bba-cta.is-ghost:hover {
  background: rgba(255, 255, 255, 0.18);
}
.bba-rail {
  display: flex;
  gap: 14px;
  padding: 16px 2px 6px;
  overflow-x: auto;
  scrollbar-width: none;
  scroll-snap-type: x proximity;
}
.bba-rail::-webkit-scrollbar {
  display: none;
}
.bba-char {
  flex: none;
  width: 64px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
  scroll-snap-align: start;
}
.bba-char-avatar {
  position: relative;
  width: 54px;
  height: 54px;
  border-radius: 50%;
  overflow: hidden;
  display: grid;
  place-items: center;
  background: rgba(255, 255, 255, 0.07);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08);
  transition: box-shadow 0.24s ease, transform 0.24s ease;
}
.bba-char-avatar :deep(img) {
  object-position: center 28%;
}
.bba-char-avatar::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
}
.bba-char-avatar.is-all {
  color: rgba(255, 255, 255, 0.72);
  background: linear-gradient(140deg, rgba(255, 157, 122, 0.35), rgba(126, 140, 255, 0.28));
}
.bba-char:hover .bba-char-avatar {
  transform: translateY(-1px);
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.22);
}
.bba-char.is-active .bba-char-avatar {
  box-shadow:
    0 0 0 2px rgba(255, 255, 255, 0.9),
    0 0 0 5px rgba(255, 157, 122, 0.32);
}
.bba-char-name {
  width: 100%;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.6);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 0.2s ease;
}
.bba-char.is-active .bba-char-name {
  color: #fff;
}
.bba-char-count {
  font-size: 9px;
  line-height: 1;
  color: rgba(255, 255, 255, 0.3);
  font-variant-numeric: tabular-nums;
  margin-top: -2px;
}
.bba-filterbar {
  position: sticky;
  top: 0;
  z-index: 8;
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 6px -22px 10px;
  padding: 10px 22px;
  background: linear-gradient(to bottom, rgba(19, 19, 25, 0.94) 55%, rgba(19, 19, 25, 0.72) 85%, transparent);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.bba-search {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.055);
  color: rgba(255, 255, 255, 0.42);
  transition: background 0.2s ease, border-color 0.2s ease;
}
.bba-search:focus-within {
  background: rgba(255, 255, 255, 0.09);
  border-color: rgba(255, 255, 255, 0.14);
}
.bba-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: none;
  color: rgba(255, 255, 255, 0.92);
  font-size: 12.5px;
  font-family: inherit;
}
.bba-search input::placeholder {
  color: rgba(255, 255, 255, 0.32);
}
.bba-search input::-webkit-search-cancel-button {
  display: none;
}
.bba-search-clear {
  width: 20px;
  height: 20px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.7);
  cursor: pointer;
}
.bba-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 36px;
  padding: 0 13px;
  flex: none;
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.045);
  color: rgba(255, 255, 255, 0.6);
  font-size: 11.5px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.bba-chip:hover {
  background: rgba(255, 255, 255, 0.09);
}
.bba-chip.is-on {
  color: #ffb0a6;
  background: rgba(255, 120, 110, 0.12);
  border-color: rgba(255, 120, 110, 0.28);
}
.bba-chip.is-on :deep(path) {
  fill: currentColor;
}
.bba-viewtoggle {
  display: flex;
  gap: 2px;
  padding: 3px;
  flex: none;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.05);
}
.bba-viewtoggle button {
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: none;
  color: rgba(255, 255, 255, 0.4);
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}
.bba-viewtoggle button.is-on {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.bba-filter-count {
  flex: none;
  min-width: 26px;
  text-align: right;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.34);
  font-variant-numeric: tabular-nums;
}
.bba-progress {
  height: 2px;
  margin: -6px 0 10px;
  border-radius: 2px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.06);
}
.bba-progress i {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: linear-gradient(90deg, #ff9d7a, #ffd1a8);
  transition: width 0.3s ease;
}
.bba-body {
  min-height: 260px;
}
.bba-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(122px, 1fr));
  gap: 10px;
  padding-bottom: 4px;
}
.bba-grid.is-masonry {
  display: block;
  column-width: 140px;
  column-gap: 10px;
}
.bba-grid.is-skeleton {
  margin-top: 6px;
}
.bba-skel {
  aspect-ratio: 1;
  border-radius: 14px;
  background: linear-gradient(100deg, rgba(255, 255, 255, 0.035) 20%, rgba(255, 255, 255, 0.075) 38%, rgba(255, 255, 255, 0.035) 56%);
  background-size: 200% 100%;
  animation: bba-shimmer 1.5s infinite linear;
}
.bba-month {
  margin-bottom: 14px;
}
.bba-month-head {
  position: sticky;
  top: 50px;
  z-index: 6;
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 2px 8px;
  background: linear-gradient(to bottom, rgba(20, 20, 26, 0.95) 60%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}
.bba-month-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgba(255, 255, 255, 0.9);
}
.bba-month-head span {
  font-size: 10px;
  color: rgba(255, 255, 255, 0.32);
  font-variant-numeric: tabular-nums;
}
.bba-month-head i {
  flex: 1;
  height: 1px;
  background: linear-gradient(to right, rgba(255, 255, 255, 0.08), transparent);
}
.bba-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 54px 20px 40px;
}
.bba-empty-icon {
  width: 64px;
  height: 64px;
  display: grid;
  place-items: center;
  border-radius: 22px;
  color: rgba(255, 255, 255, 0.5);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.06);
  margin-bottom: 14px;
}
.bba-empty h3 {
  margin: 0 0 5px;
  font-size: 14px;
  font-weight: 600;
}
.bba-empty p {
  margin: 0;
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.4);
  line-height: 1.7;
}
.bba-empty-actions {
  margin-top: 16px;
}
.bba-empty-actions .bba-cta {
  background: rgba(255, 255, 255, 0.1);
  color: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(8px);
}
.bba-foot {
  display: flex;
  justify-content: center;
  gap: 6px;
  padding: 22px 0 24px;
  font-size: 10px;
  color: rgba(255, 255, 255, 0.24);
  letter-spacing: 0.05em;
}
.bba-dot {
  opacity: 0.6;
}
.bba-more {
  display: flex;
  justify-content: center;
  padding: 6px 0 20px;
}
.bba-more .bba-cta {
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.82);
  border-color: rgba(255, 255, 255, 0.1);
  backdrop-filter: blur(8px);
}
.bba-more .bba-cta:hover {
  background: rgba(255, 255, 255, 0.14);
}
.bba-toast {
  position: fixed;
  left: 50%;
  bottom: 34px;
  transform: translateX(-50%);
  z-index: 100010;
  max-width: min(86vw, 460px);
  padding: 10px 16px;
  border-radius: 13px;
  background: rgba(24, 24, 30, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 18px 40px -14px rgba(0, 0, 0, 0.7);
  color: rgba(255, 255, 255, 0.92);
  font-size: 12px;
  text-align: center;
  backdrop-filter: blur(16px);
}
.bba-toast.is-success {
  border-color: rgba(120, 220, 160, 0.35);
}
.bba-toast.is-warning {
  border-color: rgba(255, 200, 120, 0.35);
}
.bba-toast.is-error {
  border-color: rgba(255, 120, 110, 0.4);
}
.bba-scrim-enter-active,
.bba-scrim-leave-active {
  transition: opacity 0.28s ease;
}
.bba-scrim-enter-from,
.bba-scrim-leave-to {
  opacity: 0;
}
.bba-panel-enter-active {
  transition:
    opacity 0.3s ease,
    transform 0.42s var(--bba-ease);
}
.bba-panel-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.24s ease;
}
.bba-panel-enter-from {
  opacity: 0;
  transform: translateY(14px) scale(0.985);
}
.bba-panel-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(0.995);
}
.bba-toast-enter-active,
.bba-toast-leave-active {
  transition:
    opacity 0.24s ease,
    transform 0.3s var(--bba-ease);
}
.bba-toast-enter-from,
.bba-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}
@media (max-width: 760px) {
  .bba-panel {
    width: 100%;
    height: 100%;
    border-radius: 0;
    border: 0;
    backdrop-filter: blur(18px) saturate(1.1);
    -webkit-backdrop-filter: blur(18px) saturate(1.1);
  }
  .bba-head {
    padding: max(14px, env(safe-area-inset-top)) 14px 10px 16px;
  }
  .bba-scroll {
    padding: 0 14px;
  }
  .bba-filterbar {
    margin: 4px -14px 8px;
    padding: 9px 14px;
    gap: 7px;
  }
  .bba-hero {
    height: 208px;
    border-radius: 16px;
    margin-top: 10px;
  }
  .bba-hero-title {
    font-size: 23px;
  }
  .bba-hero-body {
    left: 16px;
    right: 16px;
    bottom: 14px;
  }
  .bba-hero-actions {
    margin-top: 10px;
  }
  .bba-cta {
    height: 31px;
    padding: 0 13px;
  }
  .bba-rail {
    gap: 11px;
    padding: 13px 0 2px;
  }
  .bba-char {
    width: 58px;
  }
  .bba-char-avatar {
    width: 49px;
    height: 49px;
  }
  .bba-grid {
    grid-template-columns: repeat(auto-fill, minmax(102px, 1fr));
    gap: 7px;
  }
  .bba-grid.is-masonry {
    column-width: 118px;
    column-gap: 7px;
  }
  .bba-month-head {
    top: 54px;
  }
  .bba-filter-count {
    display: none;
  }
  .bba-foot {
    padding-bottom: max(22px, env(safe-area-inset-bottom));
  }
  .bba-toast {
    bottom: max(24px, env(safe-area-inset-bottom));
  }
}
@media (max-width: 380px) {
  .bba-viewtoggle {
    display: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .bba-panel-enter-active,
  .bba-panel-leave-active,
  .bba-scrim-enter-active,
  .bba-scrim-leave-active {
    transition-duration: 0.01ms;
  }
}
.bba-no-motion .bba-hero-img,
.bba-no-motion .bba-tile,
.bba-no-motion .bba-skel {
  transition: none !important;
  animation: none !important;
}
</style>
