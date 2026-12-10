<script setup lang="ts">
import { computed } from 'vue';
import {
  chapterDisplayTitle,
  chapterTotalPageCount,
  chapterVersionCount,
  chapterVersionLabel,
  type ScrollChapter,
  type ScrollWork,
} from '@/state/scroll';
import Icon from './Icon.vue';

const props = defineProps<{ work: ScrollWork; chapter: ScrollChapter }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'delete-current'): void;
  (e: 'delete-all'): void;
}>();

const totalPages = computed(() => chapterTotalPageCount(props.chapter));
const versionCount = computed(() => chapterVersionCount(props.chapter));
const currentLabel = computed(() => chapterVersionLabel(props.chapter));
const currentPages = computed(
  () =>
    props.chapter.variants?.find((variant) => variant.id === props.chapter.activeVariantId)?.pages
      .length ?? props.chapter.pages.length,
);
const currentDescription = computed(() => {
  if (versionCount.value <= 1) return '这是唯一版本，会删除整话。';
  if (!props.chapter.activeVariantId) {
    return '会移除原版，并把另一个版本提为新原版；其它版本保留。';
  }
  return '只移除当前选中的版本，其它版本保留。';
});
</script>

<template>
  <div class="bba-del-scrim" @click.self="emit('close')">
    <section class="bba-del" role="dialog" aria-label="删除这一话">
      <header class="bba-del-head">
        <span class="bba-del-icon"><Icon name="trash" :size="17" /></span>
        <div>
          <h2>删除「{{ chapterDisplayTitle(work, chapter) }}」</h2>
          <p>先选删除范围。图片都不会立刻从柏宝汇删除。</p>
        </div>
        <button class="bba-del-x" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="16" />
        </button>
      </header>

      <div class="bba-del-current">
        <span>当前版本</span>
        <strong>{{ currentLabel }}</strong>
        <small>{{ currentPages }} 页 · 共 {{ versionCount }} 个版本 / {{ totalPages }} 页</small>
      </div>

      <button class="bba-del-choice" type="button" @click="emit('delete-current')">
        <strong>删除当前版本</strong>
        <small>{{ currentDescription }}</small>
      </button>

      <button class="bba-del-choice is-danger" type="button" @click="emit('delete-all')">
        <strong>删除所有版本</strong>
        <small>整话从画卷移走；图片仍留在柏宝汇，之后「找回图片」会跳过这些图。</small>
      </button>

      <footer class="bba-del-actions">
        <button type="button" @click="emit('close')">取消</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bba-del-scrim {
  position: fixed;
  inset: 0;
  z-index: 100040;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.5);
}
.bba-del {
  width: min(460px, 100%);
  padding: 17px;
  border-radius: 18px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
}
.bba-del-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.bba-del-icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: rgba(255, 120, 110, 0.1);
  color: #ff9a92;
}
.bba-del-head > div {
  flex: 1;
  min-width: 0;
}
.bba-del-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 19px;
  font-weight: 600;
  line-height: 1.3;
}
.bba-del-head p {
  margin: 3px 0 0;
  color: var(--bba-dim);
  font-size: 10.5px;
  line-height: 1.5;
}
.bba-del-x {
  width: 28px;
  height: 28px;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-text);
  cursor: pointer;
}
.bba-del-current {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 13px 0 9px;
  padding: 9px 11px;
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
}
.bba-del-current span {
  color: var(--bba-dim);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.bba-del-current strong {
  font-size: 12px;
  font-weight: 600;
}
.bba-del-current small {
  color: var(--bba-dim);
  font-size: 9.5px;
}
.bba-del-choice {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  margin-top: 7px;
  padding: 10px 11px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.11);
  border-radius: 10px;
  background: transparent;
  color: var(--bba-text);
  text-align: left;
  cursor: pointer;
}
.bba-del-choice strong {
  font-size: 12px;
  font-weight: 600;
}
.bba-del-choice small {
  color: var(--bba-dim);
  font-size: 9.5px;
  line-height: 1.5;
}
.bba-del-choice:hover {
  background: rgba(var(--bba-ink-rgb), 0.04);
}
.bba-del-choice.is-danger {
  border-color: rgba(255, 100, 90, 0.24);
}
.bba-del-choice.is-danger strong {
  color: #ff9a92;
}
.bba-del-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 13px;
}
.bba-del-actions button {
  height: 31px;
  padding: 0 14px;
  border: 0;
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: var(--bba-dim);
  font-size: 11px;
  cursor: pointer;
}
</style>
