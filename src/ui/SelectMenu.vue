<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { hostDocument } from '@/core/env';
import Icon from './Icon.vue';

interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

const props = withDefaults(
  defineProps<{
    modelValue: string;
    options: SelectOption[];
    placeholder?: string;
    disabled?: boolean;
    /** sm 用于表单行内的小下拉；md 是默认尺寸。 */
    size?: 'sm' | 'md';
  }>(),
  { placeholder: '请选择', disabled: false, size: 'md' },
);
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();

const open = ref(false);
const root = ref<HTMLElement>();
const selected = computed(() => props.options.find((option) => option.value === props.modelValue));
const label = computed(() => selected.value?.label || props.placeholder);

function choose(value: string): void {
  emit('update:modelValue', value);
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
  <div ref="root" class="bba-select" :class="{ 'is-sm': size === 'sm' }">
    <button
      class="bba-select-trigger"
      type="button"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      @click="open = !open"
    >
      <span>{{ label }}</span>
      <Icon name="chevronDown" :size="14" />
    </button>

    <Transition name="bba-select-pop">
      <div v-if="open" class="bba-select-pop" role="listbox">
        <button
          v-for="option in options"
          :key="option.value"
          type="button"
          class="bba-select-option"
          :class="{ 'is-on': modelValue === option.value }"
          role="option"
          :aria-selected="modelValue === option.value"
          @click="choose(option.value)"
        >
          <span>
            {{ option.label }}
            <small v-if="option.hint">{{ option.hint }}</small>
          </span>
          <Icon v-if="modelValue === option.value" name="check" :size="13" />
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.bba-select {
  position: relative;
}
.bba-select-trigger {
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
.bba-select-trigger > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-select-trigger:disabled {
  opacity: 0.5;
  cursor: default;
}
.bba-select.is-sm .bba-select-trigger {
  height: 28px;
  padding: 0 8px;
  font-size: 11px;
  border-radius: 8px;
}
.bba-select.is-sm .bba-select-pop {
  max-height: 210px;
}
.bba-select.is-sm .bba-select-option {
  padding: 6px 8px;
  font-size: 11px;
}
.bba-select-pop {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 5px);
  z-index: 12;
  max-height: 240px;
  overflow: auto;
  padding: 5px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 11px;
  background: var(--bba-panel-solid);
  box-shadow: 0 18px 40px -16px rgba(0, 0, 0, 0.55);
}
.bba-select-option {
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
.bba-select-option:hover {
  background: rgba(var(--bba-ink-rgb), 0.06);
}
.bba-select-option.is-on {
  background: var(--bba-accent-soft);
  color: var(--bba-accent);
}
.bba-select-option > span {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-select-option small {
  color: var(--bba-dim);
  font-size: 9px;
}
.bba-select-pop-enter-active,
.bba-select-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}
.bba-select-pop-enter-from,
.bba-select-pop-leave-to {
  opacity: 0;
  transform: translateY(-3px);
}
</style>
