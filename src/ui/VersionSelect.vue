<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { hostDocument } from '@/core/env';
import { chapterVersionLabel, type ScrollChapter } from '@/state/scroll';
import Icon from './Icon.vue';

const props = defineProps<{ chapter: ScrollChapter }>();
const emit = defineEmits<{ (e: 'change', variantId: string): void }>();

const open = ref(false);
const root = ref<HTMLElement>();
const current = computed(() => chapterVersionLabel(props.chapter));
const options = computed(() => [
  {
    id: '',
    label: `原版 · ${props.chapter.recipe.artistName || '无画师串'}`,
  },
  ...(props.chapter.variants ?? []).map((variant) => ({
    id: variant.id,
    label: variant.label,
  })),
]);

function choose(id: string): void {
  emit('change', id);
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
  <div ref="root" class="bba-version-select">
    <button
      class="bba-version-trigger"
      type="button"
      :aria-expanded="open"
      aria-haspopup="listbox"
      @click="open = !open"
    >
      <span>{{ current }}</span>
      <Icon name="chevronDown" :size="12" />
    </button>

    <Transition name="bba-version-pop">
      <div v-if="open" class="bba-version-pop" role="listbox">
        <button
          v-for="option in options"
          :key="option.id || 'original'"
          type="button"
          class="bba-version-option"
          :class="{ 'is-on': (chapter.activeVariantId || '') === option.id }"
          role="option"
          :aria-selected="(chapter.activeVariantId || '') === option.id"
          @click="choose(option.id)"
        >
          <span>{{ option.label }}</span>
          <Icon v-if="(chapter.activeVariantId || '') === option.id" name="check" :size="12" />
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.bba-version-select {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}
.bba-version-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 23px;
  max-width: 190px;
  padding: 0 7px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.11);
  border-radius: 6px;
  background: rgba(var(--bba-ink-rgb), 0.035);
  color: var(--bba-dim);
  font: inherit;
  font-size: 9.5px;
  line-height: 1;
  cursor: pointer;
}
.bba-version-trigger > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-version-trigger:hover {
  border-color: var(--bba-accent-line);
  color: var(--bba-text);
}
.bba-version-pop {
  position: absolute;
  left: 0;
  top: calc(100% + 5px);
  z-index: 8;
  width: max-content;
  min-width: 150px;
  max-width: min(260px, calc(100vw - 48px));
  max-height: 220px;
  overflow: auto;
  padding: 5px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 10px;
  background: var(--bba-panel-solid);
  box-shadow: 0 16px 36px -16px rgba(0, 0, 0, 0.55);
}
.bba-version-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--bba-text);
  font: inherit;
  font-size: 10.5px;
  text-align: left;
  cursor: pointer;
}
.bba-version-option:hover {
  background: rgba(var(--bba-ink-rgb), 0.06);
}
.bba-version-option.is-on {
  background: var(--bba-accent-soft);
  color: var(--bba-accent);
}
.bba-version-option > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-version-pop-enter-active,
.bba-version-pop-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}
.bba-version-pop-enter-from,
.bba-version-pop-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}
</style>
