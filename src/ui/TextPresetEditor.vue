<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { hostDocument, hostWindow } from '@/core/env';
import {
  createVoicePreset,
  deleteVoicePreset,
  getVoicePreset,
  listVoiceTemplates,
  resetVoicePreset,
  saveVoicePreset,
  type VoicePresetDetail,
  type VoicePresetEntry,
  type VoiceTemplate,
} from '@/core/voiceApi';
import Icon from './Icon.vue';
import SelectMenu from './SelectMenu.vue';
import { showToast } from './uiState';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved', id: string): void;
}>();

const presets = ref<VoiceTemplate[]>([]);
const activeId = ref('');
const detail = ref<VoicePresetDetail | null>(null);
const expanded = ref<Set<string>>(new Set());
const listEl = ref<HTMLElement>();
const dragId = ref('');
const dragIndex = ref(-1);
const dragOver = ref(-1);
const dragOffset = ref(0);
const dragHeight = ref(0);
let dragStartY = 0;
const renamingId = ref('');
const renameDraft = ref('');
const error = ref('');
const busy = ref(false);
const dirty = ref(false);

const MARKER_LABEL: Record<string, string> = {
  charCard: '角色卡',
  persona: '用户描述',
  worldInfo: '世界书',
  library: '历史上下文',
  history: '最近正文',
  latest: '最新正文',
  target: '本集要求',
  request: '本集要求（旧）',
};

const MARKER_HINT: Record<string, string> = {
  charCard: '动态注入当前聊天激活的角色卡设定（描述 / 性格 / 情景）。',
  persona: '动态注入用户人设与主角描述（如有）。',
  worldInfo: '动态扫描最近楼层激活的世界书条目。',
  library: '柏宝书的压缩历史摘要（正常记忆注入同一套节点）；不是最近楼层原文。',
  history: '当前最新一楼之前的 N 楼正文原文（含这些楼之间的 user 楼），不含最新一楼。',
  latest: '当前最新一楼本身（通常是角色刚发的回复）；单独一格，方便你决定要不要带。',
  target: '动态插入你在新建页输入的本集要求 + 变化种子；不是最近正文，也不是固定文本。',
  request: '旧版名字，等同「本集要求」。',
};

const presetOptions = computed(() =>
  presets.value.map(item => ({
    value: item.id,
    label: `${item.builtin ? '[官方] ' : '[自定义] '}${item.name}`,
  })),
);

const outputOptions = [{ value: 'json', label: '结构化 JSON 文稿（留声必需）' }];

const roleOptions = [
  { value: 'system', label: 'System' },
  { value: 'user', label: 'User' },
  { value: 'assistant', label: 'Assistant' },
];

function variantOptions(entry: VoicePresetEntry) {
  return (entry.variants ?? []).map(item => ({ value: item.id, label: item.label }));
}

function refreshList(): void {
  presets.value = listVoiceTemplates();
}

function load(id: string): void {
  const found = getVoicePreset(id);
  if (!found) {
    error.value = '读不到这套文字预设';
    return;
  }
  activeId.value = found.id;
  // 留声的播放器只吃 lines JSON；纯文本预设在这里没有意义，统一按 JSON 处理。
  found.output = 'json';
  detail.value = found;
  expanded.value = new Set();
  renamingId.value = '';
  error.value = '';
  dirty.value = false;
}

function openEditor(): void {
  refreshList();
  const active = presets.value.find(item => item.active) ?? presets.value[0];
  if (active) load(active.id);
  else error.value = '柏宝绘里还没有文字预设，请先更新柏宝绘';
}

watch(
  () => props.open,
  open => {
    if (open) openEditor();
  },
  { immediate: true },
);

function markDirty(): void {
  dirty.value = true;
}

function onSelect(id: string): void {
  if (!id || id === activeId.value) return;
  if (dirty.value && !hostWindow.confirm('当前预设还有未保存的修改，确定切换？')) return;
  load(id);
}

