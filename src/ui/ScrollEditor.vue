<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { uploadScrollCover } from '@/core/cover';
import { currentCharacterName } from '@/core/env';
import {
  COMIC_PAGE_HEIGHT,
  COMIC_PAGE_WIDTH,
  getRecipeBackendStatus,
  listRecipeArtists,
  listRecipePresets,
  recipeReady,
  type RecipeArtist,
  type RecipePreset,
} from '@/core/recipe';
import { album, currentChatImageIds, refreshAlbum } from '@/state/album';
import {
  createWork,
  updateWork,
  type ScrollRecipe,
  type ScrollSize,
  type ScrollWork,
} from '@/state/scroll';
import Icon from './Icon.vue';
import SealIcon from './SealIcon.vue';
import SelectMenu from './SelectMenu.vue';
import { showToast } from './uiState';

const props = defineProps<{ work?: ScrollWork | null }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', work: ScrollWork): void }>();

const presets = ref<RecipePreset[]>([]);
const artists = ref<RecipeArtist[]>([]);
const currentBackend = ref<'nai' | 'comfyui' | 'webui'>('nai');
const backendReason = ref('');
const loading = ref(true);
const error = ref('');
const pickingCover = ref(false);
const uploading = ref(false);

type SizeMode = 'auto' | 'portrait' | 'landscape' | 'comic' | 'custom';

function sizeModeOf(recipe: ScrollRecipe | undefined): SizeMode {
  if (!recipe) return 'comic';
  if (recipe.width && recipe.height) {
    return recipe.width === COMIC_PAGE_WIDTH && recipe.height === COMIC_PAGE_HEIGHT
      ? 'comic'
      : 'custom';
  }
  return recipe.size;
}

const draft = reactive({
  title: props.work?.title ?? '',
  cover: props.work?.cover ?? '',
  note: props.work?.note ?? '',
  presetId: props.work?.recipe.presetId ?? '',
  artistId: props.work?.recipe.artistId ?? '',
  sizeMode: sizeModeOf(props.work?.recipe) as SizeMode,
  customWidth: props.work?.recipe.width ?? COMIC_PAGE_WIDTH,
  customHeight: props.work?.recipe.height ?? COMIC_PAGE_HEIGHT,
  minPages: props.work?.recipe.minPages ?? 8,
  maxPages: props.work?.recipe.maxPages ?? 12,
  contextMessages: props.work?.recipe.contextMessages ?? 0,
});

const selectedPreset = computed(() => presets.value.find((preset) => preset.id === draft.presetId) ?? null);
const isComic = computed(() => selectedPreset.value?.mode === 'comic');
const isNai = computed(() => selectedPreset.value?.backend === 'nai');
const filteredArtists = computed(() => (isNai.value ? artists.value : []));
/** 封面候选：只给「当前角色 + 当前聊天档」里真正出现过的图。 */
const coverCandidates = computed(() => {
  const ids = currentChatImageIds();
  const character = currentCharacterName();
  return album.items.filter(
    (item) => ids.has(item.id) && (!character || item.character === character),
  );
});

const comicSizeLabel = `${COMIC_PAGE_WIDTH}×${COMIC_PAGE_HEIGHT}`;
const sizeOptions: Array<{ value: SizeMode; label: string }> = [
  { value: 'auto', label: '自动（百宝绘按画面）' },
  { value: 'portrait', label: '竖屏（百宝绘尺寸）' },
  { value: 'landscape', label: '横屏（百宝绘尺寸）' },
  { value: 'comic', label: `${comicSizeLabel}（画卷推荐）` },
  { value: 'custom', label: '自定义尺寸…' },
];
const isCustomSize = computed(() => draft.sizeMode === 'custom');

function chooseSizeMode(value: string): void {
  draft.sizeMode = value as SizeMode;
}
const presetOptions = computed(() =>
  presets.value.map((preset) => ({
    value: preset.id,
    label: preset.name,
    hint: preset.mode === 'comic' ? '漫画分镜' : '单图',
  })),
);
const artistOptions = computed(() => [
  { value: '', label: '不使用画师串' },
  ...filteredArtists.value.map((artist) => ({ value: artist.id, label: artist.name })),
]);

