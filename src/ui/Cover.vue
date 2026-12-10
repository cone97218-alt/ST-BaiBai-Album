<script setup lang="ts">
import { ref } from 'vue';
import type { AlbumItem } from '@/state/album';

defineProps<{ item: AlbumItem; size?: number }>();
const loaded = ref(false);

function onLoad(): void {
  loaded.value = true;
}
</script>

<template>
  <img
    class="bba-cover"
    :class="{ 'is-loaded': loaded }"
    :src="item.src"
    :alt="item.character"
    loading="lazy"
    decoding="async"
    draggable="false"
    @load="onLoad"
  />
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
</style>