function addEntry(kind: 'text' | 'variant'): void {
  if (!detail.value) return;
  const id = `custom_${kind}_${Date.now()}`;
  const entry: VoicePresetEntry =
    kind === 'text'
      ? {
          id,
          name: `自定义规则 ${detail.value.entries.filter(item => !item.builtin).length + 1}`,
          enabled: true,
          role: 'system',
          kind: 'text',
          content: '',
          builtin: false,
        }
      : {
          id,
          name: `自定义变体 ${detail.value.entries.filter(item => !item.builtin && item.kind === 'variant').length + 1}`,
          enabled: true,
          role: 'system',
          kind: 'variant',
          builtin: false,
          variantKey: id,
          activeVariantId: 'off',
          variants: [
            { id: 'off', label: '不启用', content: '' },
            { id: 'alt', label: '备选一', content: '' },
          ],
        };
  detail.value.entries.push(entry);
  expanded.value.add(id);
  dirty.value = true;
}

function removeEntry(index: number): void {
  if (!detail.value) return;
  const entry = detail.value.entries[index];
  if (!entry || entry.builtin) return;
  detail.value.entries.splice(index, 1);
  expanded.value.delete(entry.id);
  dirty.value = true;
}

function entryElement(id: string): HTMLElement | null {
  return listEl.value?.querySelector<HTMLElement>(`[data-entry-id="${id}"]`) ?? null;
}

function startDrag(entry: VoicePresetEntry, index: number, event: PointerEvent): void {
  if (!detail.value) return;
  dragId.value = entry.id;
  dragIndex.value = index;
  dragOver.value = index;
  dragStartY = event.clientY;
  dragOffset.value = 0;
  dragHeight.value = entryElement(entry.id)?.getBoundingClientRect().height ?? 0;
  listEl.value?.classList.add('is-dragging');
  hostWindow.addEventListener('pointermove', onDragMove);
  hostWindow.addEventListener('pointerup', endDrag, { once: true });
  hostWindow.addEventListener('pointercancel', endDrag, { once: true });
}

function onDragMove(event: PointerEvent): void {
  if (!dragId.value || !detail.value) return;
  event.preventDefault();
  dragOffset.value = event.clientY - dragStartY;
  const list = listEl.value;
  if (list) {
    const rect = list.getBoundingClientRect();
    const edge = 44;
    if (event.clientY < rect.top + edge) list.scrollTop -= 10;
    else if (event.clientY > rect.bottom - edge) list.scrollTop += 10;
  }
  const hit = hostDocument
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-entry-id]');
  const id = hit?.dataset.entryId;
  if (!id) return;
  const index = detail.value.entries.findIndex(entry => entry.id === id);
  if (index >= 0) dragOver.value = index;
}

function endDrag(): void {
  hostWindow.removeEventListener('pointermove', onDragMove);
  listEl.value?.classList.remove('is-dragging');
  if (detail.value && dragIndex.value >= 0 && dragOver.value >= 0 && dragIndex.value !== dragOver.value) {
    const [moved] = detail.value.entries.splice(dragIndex.value, 1);
    detail.value.entries.splice(dragOver.value, 0, moved);
    dirty.value = true;
  }
  dragId.value = '';
  dragIndex.value = -1;
  dragOver.value = -1;
  dragOffset.value = 0;
  dragHeight.value = 0;
}

function entryStyle(entry: VoicePresetEntry, index: number): Record<string, string> | undefined {
  if (entry.id === dragId.value) {
    return {
      transform: `translateY(${dragOffset.value}px)`,
      zIndex: '6',
      opacity: '0.98',
      transition: 'none',
    };
  }
  if (dragIndex.value < 0) return undefined;
  const step = dragHeight.value + 6;
  if (dragIndex.value < dragOver.value && index > dragIndex.value && index <= dragOver.value) {
    return { transform: `translateY(-${step}px)` };
  }
  if (dragIndex.value > dragOver.value && index >= dragOver.value && index < dragIndex.value) {
    return { transform: `translateY(${step}px)` };
  }
  return undefined;
}

