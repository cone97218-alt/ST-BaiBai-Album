<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { settings } from '@/core/settings';
import { cachedThumbUrl, getThumb } from '@/core/thumbs';
import type { AlbumItem } from '@/state/album';

const props = defineProps<{ item: AlbumItem; size?: number }>();
const thumb = ref(cachedThumbUrl(props.item.id, 200) || '');
const loaded = ref(Boolean(thumb.value));

function load(): void {
  if (thumb.value) return;
  getThumb(props.item.id, props.item.src, 200).then((url) => {
    thumb.value = url;
    loaded.value = true;
  });
}

onMounted(() => {
  if (!thumb.value) load();
});
watch(
  () => props.item.id,
  () => {
    thumb.value = cachedThumbUrl(props.item.id, 200) || '';
    loaded.value = Boolean(thumb.value);
    if (!thumb.value) load();
  },
);
</script>

<template>
  <img
    v-if="thumb"
    class="bba-cover"
    :class="{ 'is-loaded': loaded, 'is-masonry': settings.layout === 'masonry' }"
    :src="thumb"
    :alt="item.character"
    loading="lazy"
    decoding="async"
    @load="loaded = true"
  />
  <span v-else class="bba-cover bba-cover-placeholder" />
</template>

<style scoped>
.bba-cover {
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 0.4s ease;
}
.bba-cover.is-loaded {
  opacity: 1;
}
.bba-cover-placeholder {
  display: block;
  background: linear-gradient(120deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.12));
}
</style>
