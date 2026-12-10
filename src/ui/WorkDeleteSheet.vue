<script setup lang="ts">
import { computed } from 'vue';
import {
  chapterTotalPageCount,
  workFolderName,
  type ScrollWork,
} from '@/state/scroll';
import Icon from './Icon.vue';

const props = defineProps<{ work: ScrollWork }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'delete-catalog'): void;
  (e: 'delete-all'): void;
}>();

const totalPages = computed(() =>
  props.work.chapters.reduce((sum, chapter) => sum + chapterTotalPageCount(chapter), 0),
);
</script>

<template>
  <div class="bba-work-del-scrim" @click.self="emit('close')">
    <section class="bba-work-del" role="dialog" aria-label="删除画卷">
      <header class="bba-work-del-head">
        <span class="bba-work-del-icon"><Icon name="trash" :size="17" /></span>
        <div>
          <h2>删除《{{ work.title }}》</h2>
          <p>{{ work.chapters.length }} 话 · {{ totalPages }} 页图片</p>
        </div>
        <button class="bba-work-del-x" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="16" />
        </button>
      </header>

      <div class="bba-work-del-folder">
        <span>图片目录</span>
        <strong>{{ workFolderName(work) }}</strong>
      </div>

      <button class="bba-work-del-choice" type="button" @click="emit('delete-catalog')">
        <strong>只删除画卷</strong>
        <small>目录、话和阅读进度会消失；图片仍留在柏宝绘，磁盘上的目录不动。</small>
      </button>

      <button class="bba-work-del-choice is-danger" type="button" @click="emit('delete-all')">
        <strong>画卷和图片一起删除</strong>
        <small>会从柏宝绘图库真正删掉这 {{ totalPages }} 页和封面，不能恢复。</small>
      </button>

      <footer class="bba-work-del-actions">
        <button type="button" @click="emit('close')">取消</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bba-work-del-scrim {
  position: fixed;
  inset: 0;
  z-index: 100040;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.5);
}
.bba-work-del {
  width: min(460px, 100%);
  padding: 17px;
  border-radius: 18px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
}
.bba-work-del-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.bba-work-del-icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
  background: rgba(255, 120, 110, 0.1);
  color: #ff9a92;
}
.bba-work-del-head > div {
  flex: 1;
  min-width: 0;
}
.bba-work-del-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 19px;
  font-weight: 600;
  line-height: 1.3;
}
.bba-work-del-head p {
  margin: 3px 0 0;
  color: var(--bba-dim);
  font-size: 10.5px;
}
.bba-work-del-x {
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
.bba-work-del-folder {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 13px 0 9px;
  padding: 9px 11px;
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
}
.bba-work-del-folder span {
  color: var(--bba-dim);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.bba-work-del-folder strong {
  font-size: 11px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.bba-work-del-choice {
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
.bba-work-del-choice strong {
  font-size: 12px;
  font-weight: 600;
}
.bba-work-del-choice small {
  color: var(--bba-dim);
  font-size: 9.5px;
  line-height: 1.5;
}
.bba-work-del-choice:hover {
  background: rgba(var(--bba-ink-rgb), 0.04);
}
.bba-work-del-choice.is-danger {
  border-color: rgba(255, 100, 90, 0.24);
}
.bba-work-del-choice.is-danger strong {
  color: #ff9a92;
}
.bba-work-del-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 13px;
}
.bba-work-del-actions button {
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