function toggleExpanded(id: string): void {
  const next = new Set(expanded.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expanded.value = next;
}

function startRename(entry: VoicePresetEntry): void {
  renamingId.value = entry.id;
  renameDraft.value = entry.name;
}

function saveRename(): void {
  if (!detail.value || !renamingId.value) return;
  const entry = detail.value.entries.find(item => item.id === renamingId.value);
  if (entry && renameDraft.value.trim()) {
    entry.name = renameDraft.value.trim();
    dirty.value = true;
  }
  renamingId.value = '';
}

function activeVariant(entry: VoicePresetEntry) {
  return entry.variants?.find(item => item.id === entry.activeVariantId) ?? entry.variants?.[0];
}

function setActiveVariant(entry: VoicePresetEntry, value: string): void {
  entry.activeVariantId = value;
  markDirty();
}

function variantContent(entry: VoicePresetEntry): string {
  return activeVariant(entry)?.content ?? '';
}

function setVariantContent(entry: VoicePresetEntry, event: Event): void {
  const variant = activeVariant(entry);
  if (!variant) return;
  variant.content = (event.target as HTMLTextAreaElement).value;
  dirty.value = true;
}

function addVariantOption(entry: VoicePresetEntry): void {
  if (!entry.variants) entry.variants = [];
  const id = `v_${Date.now()}`;
  entry.variants.push({ id, label: `选项 ${entry.variants.length + 1}`, content: '' });
  entry.activeVariantId = id;
  dirty.value = true;
}

function removeVariantOption(entry: VoicePresetEntry): void {
  if (!entry.variants || entry.variants.length <= 1) return;
  const index = entry.variants.findIndex(item => item.id === entry.activeVariantId);
  entry.variants.splice(index >= 0 ? index : entry.variants.length - 1, 1);
  entry.activeVariantId = entry.variants[0]?.id ?? '';
  dirty.value = true;
}

function create(): void {
  const created = createVoicePreset('新的文字预设');
  refreshList();
  load(created.id);
  showToast('已新建文字预设', 'success');
}

function clone(): void {
  if (!detail.value) return;
  const created = createVoicePreset(`${detail.value.name} 副本`, detail.value.id);
  refreshList();
  load(created.id);
  showToast('已克隆文字预设', 'success');
}

function remove(): void {
  if (!detail.value) return;
  if (detail.value.builtin) {
    showToast('官方内置预设不能删除，可以克隆一份再改', 'warning');
    return;
  }
  if (!hostWindow.confirm(`删除文字预设「${detail.value.name}」？`)) return;
  deleteVoicePreset(detail.value.id);
  refreshList();
  const next = presets.value[0];
  if (next) load(next.id);
  else detail.value = null;
  showToast('文字预设已删除', 'info');
}

function reset(): void {
  if (!detail.value) return;
  if (!hostWindow.confirm('把条目恢复成出厂默认？你自己的改动会丢失。')) return;
  const restored = resetVoicePreset(detail.value.id);
  if (!restored) {
    showToast('自定义预设没有出厂默认；需要回到内置模板请新建一个', 'warning');
    return;
  }
  load(restored.id);
  showToast('已恢复默认条目', 'success');
}

function save(): void {
  if (!detail.value) return;
  busy.value = true;
  error.value = '';
  try {
    const saved = saveVoicePreset(
      {
        ...detail.value,
        name: detail.value.name.trim() || '未命名文字预设',
      },
      true,
    );
    detail.value = saved;
    activeId.value = saved.id;
    dirty.value = false;
    refreshList();
    emit('saved', saved.id);
    showToast('文字预设已保存', 'success');
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    busy.value = false;
  }
}

function close(): void {
  if (dirty.value && !hostWindow.confirm('还有未保存的修改，确定关闭？')) return;
  emit('close');
}
</script>

<template>
  <div v-if="open" class="bba-tpe-scrim" @click.self="close">
    <section class="bba-tpe" role="dialog" aria-modal="true" aria-label="文字预设编辑器">
      <header class="bba-tpe-head">
        <div class="bba-tpe-head-main">
          <strong>文字预设</strong>
          <span>和柏宝绘共用同一套条目模型，保存后立刻生效</span>
        </div>
        <div class="bba-tpe-head-actions">
          <div v-if="presets.length" class="bba-tpe-preset-select">
            <SelectMenu :model-value="activeId" :options="presetOptions" size="sm" @update:model-value="onSelect" />
          </div>
          <button type="button" class="bba-tpe-icon" aria-label="关闭" @click="close">
            <Icon name="close" :size="16" />
          </button>
        </div>
      </header>

      <div class="bba-tpe-toolbar">
        <button type="button" class="bba-tpe-btn" @click="create"><Icon name="plus" :size="13" /> 新建</button>
        <button type="button" class="bba-tpe-btn" @click="clone"><Icon name="copy" :size="13" /> 克隆</button>
        <button type="button" class="bba-tpe-btn" @click="reset"><Icon name="undo" :size="13" /> 重置</button>
        <button
          type="button"
          class="bba-tpe-btn is-danger"
          :disabled="detail?.builtin"
          @click="remove"
        >
          <Icon name="trash" :size="13" /> 删除
        </button>
        <span class="bba-tpe-spacer" />
        <button type="button" class="bba-tpe-btn is-primary" :disabled="!dirty || busy" @click="save">
          {{ busy ? '保存中…' : dirty ? '保存修改' : '已保存' }}
        </button>
      </div>

      <div v-if="detail" class="bba-tpe-meta">
        <label>
          <span>名称</span>
          <input v-model="detail.name" type="text" maxlength="40" @input="markDirty" />
        </label>
        <label>
          <span>输出</span>
          <SelectMenu
            v-model="detail.output"
            :options="outputOptions"
            size="sm"
            @update:model-value="markDirty"
          />
        </label>
        <span v-if="detail.builtin" class="bba-tpe-badge">官方内置</span>
        <span v-else class="bba-tpe-badge is-custom">自定义</span>
      </div>

      <div v-if="detail" ref="listEl" class="bba-tpe-list">
        <article
          v-for="(entry, index) in detail.entries"
          :key="entry.id"
          :data-entry-id="entry.id"
          class="bba-tpe-entry"
          :class="{ 'is-off': !entry.enabled, 'is-dragging': dragId === entry.id }"
          :style="entryStyle(entry, index)"
        >
          <div class="bba-tpe-entry-head" @click="toggleExpanded(entry.id)">
            <button
              type="button"
              class="bba-tpe-drag"
              aria-label="拖动排序"
              title="按住拖动排序"
              @pointerdown.stop.prevent="startDrag(entry, index, $event)"
              @click.stop
            >
              <Icon name="drag" :size="13" />
            </button>
            <input v-model="entry.enabled" type="checkbox" class="bba-tpe-check" @click.stop @change="markDirty" />

            <div class="bba-tpe-entry-title">
              <template v-if="renamingId === entry.id">
                <input
                  v-model="renameDraft"
                  class="bba-tpe-rename"
                  type="text"
                  @click.stop
                  @blur="saveRename"
                  @keydown.enter.prevent="saveRename"
                />
              </template>
              <template v-else>
                <span>{{ entry.name }}</span>
                <button
                  v-if="!entry.builtin"
                  type="button"
                  class="bba-tpe-mini"
                  aria-label="重命名"
                  @click.stop="startRename(entry)"
                >
                  <Icon name="edit" :size="11" />
                </button>
              </template>
            </div>

            <span class="bba-tpe-tag">{{ entry.role }}</span>
            <span class="bba-tpe-tag is-kind">
              {{ entry.kind === 'text' ? '文本' : entry.kind === 'variant' ? '变体' : '动态' }}
            </span>

            <div class="bba-tpe-entry-actions" @click.stop>
              <button
                v-if="!entry.builtin"
                type="button"
                class="bba-tpe-mini is-danger"
                aria-label="删除条目"
                @click="removeEntry(index)"
              >
                <Icon name="trash" :size="12" />
              </button>
              <button
                type="button"
                class="bba-tpe-mini"
                :aria-label="expanded.has(entry.id) ? '收起' : '展开'"
                @click="toggleExpanded(entry.id)"
              >
                <Icon :name="expanded.has(entry.id) ? 'chevronUp' : 'chevronDown'" :size="12" />
              </button>
            </div>
          </div>

          <div v-if="expanded.has(entry.id)" class="bba-tpe-entry-body">
            <template v-if="entry.kind === 'text'">
              <label class="bba-tpe-row">
                <span>消息角色</span>
                <SelectMenu
                  v-model="entry.role"
                  :options="roleOptions"
                  size="sm"
                  @update:model-value="markDirty"
                />
              </label>
              <textarea
                v-model="entry.content"
                class="bba-tpe-textarea"
                rows="8"
                placeholder="输入提示词文本…"
                @input="markDirty"
              />
            </template>

            <template v-else-if="entry.kind === 'variant'">
              <div class="bba-tpe-row">
                <span>选项</span>
                <SelectMenu
                  :model-value="entry.activeVariantId || ''"
                  :options="variantOptions(entry)"
                  size="sm"
                  @update:model-value="setActiveVariant(entry, $event)"
                />
                <button type="button" class="bba-tpe-mini" aria-label="新增选项" @click="addVariantOption(entry)">
                  <Icon name="plus" :size="12" />
                </button>
                <button
                  type="button"
                  class="bba-tpe-mini is-danger"
                  aria-label="删除当前选项"
                  :disabled="(entry.variants?.length ?? 0) <= 1"
                  @click="removeVariantOption(entry)"
                >
                  <Icon name="trash" :size="12" />
                </button>
              </div>
              <textarea
                class="bba-tpe-textarea"
                rows="8"
                placeholder="这个选项生效时发送的内容；留空 = 不占消息位"
                :value="variantContent(entry)"
                @input="setVariantContent(entry, $event)"
              />
            </template>

            <template v-else>
              <div class="bba-tpe-marker">
                <div class="bba-tpe-row">
                  <span>动态插槽</span>
                  <strong>{{ MARKER_LABEL[entry.markerKey || ''] || entry.markerKey }}</strong>
                </div>
                <p>{{ MARKER_HINT[entry.markerKey || ''] || '运行时由柏宝绘填入。' }}</p>
                <p class="bba-tpe-marker-note">这是生成时才填入的占位，不是固定文本，也不能在这里改内容。</p>
              </div>
            </template>
          </div>
        </article>

        <div class="bba-tpe-add">
          <button type="button" class="bba-tpe-btn" @click="addEntry('text')">
            <Icon name="plus" :size="13" /> 添加文本条目
          </button>
          <button type="button" class="bba-tpe-btn" @click="addEntry('variant')">
            <Icon name="plus" :size="13" /> 添加变体条目
          </button>
        </div>
      </div>

      <p v-if="error" class="bba-tpe-error">{{ error }}</p>
      <footer class="bba-tpe-foot">
        <span>文本条目常驻生效；变体条目只有当前选中项生效。「动态」条目由柏宝绘在生成时填入。</span>
        <button type="button" class="bba-tpe-btn" @click="close">关闭</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bba-tpe-scrim {
  position: fixed;
  inset: 0;
  z-index: 120000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.56);
  backdrop-filter: blur(3px);
}
.bba-tpe {
  width: min(880px, 100%);
  height: min(86vh, 900px);
  max-height: min(86vh, 900px);
  display: flex;
  flex-direction: column;
  border-radius: 18px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  overflow: hidden;
}
.bba-tpe-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--bba-line);
}
.bba-tpe-head-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bba-tpe-head-main strong {
  font-size: 15px;
  color: var(--bba-text-strong);
}
.bba-tpe-head-main span {
  font-size: 10.5px;
  color: var(--bba-dim);
}
.bba-tpe-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bba-tpe-select,
.bba-tpe-meta input,
.bba-tpe-meta select,
.bba-tpe-row select,
.bba-tpe-rename {
  border: 1px solid var(--bba-panel-border);
  border-radius: 8px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 11.5px;
  padding: 5px 7px;
  max-width: 220px;
}
.bba-tpe-preset-select {
  width: 190px;
}
.bba-tpe-meta :deep(.bba-select) {
  min-width: 150px;
}
.bba-tpe-row :deep(.bba-select) {
  min-width: 116px;
}
.bba-tpe-icon {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-dim);
  cursor: pointer;
}
.bba-tpe-toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--bba-line);
  background: rgba(var(--bba-ink-rgb), 0.02);
  flex-wrap: wrap;
}
.bba-tpe-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 8px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 11.5px;
  padding: 5px 9px;
  cursor: pointer;
}
.bba-tpe-btn.is-primary {
  background: var(--bba-accent);
  border-color: transparent;
  color: var(--bba-strong-text);
  font-weight: 600;
}
.bba-tpe-btn.is-danger {
  color: var(--bba-danger);
}
.bba-tpe-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.bba-tpe-spacer {
  flex: 1;
}
.bba-tpe-meta {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 16px;
  border-bottom: 1px solid var(--bba-line);
  flex-wrap: wrap;
}
.bba-tpe-meta label,
.bba-tpe-row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-tpe-badge {
  margin-left: auto;
  font-size: 10px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(125, 146, 125, 0.16);
  color: #7d927d;
}
.bba-tpe-badge.is-custom {
  background: rgba(var(--bba-ink-rgb), 0.07);
  color: var(--bba-dim);
}
.bba-tpe-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bba-tpe-entry {
  flex: none;
  border: 1px solid var(--bba-panel-border);
  border-radius: 10px;
  background: rgba(var(--bba-ink-rgb), 0.025);
  overflow: hidden;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}
