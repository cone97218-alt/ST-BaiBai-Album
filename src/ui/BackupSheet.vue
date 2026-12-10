<script setup lang="ts">
import { computed, ref } from 'vue';
import { album } from '@/state/album';
import {
  applyBackup,
  downloadBackup,
  parseBackup,
  readTextFile,
  type BackupPayload,
} from '@/state/backup';
import { scroll, chapterTotalPageCount } from '@/state/scroll';
import Icon from './Icon.vue';
import { showToast } from './uiState';

const emit = defineEmits<{ (e: 'close'): void }>();

const fileEl = ref<HTMLInputElement>();
const parsed = ref<BackupPayload | null>(null);
const mode = ref<'merge' | 'replace'>('merge');
const busy = ref(false);
const error = ref('');
const fileError = ref('');
const exportedNote = ref('');

const currentWorks = computed(() => scroll.works.length);
const currentPages = computed(() =>
  scroll.works.reduce(
    (sum, work) => sum + work.chapters.reduce((n, chapter) => n + chapterTotalPageCount(chapter), 0),
    0,
  ),
);
const incomingPages = computed(() =>
  parsed.value
    ? parsed.value.works.reduce((sum: number, work: any) => {
        const chapters = Array.isArray(work?.chapters) ? work.chapters : [];
        return (
          sum +
          chapters.reduce((n: number, chapter: any) => {
            const pages = Array.isArray(chapter?.pages) ? chapter.pages.length : 0;
            const variants = Array.isArray(chapter?.variants)
              ? chapter.variants.reduce((m: number, variant: any) => m + (Array.isArray(variant?.pages) ? variant.pages.length : 0), 0)
              : 0;
            return n + pages + variants;
          }, 0)
        );
      }, 0)
    : 0,
);

