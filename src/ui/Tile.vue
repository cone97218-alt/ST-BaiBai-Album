<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { settings } from '@/core/settings';
import { cachedThumbUrl, getThumb } from '@/core/thumbs';
import { hostWindow } from '@/core/env';
import { isFavorite } from '@/state/album';
import type { AlbumItem } from '@/state/album';
import { formatShortDate } from './format';
import Icon from './Icon.vue';

const props = defineProps<{ item: AlbumItem; masonry?: boolean }>();
const emit = defineEmits<{ (e: 'open'): void; (e: 'fav'): void }>();

const root = ref<HTMLDivElement>();
const thumb = ref(cachedThumbUrl(props.item.id, settings.thumbWidth) || '');
const loaded = ref(Boolean(thumb.value));
const measured = ref(0);
let observer: IntersectionObserver | null = null;
let requested = false;

/** 瀑布流必须有确定比例，否则图片加载会不断撑高、整个列表「弹」。 */
const ratio = computed(() => {
  if (!props.masonry) return 0;
  const meta = props.item.meta;
  if (meta?.width && meta?.height && meta.width > 0 && meta.height > 0) return meta.width / meta.height;
  return measured.value;
});

function request(): void {
  if (requested) return;
  requested = true;
  getThumb(props.item.id, props.item.src, settings.thumbWidth).then((url) => {
    thumb.value = url;
  });
}

function onThumbLoad(e: Event): void {
  loaded.value = true;
  if (measured.value) return;
  const img = e.target as HTMLImageElement;
  if (img.naturalWidth > 0 && img.naturalHeight > 0) measured.value = img.naturalWidth / img.naturalHeight;
}

onMounted(() => {
  if (thumb.value) return;
  // 脚本运行在 iframe 里时，元素挂在宿主 document 上，观察器也必须用宿主的构造器。
  const Observer = hostWindow.IntersectionObserver || IntersectionObserver;
  observer = new Observer(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        request();
        observer?.disconnect();
        observer = null;
      }
    },
    { rootMargin: '600px 0px' },
  );
  if (root.value) observer.observe(root.value);
});

onBeforeUnmount(() => observer?.disconnect());

watch(
  () => `${props.item.id}@${settings.thumbWidth}`,
  () => {
    thumb.value = cachedThumbUrl(props.item.id, settings.thumbWidth) || '';
    loaded.value = Boolean(thumb.value);
    requested = false;
    if (!thumb.value) request();
  },
);
</script>

<template>
  <div
    ref="root"
    class="bba-tile"
    :class="{ 'is-masonry': masonry, 'is-loaded': loaded, 'has-ratio': masonry && ratio > 0 }"
    :style="masonry && ratio > 0 ? { aspectRatio: String(ratio) } : undefined"
    role="button"
    tabindex="0"
    :aria-label="`${item.character} 的图片`"
    @click="emit('open')"
    @keydown.enter="emit('open')"
  >
    <div class="bba-tile-skeleton" />
    <img
      v-if="thumb"
      class="bba-tile-img"
      :src="thumb"
      :alt="item.character"
      loading="lazy"
      decoding="async"
      @load="onThumbLoad"
    />
    <div class="bba-tile-shade" />
    <div class="bba-tile-caption">
      <span class="bba-tile-name">{{ item.character }}</span>
      <span class="bba-tile-date">{{ formatShortDate(item.createdAt) }}</span>
    </div>
    <button
      class="bba-tile-fav"
      :class="{ 'is-on': isFavorite(item.id) }"
      type="button"
      :aria-label="isFavorite(item.id) ? '取消收藏' : '收藏'"
      @click.stop="emit('fav')"
    >
      <Icon name="heart" :size="14" />
    </button>
  </div>
</template>

<style scoped>
.bba-tile {
  position: relative;
  aspect-ratio: 1;
  overflow: hidden;
  border-radius: var(--bba-radius-card, 14px);
  background: rgba(var(--bba-ink-rgb), 0.07);
  cursor: pointer;
  isolation: isolate;
  transition:
    transform 0.32s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1)),
    box-shadow 0.32s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.bba-tile.is-masonry {
  aspect-ratio: auto;
  break-inside: avoid;
  margin-bottom: var(--bba-gap, 10px);
}
.bba-tile.is-masonry.has-ratio {
  aspect-ratio: inherit;
}
.bba-tile::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 0 0 1px rgba(var(--bba-ink-rgb), 0.05);
  pointer-events: none;
}
@media (hover: hover) {
  .bba-tile:hover {
    transform: translateY(-2px) scale(1.012);
    box-shadow: var(--bba-shadow-card, 0 14px 32px -14px rgba(0, 0, 0, 0.6));
  }
  .bba-tile:hover .bba-tile-img {
    transform: scale(1.045);
  }
  .bba-tile:hover .bba-tile-caption {
    opacity: 1;
    transform: translateY(0);
  }
}
.bba-tile:active {
  transform: scale(0.985);
}
.bba-tile-skeleton {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    rgba(var(--bba-ink-rgb), 0.04) 20%,
    rgba(var(--bba-ink-rgb), 0.09) 38%,
    rgba(var(--bba-ink-rgb), 0.04) 56%
  );
  background-size: 200% 100%;
  animation: bba-shimmer 1.5s infinite linear;
  opacity: 1;
  transition: opacity 0.4s ease;
}
.bba-tile.is-loaded .bba-tile-skeleton {
  opacity: 0;
}
.bba-tile-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition:
    opacity 0.45s ease,
    transform 0.6s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.is-masonry .bba-tile-img {
  position: relative;
  inset: auto;
  height: auto;
  display: block;
}
.is-masonry.has-ratio .bba-tile-img {
  position: absolute;
  inset: 0;
  height: 100%;
}
.bba-tile.is-loaded .bba-tile-img {
  opacity: 1;
}
.is-masonry:not(.is-loaded) .bba-tile-img {
  min-height: 160px;
}
.bba-tile-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.62), transparent 42%);
  opacity: 0;
  transition: opacity 0.3s ease;
  pointer-events: none;
}
@media (hover: none) {
  .bba-tile-shade {
    opacity: 0.55;
  }
}
.bba-tile-caption {
  position: absolute;
  left: 9px;
  right: 30px;
  bottom: 8px;
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: #fff;
  opacity: 0;
  transform: translateY(4px);
  transition:
    opacity 0.28s ease,
    transform 0.28s ease;
  pointer-events: none;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.5);
}
@media (hover: none) {
  .bba-tile-caption {
    opacity: 1;
    transform: none;
  }
}
.bba-tile-name {
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-tile-date {
  font-size: 10px;
  opacity: 0.72;
}
.bba-tile-fav {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: rgba(255, 255, 255, 0.9);
  background: rgba(12, 12, 16, 0.32);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  cursor: pointer;
  opacity: 0;
  transform: scale(0.9);
  transition:
    opacity 0.22s ease,
    transform 0.22s ease,
    background 0.22s ease;
}
.bba-tile:hover .bba-tile-fav,
.bba-tile-fav.is-on {
  opacity: 1;
  transform: none;
}
.bba-tile-fav.is-on {
  color: #ff8f87;
}
.bba-tile-fav.is-on :deep(path) {
  fill: currentColor;
}
@media (hover: none) {
  .bba-tile-fav {
    opacity: 1;
    transform: none;
  }
}
</style>
