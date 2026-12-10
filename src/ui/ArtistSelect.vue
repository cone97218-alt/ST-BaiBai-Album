<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { hostDocument } from '@/core/env';
import type { RecipeArtist } from '@/core/recipe';
import Icon from './Icon.vue';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    artists: RecipeArtist[];
    disabled?: boolean;
  }>(),
  { disabled: false },
);
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();

const open = ref(false);
const root = ref<HTMLElement>();

const selectedName = computed(
  () => props.artists.find((artist) => artist.id === props.modelValue)?.name || '不使用画师串',
);

function choose(id: string): void {
  emit('update:modelValue', id);
  open.value = false;
}

function onPointerDown(event: PointerEvent): void {
  if (!open.value) return;
  if (root.value?.contains(event.target as Node)) return;
  open.value = false;
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault();
    event.stopPropagation();
    open.value = false;
  }
}

onMounted(() => {
  hostDocument.addEventListener('pointerdown', onPointerDown, true);
  hostDocument.addEventListener('keydown', onKey, true);
});

onBeforeUnmount(() => {
  hostDocument.removeEventListener('pointerdown', onPointerDown, true);
  hostDocument.removeEventListener('keydown', onKey, true);
});
</script>

<template>
  <div ref="root" class="bba-artist-select">
    <button
      class="bba-artist-trigger"
      type="button"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      @click="open = !open"
    >
      <span>{{ selectedName }}</span>
      <Icon name="chevronDown" :size="14" />
    </button>

    <Transition name="bba-artist-pop">
      <div v-if="open" class="bba-artist-pop" role="listbox">
        <button
          type="button"
          class="bba-artist-option"
          :class="{ 'is-on': !modelValue }"
          role="option"
          :aria-selected="!modelValue"
          @click="choose('')"
        >
          <span>不使用画师串</span>
          <Icon v-if="!modelValue" name="check" :size="13" />
        </button>
        <button
          v-for="artist in artists"
          :key="artist.id"
          type="button"
          class="bba-artist-option"
          :class="{ 'is-on': modelValue === artist.id }"
          role="option"
          :aria-selected="modelValue === artist.id"
          @click="choose(artist.id)"
        >
          <span>{{ artist.name }}</span>
          <Icon v-if="modelValue === artist.id" name="check" :size="13" />
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.bba-artist-select {
  position: relative;
}
.bba-artist-trigger {
  width: 100%;
  height: 35px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 10px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.bba-artist-trigger > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-artist-trigger:disabled {
  opacity: 0.5;
  cursor: default;
}
.bba-artist-pop {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 5px);
  z-index: 5;
  max-height: 220px;
  overflow: auto;
  padding: 5px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 11px;
  background: var(--bba-panel-solid);
  box-shadow: 0 18px 40px -16px rgba(0, 0, 0, 0.55);
}
.bba-artist-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--bba-text);
  font: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
}
.bba-artist-option:hover {
  background: rgba(var(--bba-ink-rgb), 0.06);
}
.bba-artist-option.is-on {
  background: var(--bba-accent-soft);
  color: var(--bba-accent);
}
.bba-artist-option > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-artist-pop-enter-active,
.bba-artist-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.bba-artist-pop-enter-from,
.bba-artist-pop-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}
</style>
