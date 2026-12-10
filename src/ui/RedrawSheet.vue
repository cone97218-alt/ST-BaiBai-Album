<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { listRecipeArtists, type RecipeArtist } from '@/core/recipe';
import {
  chapterDisplayTitle,
  chapterPageCount,
  type ScrollChapter,
  type ScrollWork,
} from '@/state/scroll';
import Icon from './Icon.vue';
import SelectMenu from './SelectMenu.vue';

const props = defineProps<{
  work: ScrollWork;
  chapter: ScrollChapter;
  initialMode?: 'artist' | 'rewrite';
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'confirm', payload: { mode: 'artist' | 'rewrite'; artistId: string; seed?: number }): void;
}>();

type RedrawMode = 'artist' | 'rewrite';
const mode = ref<RedrawMode>(props.initialMode || 'artist');
const artists = ref<RecipeArtist[]>([]);
const artistId = ref(props.chapter.activeVariantId
  ? (props.chapter.variants?.find((variant) => variant.id === props.chapter.activeVariantId)?.artistId ?? '')
  : props.chapter.recipe.artistId || '');
const seed = ref('');
const error = ref('');
const loading = ref(true);

const canRewrite = computed(() => props.chapter.floors.length > 0);
const currentName = computed(
  () => artists.value.find((artist) => artist.id === artistId.value)?.name || '不使用画师串',
);
const artistOptions = computed(() => [
  { value: '', label: '不使用画师串' },
  ...artists.value.map((artist) => ({ value: artist.id, label: artist.name })),
]);
const pageCount = computed(() => chapterPageCount(props.chapter));

onMounted(() => {
  try {
    artists.value = listRecipeArtists();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
});

function confirm(): void {
  const parsed = mode.value === 'artist' && seed.value.trim() ? Number(seed.value) : undefined;
  if (parsed !== undefined && (!Number.isFinite(parsed) || parsed <= 0)) {
    error.value = '种子必须是正整数';
    return;
  }
  emit('confirm', {
    mode: mode.value,
    artistId: artistId.value,
    ...(mode.value === 'artist' && parsed ? { seed: Math.floor(parsed) } : {}),
  });
}
</script>

<template>
  <div class="bba-redraw-scrim" @click.self="emit('close')">
    <section class="bba-redraw" role="dialog" aria-label="重画这一话">
      <header class="bba-redraw-head">
        <div>
          <h2>重画这一话</h2>
          <p>
            {{ mode === 'artist'
              ? '保留原来的提示词和分镜，只换画师串；页数不变。'
              : '清掉旧提示词，重新读来源楼层让 AI 重写，再出图。' }}
          </p>
        </div>
        <button class="bba-redraw-x" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="16" />
        </button>
      </header>

      <p class="bba-redraw-work">{{ work.title }} · {{ chapterDisplayTitle(work, chapter) }}</p>
      <p v-if="error" class="bba-redraw-error">{{ error }}</p>

      <div class="bba-redraw-modes" role="tablist" aria-label="重画方式">
        <button
          class="bba-redraw-mode"
          :class="{ 'is-on': mode === 'artist' }"
          type="button"
          role="tab"
          :aria-selected="mode === 'artist'"
          @click="mode = 'artist'"
        >
          <span>方式一</span>
          <strong>换画师串</strong>
          <small>保留提示词，只换画风</small>
        </button>
        <button
          class="bba-redraw-mode"
          :class="{ 'is-on': mode === 'rewrite' }"
          type="button"
          role="tab"
          :aria-selected="mode === 'rewrite'"
          :disabled="!canRewrite"
          @click="mode = 'rewrite'"
        >
          <span>方式二</span>
          <strong>重写提示词</strong>
          <small>{{ canRewrite ? '清空旧 tag，让 AI 重写' : '没有来源楼层，不能用' }}</small>
        </button>
      </div>

      <label class="bba-redraw-field">
        <span>这次用哪个画师串</span>
        <SelectMenu
          v-model="artistId"
          :options="artistOptions"
          :disabled="loading"
        />
      </label>

      <label v-if="mode === 'artist'" class="bba-redraw-field">
        <span>种子（可选）</span>
        <input v-model="seed" inputmode="numeric" placeholder="留空 = 随机" />
      </label>

      <p class="bba-redraw-hint">
        <template v-if="mode === 'artist'">
          当前：{{ currentName }}。会按原提示词重画 {{ pageCount }} 页，原版仍保留。
        </template>
        <template v-else>
          会重新消耗一次 AI 写 tag 和出图额度，页数可能变化；原版仍保留。
        </template>
        新版本会放在这一话的下拉框里，不另开一话。
      </p>

      <footer class="bba-redraw-actions">
        <button class="bba-redraw-btn is-quiet" type="button" @click="emit('close')">取消</button>
        <button class="bba-redraw-btn" type="button" :disabled="loading || Boolean(error) || (mode === 'rewrite' && !canRewrite)" @click="confirm">
          {{ mode === 'artist' ? '开始换画师' : '重写并重画' }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bba-redraw-scrim {
  position: fixed;
  inset: 0;
  z-index: 100040;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.5);
}
.bba-redraw {
  width: min(440px, 100%);
  padding: 18px;
  border-radius: 18px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
}
.bba-redraw-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.bba-redraw-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 20px;
  font-weight: 600;
}
.bba-redraw-head p {
  margin: 4px 0 0;
  color: var(--bba-dim);
  font-size: 10.5px;
  line-height: 1.6;
}
.bba-redraw-x {
  width: 30px;
  height: 30px;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-text);
  cursor: pointer;
}
.bba-redraw-work {
  margin: 13px 0 8px;
  font-size: 11px;
  color: var(--bba-accent);
}
.bba-redraw-error {
  margin: 0 0 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(255, 100, 90, 0.1);
  color: #ff9a92;
  font-size: 10.5px;
}
.bba-redraw-modes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
  margin-top: 4px;
}
.bba-redraw-mode {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 9px 10px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.1);
  border-radius: 10px;
  background: transparent;
  color: var(--bba-text);
  text-align: left;
  cursor: pointer;
}
.bba-redraw-mode span {
  color: var(--bba-dim);
  font-size: 8.5px;
  letter-spacing: 0.08em;
}
.bba-redraw-mode strong {
  font-size: 12px;
  font-weight: 600;
}
.bba-redraw-mode small {
  color: var(--bba-dim);
  font-size: 9.5px;
  line-height: 1.45;
}
.bba-redraw-mode.is-on {
  border-color: var(--bba-accent-line);
  background: var(--bba-accent-soft);
}
.bba-redraw-mode.is-on span,
.bba-redraw-mode.is-on strong {
  color: var(--bba-accent);
}
.bba-redraw-mode:disabled {
  opacity: 0.42;
  cursor: default;
}
.bba-redraw-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 10px;
}
.bba-redraw-field span {
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-redraw-field input {
  width: 100%;
  height: 35px;
  padding: 0 10px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.bba-redraw-hint {
  margin: 12px 0 0;
  color: var(--bba-dim);
  font-size: 10px;
  line-height: 1.6;
}
.bba-redraw-actions {
  display: flex;
  justify-content: flex-end;
  gap: 7px;
  margin-top: 16px;
}
.bba-redraw-btn {
  height: 32px;
  padding: 0 15px;
  border: 0;
  border-radius: 9px;
  background: var(--bba-strong-bg);
  color: var(--bba-strong-text);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}
.bba-redraw-btn.is-quiet {
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: var(--bba-dim);
  font-weight: 400;
}
.bba-redraw-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