function defaultTitle(): string {
  const name = currentCharacterName() || '未命名角色';
  return `${name}的画卷`;
}

onMounted(async () => {
  try {
    if (!recipeReady()) {
      error.value = '请先把柏宝绘更新到带画卷接口的版本';
      return;
    }
    const status = getRecipeBackendStatus();
    if (status) {
      currentBackend.value = status.backend;
      backendReason.value = status.configured ? '' : status.reason;
    }
    const allPresets = listRecipePresets();
    presets.value = allPresets.filter((preset) => preset.backend === currentBackend.value);
    artists.value = listRecipeArtists();
    if (!draft.presetId || !presets.value.some((preset) => preset.id === draft.presetId)) {
      const preferred =
        presets.value.find((preset) => preset.mode === 'comic' && preset.backend === 'nai') ??
        presets.value[0];
      if (preferred) draft.presetId = preferred.id;
      else draft.presetId = '';
    }
    if (!draft.title) draft.title = defaultTitle();
    if (!album.items.length) await refreshAlbum();
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
});

function choosePreset(id: string): void {
  draft.presetId = id;
  const preset = presets.value.find((item) => item.id === id);
  if (!preset) return;
  if (preset.mode === 'single') {
    draft.minPages = 1;
    draft.maxPages = 1;
  } else if (draft.minPages === 1 && draft.maxPages === 1) {
    draft.minPages = 8;
    draft.maxPages = 12;
  }
  if (preset.backend !== 'nai') draft.artistId = '';
}

function pickCover(src: string): void {
  draft.cover = src;
  pickingCover.value = false;
}

async function uploadCover(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploading.value = true;
  try {
    draft.cover = await uploadScrollCover(file);
    showToast('封面已上传', 'success');
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e), 'error');
  } finally {
    uploading.value = false;
    input.value = '';
  }
}

function save(): void {
  if (error.value) {
    showToast(error.value, 'warning');
    return;
  }
  if (!draft.presetId) {
    showToast('先选一套预设', 'warning');
    return;
  }
  const preset = presets.value.find((item) => item.id === draft.presetId);
  if (!preset) {
    showToast('预设不存在，刷新后再试', 'warning');
    return;
  }
  const artist = artists.value.find((item) => item.id === draft.artistId);
  let minPages = Math.max(1, Math.round(Number(draft.minPages) || 1));
  let maxPages = Math.max(1, Math.round(Number(draft.maxPages) || 1));
  if (preset.mode === 'single') {
    minPages = 1;
    maxPages = 1;
  } else {
    // 去掉原来的 8 张硬限制；只留 200 张防手滑。
    minPages = Math.min(199, minPages);
    maxPages = Math.min(200, maxPages);
    if (maxPages <= minPages) {
      showToast('最多页数必须大于最少页数', 'warning');
      return;
    }
  }

  let width: number | undefined;
  let height: number | undefined;
  if (draft.sizeMode === 'comic') {
    width = COMIC_PAGE_WIDTH;
    height = COMIC_PAGE_HEIGHT;
  } else if (draft.sizeMode === 'custom') {
    width = Math.round(Number(draft.customWidth));
    height = Math.round(Number(draft.customHeight));
    const valid =
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width >= 256 &&
      height >= 256 &&
      width <= 2048 &&
      height <= 2048 &&
      width % 64 === 0 &&
      height % 64 === 0;
    if (!valid) {
      showToast('自定义宽高需为 64 的倍数，范围 256–2048', 'warning', 5000);
      return;
    }
  }
  // 固定尺寸时也带一个方向，旧版百宝绘忽略 width/height 时还能按方向出图。
  const size: ScrollSize =
    draft.sizeMode === 'auto' || draft.sizeMode === 'portrait' || draft.sizeMode === 'landscape'
      ? draft.sizeMode
      : width && height && width >= height
        ? 'landscape'
        : 'portrait';

  const recipe: ScrollRecipe = {
    presetId: preset.id,
    presetName: preset.name,
    artistId: preset.backend === 'nai' ? (artist?.id ?? '') : '',
    artistName: preset.backend === 'nai' ? (artist?.name ?? '不使用画师串') : '不使用画师串',
    size,
    width,
    height,
    minPages,
    maxPages,
    contextMessages: Math.max(0, Math.round(Number(draft.contextMessages) || 0)),
  };

  const saved = props.work
    ? updateWork(props.work.id, {
        title: draft.title,
        cover: draft.cover,
        note: draft.note,
        recipe,
      })
    : createWork({
        title: draft.title || defaultTitle(),
        cover: draft.cover,
        note: draft.note,
        recipe,
      });
  if (!saved) {
    showToast('保存失败，找不到这本画卷', 'error');
    return;
  }
  showToast(props.work ? '画卷设置已保存' : '画卷已创建', 'success');
  emit('saved', saved);
}
</script>