.bba-tpe-entry.is-dragging {
  border-color: var(--bba-accent-line);
  box-shadow: 0 18px 40px -18px rgba(0, 0, 0, 0.6);
  pointer-events: none;
}
.bba-tpe-list.is-dragging {
  cursor: grabbing;
  user-select: none;
}
.bba-tpe-drag {
  flex: none;
  width: 20px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(var(--bba-ink-rgb), 0.32);
  cursor: grab;
  touch-action: none;
}
.bba-tpe-drag:hover {
  background: rgba(var(--bba-ink-rgb), 0.07);
  color: var(--bba-text);
}
.bba-tpe-drag:active {
  cursor: grabbing;
}
.bba-tpe-entry.is-off {
  opacity: 0.55;
}
.bba-tpe-entry-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  cursor: pointer;
}
.bba-tpe-check {
  flex: none;
}
.bba-tpe-entry-title {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--bba-text);
  overflow: hidden;
}
.bba-tpe-entry-title > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-tpe-tag {
  flex: none;
  font-size: 9.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-dim);
}
.bba-tpe-tag.is-kind {
  color: #7d927d;
  background: rgba(125, 146, 125, 0.16);
}
.bba-tpe-entry-actions {
  flex: none;
  display: flex;
  gap: 2px;
}
.bba-tpe-mini {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--bba-dim);
  cursor: pointer;
}
.bba-tpe-mini:hover {
  background: rgba(var(--bba-ink-rgb), 0.07);
  color: var(--bba-text);
}
.bba-tpe-mini.is-danger:hover {
  color: var(--bba-danger);
}
.bba-tpe-mini:disabled {
  opacity: 0.3;
  cursor: default;
}
.bba-tpe-entry-body {
  padding: 0 10px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.bba-tpe-textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 110px;
  resize: vertical;
  border: 1px solid var(--bba-panel-border);
  border-radius: 8px;
  background: rgba(var(--bba-ink-rgb), 0.03);
  color: var(--bba-text);
  font: inherit;
  font-size: 12px;
  line-height: 1.6;
  padding: 8px 9px;
}
.bba-tpe-textarea:focus {
  outline: none;
  border-color: var(--bba-accent-line);
}
.bba-tpe-marker {
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-tpe-marker p {
  margin: 5px 0 0;
  line-height: 1.6;
}
.bba-tpe-marker-note {
  font-size: 10px;
  opacity: 0.72;
}
.bba-tpe-add {
  display: flex;
  gap: 6px;
  padding: 4px 0 2px;
}
.bba-tpe-error {
  flex: none;
  margin: 0;
  padding: 8px 16px;
  font-size: 11.5px;
  color: var(--bba-danger);
  background: var(--bba-warn-soft);
}
.bba-tpe-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-top: 1px solid var(--bba-line);
  font-size: 10.5px;
  color: var(--bba-dim);
}
@media (max-width: 760px) {
  .bba-tpe-scrim {
    padding: 0;
  }
  .bba-tpe {
    width: 100%;
    height: 100%;
    max-height: none;
    border-radius: 0;
  }
  .bba-tpe-head-main span,
  .bba-tpe-foot span {
    display: none;
  }
  .bba-tpe-preset-select {
    width: 140px;
  }
  .bba-tpe-meta input {
    max-width: 120px;
  }
}
</style>
