<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { hostDocument } from '@/core/env';
import Icon from './Icon.vue';

const props = defineProps<{
  modelValue: string;
  characters: Array<{ name: string; count: number }>;
  total: number;
}>();
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>();

const root = ref<HTMLElement>();
const open = ref(false);

const currentName = computed(() =>
  props.modelValue === '__all__' ? '全部角色' : props.modelValue,
);

function toggle(): void {
  open.value = !open.value;
}

function select(name: string): void {
  emit('update:modelValue', name);
  open.value = false;
}

function onDocPointerDown(e: PointerEvent): void {
  if (!open.value) return;
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
}

onMounted(() => hostDocument.addEventListener('pointerdown', onDocPointerDown, true));
onBeforeUnmount(() => hostDocument.removeEventListener('pointerdown', onDocPointerDown, true));
</script>

<template>
  <div ref="root" class="bba-cmenu">
    <button class="bba-cmenu-btn" type="button" :aria-expanded="open" @click.stop="toggle">
      <Icon name="user" :size="14" />
      <span class="bba-cmenu-label">{{ currentName }}</span>
      <Icon name="chevronDown" :size="12" />
    </button>
    <Transition name="bba-cmenu">
      <div v-if="open" class="bba-cmenu-pop">
        <button type="button" :class="{ 'is-on': modelValue === '__all__' }" @click="select('__all__')">
          <span>全部角色</span>
          <em>{{ total }}</em>
        </button>
        <button
          v-for="c in characters"
          :key="c.name"
          type="button"
          :class="{ 'is-on': modelValue === c.name }"
          @click="select(c.name)"
        >
          <span>{{ c.name }}</span>
          <em>{{ c.count }}</em>
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.bba-cmenu {
  position: relative;
  flex: none;
}
.bba-cmenu-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  max-width: 168px;
  padding: 0 11px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.08);
  border-radius: var(--bba-radius-btn, 12px);
  background: rgba(var(--bba-ink-rgb), 0.045);
  color: rgba(var(--bba-ink-rgb), 0.72);
  font-size: 11.5px;
  cursor: pointer;
  transition: background 0.2s ease;
}
.bba-cmenu-btn:hover {
  background: rgba(var(--bba-ink-rgb), 0.09);
}
.bba-cmenu-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-cmenu-pop {
  position: absolute;
  left: 0;
  top: calc(100% + 6px);
  z-index: 30;
  width: 218px;
  max-height: min(52vh, 420px);
  overflow: auto;
  padding: 5px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 12px;
  background: var(--bba-panel-solid);
  box-shadow: var(--bba-shadow-panel);
}
.bba-cmenu-pop button {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 9px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: rgba(var(--bba-ink-rgb), 0.72);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.bba-cmenu-pop button:hover {
  background: rgba(var(--bba-ink-rgb), 0.07);
}
.bba-cmenu-pop button.is-on {
  color: var(--bba-text-strong);
  background: var(--bba-accent-soft);
}
.bba-cmenu-pop em {
  font-style: normal;
  font-size: 10px;
  color: rgba(var(--bba-ink-rgb), 0.34);
  font-variant-numeric: tabular-nums;
}
.bba-cmenu-enter-active,
.bba-cmenu-leave-active {
  transition: opacity 0.18s ease, transform 0.22s var(--bba-ease);
}
.bba-cmenu-enter-from,
.bba-cmenu-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