function pickFile(): void {
  fileEl.value?.click();
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  busy.value = true;
  fileError.value = '';
  error.value = '';
  parsed.value = null;
  try {
    const text = await readTextFile(file);
    parsed.value = parseBackup(text);
    mode.value = 'merge';
  } catch (e) {
    fileError.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

function doExport(): void {
  try {
    const payload = downloadBackup();
    exportedNote.value = `${payload.works.length} 本画卷 · ${payload.favorites.length} 个收藏`;
    showToast('备份文件已开始下载', 'success');
  } catch (e) {
    error.value = `导出失败：${e instanceof Error ? e.message : String(e)}`;
  }
}

async function run(): Promise<void> {
  const payload = parsed.value;
  if (!payload || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await applyBackup(payload, mode.value);
    const { works } = result;
    const extra = works.skipped ? `，跳过 ${works.skipped} 本重复` : '';
    const favNote = result.favorites ? `，${result.favorites} 个收藏` : '';
    showToast(
      mode.value === 'replace'
        ? `已恢复 ${works.works} 本画卷、${works.pages} 页${favNote}`
        : `已合并 ${works.works} 本画卷、${works.chapters} 话、${works.pages} 页${extra}${favNote}`,
      'success',
      7000,
    );
    emit('close');
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="bba-backup-scrim" @click.self="emit('close')">
    <section class="bba-backup" role="dialog" aria-label="备份与恢复">
      <header class="bba-backup-head">
        <span class="bba-backup-icon"><Icon name="download" :size="17" /></span>
        <div>
          <h2>备份与恢复</h2>
          <p>只备份画卷目录和收藏；图片本体仍然在柏宝绘的图库里。</p>
        </div>
        <button class="bba-backup-x" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="16" />
        </button>
      </header>

      <div class="bba-backup-stat">
        当前：{{ currentWorks }} 本画卷 · {{ currentPages }} 页 · {{ album.favorites.length }} 个收藏
      </div>

      <section class="bba-backup-block">
        <h3>导出</h3>
        <p>下载一个 JSON 文件。换浏览器、清缓存或重装酒馆前先导一份。</p>
        <button class="bba-backup-btn is-primary" type="button" @click="doExport">
          <Icon name="download" :size="15" /> 导出备份
        </button>
        <small v-if="exportedNote" class="bba-backup-done">已导出：{{ exportedNote }}</small>
      </section>

      <section class="bba-backup-block">
        <h3>导入</h3>
        <p>选择之前导出的 JSON。图片文件不会跟着移动，仍然指向原来的图库目录。</p>
        <input ref="fileEl" class="bba-backup-file" type="file" accept=".json,application/json" @change="onFile" />
        <button class="bba-backup-btn" type="button" :disabled="busy" @click="pickFile">
          <Icon name="jump" :size="15" /> 选择备份文件
        </button>
        <small v-if="fileError" class="bba-backup-error">{{ fileError }}</small>

        <div v-if="parsed" class="bba-backup-preview">
          <strong>{{ parsed.works.length }} 本画卷 · 约 {{ incomingPages }} 页</strong>
          <small>
            导出时间 {{ parsed.exportedAt ? new Date(parsed.exportedAt).toLocaleString() : '未知' }}
            <template v-if="parsed.appVersion"> · v{{ parsed.appVersion }}</template>
            · {{ parsed.favorites.length }} 个收藏
          </small>

          <div class="bba-backup-modes">
            <button
              class="bba-backup-mode"
              type="button"
              :class="{ 'is-on': mode === 'merge' }"
              @click="mode = 'merge'"
            >
              <strong>合并导入</strong>
              <small>保留现有画卷，只追加备份里新的；同一本不会重复。</small>
            </button>
            <button
              class="bba-backup-mode is-danger"
              type="button"
              :class="{ 'is-on': mode === 'replace' }"
              @click="mode = 'replace'"
            >
              <strong>覆盖导入</strong>
              <small>用备份替换当前 {{ currentWorks }} 本画卷，不可撤销。</small>
            </button>
          </div>

          <button class="bba-backup-btn is-primary" type="button" :disabled="busy" @click="run">
            {{ busy ? '正在导入…' : mode === 'replace' ? '覆盖并恢复' : '合并导入' }}
          </button>
        </div>
      </section>

      <p v-if="error" class="bba-backup-error">{{ error }}</p>

      <footer class="bba-backup-actions">
        <button type="button" @click="emit('close')">关闭</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bba-backup-scrim {
  position: fixed;
  inset: 0;
  z-index: 100040;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.5);
}
.bba-backup {
  width: min(460px, 100%);
  max-height: 86%;
  overflow: auto;
  padding: 17px;
  border-radius: 18px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
}
.bba-backup-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.bba-backup-icon {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 9px;
  color: var(--bba-accent);
  background: var(--bba-accent-soft);
  border: 1px solid var(--bba-accent-line);
}
.bba-backup-head > div {
  flex: 1;
  min-width: 0;
}
.bba-backup-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 19px;
  font-weight: 600;
}
.bba-backup-head p {
  margin: 3px 0 0;
  color: var(--bba-dim);
  font-size: 10.5px;
  line-height: 1.5;
}
.bba-backup-x {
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
.bba-backup-stat {
  margin: 12px 0 6px;
  padding: 8px 11px;
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-dim);
  font-size: 10px;
  letter-spacing: 0.02em;
}
.bba-backup-block {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid rgba(var(--bba-ink-rgb), 0.07);
}
.bba-backup-block h3 {
  margin: 0 0 3px;
  font-size: 12.5px;
  font-weight: 600;
}
.bba-backup-block p {
  margin: 0 0 9px;
  color: var(--bba-dim);
  font-size: 10px;
  line-height: 1.6;
}
.bba-backup-file {
  display: none;
}
.bba-backup-btn {
  min-height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 13px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.045);
  color: var(--bba-text);
  font-size: 11.5px;
  cursor: pointer;
}
.bba-backup-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.bba-backup-btn.is-primary {
  background: var(--bba-strong-bg);
  color: var(--bba-strong-text);
  border-color: transparent;
  font-weight: 600;
}
.bba-backup-done {
  display: block;
  margin-top: 7px;
  color: var(--bba-accent);
  font-size: 10px;
}
.bba-backup-error {
  display: block;
  margin: 9px 0 0;
  color: #ff9a92;
  font-size: 10.5px;
  line-height: 1.6;
}
.bba-backup-preview {
  margin-top: 11px;
  padding: 11px;
  border-radius: 10px;
  border: 1px solid var(--bba-accent-line);
  background: var(--bba-accent-soft);
}
.bba-backup-preview strong {
  display: block;
  font-size: 12px;
  font-weight: 600;
}
.bba-backup-preview small {
  display: block;
  margin-top: 3px;
  color: var(--bba-dim);
  font-size: 9.5px;
  line-height: 1.6;
}
.bba-backup-modes {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 10px 0;
}
.bba-backup-mode {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 9px 10px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 9px;
  background: transparent;
  color: var(--bba-text);
  text-align: left;
  cursor: pointer;
}
.bba-backup-mode strong {
  font-size: 11.5px;
  font-weight: 600;
}
.bba-backup-mode small {
  color: var(--bba-dim);
  font-size: 9.5px;
  line-height: 1.5;
}
.bba-backup-mode.is-on {
  border-color: var(--bba-accent-line);
  background: var(--bba-accent-soft);
}
.bba-backup-mode.is-danger strong {
  color: #ff9a92;
}
.bba-backup-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 13px;
}
.bba-backup-actions button {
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
