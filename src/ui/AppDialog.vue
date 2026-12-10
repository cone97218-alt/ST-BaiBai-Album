<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { hostWindow } from '@/core/env';
import Icon from './Icon.vue';

const props = withDefaults(
  defineProps<{
    title: string;
    text?: string;
    /** null = 纯确认；字符串 = 带一个输入框 */
    input?: string | null;
    inputLabel?: string;
    confirmText?: string;
    danger?: boolean;
  }>(),
  { text: '', input: null, inputLabel: '', confirmText: '确定', danger: false },
);

const emit = defineEmits<{ (e: 'confirm', value: string): void; (e: 'cancel'): void }>();

const value = ref(props.input ?? '');
const inputEl = ref<HTMLInputElement>();

function confirm(): void {
  emit('confirm', props.input === null ? '' : value.value.trim());
}

function cancel(): void {
  emit('cancel');
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    cancel();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    event.stopPropagation();
    confirm();
  }
}

onMounted(async () => {
  hostWindow.addEventListener('keydown', onKey);
  await nextTick();
  inputEl.value?.focus();
  inputEl.value?.select();
});

onBeforeUnmount(() => {
  hostWindow.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="bba-dialog-scrim" @click.self="cancel">
    <section class="bba-dialog" role="dialog" aria-modal="true" :aria-label="title">
      <header class="bba-dialog-head">
        <span class="bba-dialog-icon" :class="{ 'is-danger': danger }">
          <Icon :name="danger ? 'trash' : 'info'" :size="17" />
        </span>
        <div>
          <h2>{{ title }}</h2>
          <p v-if="text">{{ text }}</p>
        </div>
      </header>

      <label v-if="input !== null" class="bba-dialog-field">
        <span v-if="inputLabel">{{ inputLabel }}</span>
        <input ref="inputEl" v-model="value" type="text" maxlength="40" />
      </label>

      <footer class="bba-dialog-actions">
        <button class="bba-dialog-btn is-quiet" type="button" @click="cancel">取消</button>
        <button
          class="bba-dialog-btn"
          :class="danger ? 'is-danger' : 'is-primary'"
          type="button"
          :disabled="input !== null && !value.trim()"
          @click="confirm"
        >
          {{ confirmText }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bba-dialog-scrim {
  position: fixed;
  inset: 0;
  z-index: 100040;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.5);
}
.bba-dialog {
  width: min(410px, 100%);
  padding: 18px;
  border-radius: 18px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
  animation: bba-dialog-in 0.2s var(--bba-ease);
}
@keyframes bba-dialog-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.985);
  }
}
.bba-dialog-head {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.bba-dialog-icon {
  width: 34px;
  height: 34px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 10px;
  color: var(--bba-accent);
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
}
.bba-dialog-icon.is-danger {
  color: #ff9a92;
  background: rgba(255, 100, 90, 0.1);
  border-color: rgba(255, 100, 90, 0.24);
}
.bba-dialog-head > div {
  min-width: 0;
}
.bba-dialog-head h2 {
  margin: 1px 0 0;
  font-family: var(--bba-serif);
  font-size: 19px;
  font-weight: 600;
}
.bba-dialog-head p {
  margin: 5px 0 0;
  color: var(--bba-dim);
  font-size: 11px;
  line-height: 1.7;
  white-space: pre-wrap;
}
.bba-dialog-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 15px;
}
.bba-dialog-field span {
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-dialog-field input {
  width: 100%;
  height: 36px;
  padding: 0 11px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.bba-dialog-field input:focus {
  border-color: var(--bba-accent-line);
}
.bba-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 7px;
  margin-top: 18px;
}
.bba-dialog-btn {
  height: 32px;
  padding: 0 15px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--bba-strong-bg);
  color: var(--bba-strong-text);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.bba-dialog-btn.is-quiet {
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: var(--bba-dim);
  border-color: rgba(var(--bba-ink-rgb), 0.08);
  font-weight: 400;
}
.bba-dialog-btn.is-danger {
  background: #b83a2f;
  color: #fff;
}
.bba-dialog-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