<template>
  <div class="bba-scroll-editor" @click.self="emit('close')">
    <section class="bba-editor-panel" role="dialog" aria-label="画卷设置">
      <header class="bba-editor-head">
        <div>
          <h2>{{ props.work ? '画卷设置' : '新建画卷' }}</h2>
          <p>选好预设与画师串，之后在正文楼层点「画卷」就能画。</p>
        </div>
        <button class="bba-editor-x" type="button" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="17" />
        </button>
      </header>

      <div v-if="loading" class="bba-editor-loading">正在读取柏宝汇的预设与画师串…</div>

      <div v-else class="bba-editor-body">
        <p v-if="error" class="bba-editor-error">{{ error }}</p>
        <p v-else-if="backendReason" class="bba-editor-error">柏宝绘当前后端未就绪：{{ backendReason }}</p>
        <p v-else-if="!presets.length" class="bba-editor-error">当前后端没有可用的提示词预设，请先去柏宝绘建一套。</p>
        <p v-else class="bba-editor-backend">当前后端：{{ currentBackend === 'nai' ? 'NAI' : currentBackend === 'comfyui' ? 'ComfyUI' : currentBackend }}</p>

        <div class="bba-editor-cover-row">
          <button class="bba-cover-pick" type="button" @click="pickingCover = true">
            <img v-if="draft.cover" :src="draft.cover" alt="" />
            <span v-else class="bba-cover-empty">
              <SealIcon :size="24" />
              <small>空白封面</small>
            </span>
          </button>
          <div class="bba-cover-actions">
            <strong>封面</strong>
            <small>可以留空，也可以从相册或本机选一张。</small>
            <div class="bba-cover-btns">
              <button class="bba-mini-btn" type="button" @click="pickingCover = true">从相册选</button>
              <label class="bba-mini-btn">
                {{ uploading ? '上传中…' : '上传图片' }}
                <input type="file" accept="image/*" hidden :disabled="uploading" @change="uploadCover" />
              </label>
              <button v-if="draft.cover" class="bba-mini-btn is-quiet" type="button" @click="draft.cover = ''">留空</button>
            </div>
          </div>
        </div>

        <label class="bba-field">
          <span>作品名</span>
          <input v-model="draft.title" type="text" maxlength="40" placeholder="比如：雨夜" />
        </label>

        <div class="bba-field-row">
          <label class="bba-field">
            <span>预设</span>
            <SelectMenu :model-value="draft.presetId" :options="presetOptions" @update:model-value="choosePreset" />
          </label>
          <label class="bba-field">
            <span>画师串</span>
            <SelectMenu
              :model-value="draft.artistId"
              :options="artistOptions"
              :disabled="!isNai"
              @update:model-value="draft.artistId = $event"
            />
          </label>
        </div>

        <div class="bba-field-row">
          <label class="bba-field">
            <span>画幅</span>
            <SelectMenu :model-value="draft.sizeMode" :options="sizeOptions" @update:model-value="chooseSizeMode" />
            <small v-if="draft.sizeMode === 'comic'">画卷推荐；也可以换成百宝绘尺寸或自定义</small>
          </label>
          <label class="bba-field">
            <span>携带最近 AI 楼数</span>
            <input v-model.number="draft.contextMessages" type="number" min="0" max="50" step="1" />
            <small>0 = 跟随柏宝绘设置</small>
          </label>
        </div>

        <div v-if="isCustomSize" class="bba-field-row">
          <label class="bba-field">
            <span>宽</span>
            <input v-model.number="draft.customWidth" type="number" min="256" max="2048" step="64" />
          </label>
          <label class="bba-field">
            <span>高</span>
            <input v-model.number="draft.customHeight" type="number" min="256" max="2048" step="64" />
          </label>
        </div>
        <p v-if="isCustomSize" class="bba-size-note">宽高需为 64 的倍数，范围 256–2048（NAI 限制）。</p>

        <div v-if="isComic" class="bba-field-row">
          <label class="bba-field">
            <span>最少页数</span>
            <input v-model.number="draft.minPages" type="number" min="1" max="199" step="1" />
          </label>
          <label class="bba-field">
            <span>最多页数</span>
            <input
              v-model.number="draft.maxPages"
              type="number"
              :min="Math.max(2, Number(draft.minPages || 1) + 1)"
              max="200"
              step="1"
            />
          </label>
        </div>
        <p v-else class="bba-field-hint">单图预设固定 1 张；要画多页，请选漫画预设。</p>

        <label class="bba-field">
          <span>本作临时设定（可选）</span>
          <textarea
            v-model="draft.note"
            rows="4"
            maxlength="4000"
            placeholder="比如：角色A全程固定这套服装——白衬衫、黑长裤、银胸针。只影响这本画卷，不写角色库。"
          />
        </label>
        <p class="bba-field-hint">这段只进本次提示词；百宝汇的角色库仍然是底子，不会被改。</p>
      </div>

      <footer class="bba-editor-foot">
        <button class="bba-mini-btn is-quiet" type="button" @click="emit('close')">取消</button>
        <button class="bba-mini-btn is-primary" type="button" :disabled="loading || Boolean(error)" @click="save">
          {{ props.work ? '保存' : '创建画卷' }}
        </button>
      </footer>
    </section>

    <div v-if="pickingCover" class="bba-cover-layer" @click.self="pickingCover = false">
      <div class="bba-cover-sheet">
        <header>
          <h3>从相册选封面</h3>
          <button class="bba-editor-x" type="button" @click="pickingCover = false"><Icon name="close" :size="16" /></button>
        </header>
        <p class="bba-cover-filter-note">
          只显示「{{ currentCharacterName() || '当前角色' }}」在当前聊天档里的图 · {{ coverCandidates.length }} 张
        </p>
        <div v-if="!coverCandidates.length" class="bba-cover-empty-note">
          当前聊天里还没有这个角色的图。可以换成本地上传，或先在正文里让柏宝绘出图。
        </div>
        <div v-else class="bba-cover-grid">
          <button v-for="item in coverCandidates.slice(0, 60)" :key="item.id" type="button" @click="pickCover(item.src)">
            <img :src="item.src" alt="" loading="lazy" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bba-scroll-editor {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.42);
}
.bba-editor-panel {
  width: min(620px, 100%);
  max-height: 90%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 22px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  color: var(--bba-text);
}
.bba-editor-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 20px 22px 12px;
}
.bba-editor-head h2 {
  margin: 0;
  font-family: var(--bba-serif);
  font-size: 22px;
  font-weight: 600;
}
.bba-editor-head p {
  margin: 4px 0 0;
  color: var(--bba-dim);
  font-size: 11.5px;
}
.bba-editor-x {
  width: 32px;
  height: 32px;
  flex: none;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.07);
  color: var(--bba-text);
  cursor: pointer;
}
.bba-editor-loading {
  padding: 40px 22px;
  color: var(--bba-dim);
  font-size: 12px;
}
.bba-editor-body {
  flex: 1;
  overflow: auto;
  padding: 4px 22px 18px;
}
.bba-editor-error {
  margin: 0 0 12px;
  padding: 9px 12px;
  border-radius: 10px;
  color: #ffb3ac;
  background: rgba(255, 100, 90, 0.12);
  font-size: 11.5px;
}
.bba-editor-backend {
  margin: 0 0 10px;
  font-size: 10.5px;
  color: var(--bba-dim);
}
.bba-editor-cover-row {
  display: flex;
  gap: 14px;
  margin-bottom: 16px;
}
.bba-cover-pick {
  width: 96px;
  height: 128px;
  flex: none;
  overflow: hidden;
  border: 1px dashed rgba(var(--bba-ink-rgb), 0.16);
  border-radius: 12px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-dim);
  cursor: pointer;
}
.bba-cover-pick img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.bba-cover-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
}
.bba-cover-actions {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  min-width: 0;
}
.bba-cover-actions strong {
  font-size: 13px;
}
.bba-cover-actions small {
  color: var(--bba-dim);
  font-size: 10.5px;
  line-height: 1.5;
}
.bba-cover-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 5px;
}
.bba-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-bottom: 13px;
  min-width: 0;
}
.bba-field > span {
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-field input,
.bba-field textarea {
  width: 100%;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.1);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 12px;
  padding: 8px 10px;
  outline: none;
}
.bba-field textarea {
  resize: vertical;
  line-height: 1.6;
}
.bba-field input:focus,
.bba-field textarea:focus {
  border-color: var(--bba-accent-line);
}
.bba-field small {
  color: var(--bba-dim);
  font-size: 10px;
}
.bba-size-note {
  margin: -2px 2px 10px;
  color: var(--bba-dim);
  font-size: 10px;
  line-height: 1.5;
}
.bba-field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.bba-field-hint {
  margin: -4px 0 12px;
  color: var(--bba-dim);
  font-size: 10.5px;
  line-height: 1.6;
}
.bba-editor-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 22px 18px;
  border-top: 1px solid rgba(var(--bba-ink-rgb), 0.06);
}
.bba-mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  padding: 0 14px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.1);
  border-radius: 9px;
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: var(--bba-text);
  font-size: 11.5px;
  cursor: pointer;
}
.bba-mini-btn.is-primary {
  background: var(--bba-strong-bg);
  color: var(--bba-strong-text);
  border-color: transparent;
}
.bba-mini-btn.is-quiet {
  color: var(--bba-dim);
}
.bba-mini-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.bba-cover-layer {
  position: absolute;
  inset: 0;
  z-index: 35;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(0, 0, 0, 0.5);
}
.bba-cover-sheet {
  width: min(680px, 100%);
  max-height: 82%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 18px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
}
.bba-cover-sheet header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 8px;
}
.bba-cover-sheet h3 {
  margin: 0;
  font-size: 14px;
}
.bba-cover-filter-note {
  margin: 0;
  padding: 4px 16px 6px;
  color: var(--bba-dim);
  font-size: 10px;
  line-height: 1.5;
}
.bba-cover-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  align-content: start;
  align-items: start;
  gap: 6px;
  padding: 4px 16px 18px;
  overflow: auto;
}
.bba-cover-grid button {
  position: relative;
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 3 / 4;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 8px;
  background: rgba(var(--bba-ink-rgb), 0.06);
  cursor: pointer;
}
.bba-cover-grid img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.bba-cover-empty-note {
  padding: 30px 18px;
  color: var(--bba-dim);
  font-size: 12px;
  text-align: center;
}
@media (max-width: 640px) {
  .bba-scroll-editor {
    padding: 0;
  }
  .bba-editor-panel {
    width: 100%;
    max-height: 100%;
    height: 100%;
    border-radius: 0;
    border: 0;
  }
  .bba-editor-cover-row {
    gap: 10px;
  }
  .bba-field-row {
    grid-template-columns: 1fr;
    gap: 0;
  }
}
</style>
