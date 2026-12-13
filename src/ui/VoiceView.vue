<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { imageSrc } from '@/core/cover';
import { currentChatId, hostWindow } from '@/core/env';
import { decodeMask, emptyMask, encodeMask } from '@/core/jellyMask';
import { getRecipeBackendStatus } from '@/core/recipe';
import { settings } from '@/core/settings';
import { isBlobLike, voiceStatus, openVoicePanel as openVoice, VOICE_MISSING } from '@/core/tts';
import {
  generateVoiceBackgrounds,
  generateVoiceScript,
  imageRecipeReady,
  listImagePresets,
  listVoiceArtists,
  listVoiceTemplates,
  regenerateVoiceBackground,
  textGenReady,
  type VoiceBackground,
  type VoiceTemplate,
} from '@/core/voiceApi';
import {
  downloadVoiceArchive,
  importVoiceArchive,
  loadVoiceCache,
  type ArchiveProgress,
} from '@/core/voiceArchive';
import {
  createVoiceWork,
  currentVoiceWork,
  deleteVoiceWork,
  insertImportedVoiceWork,
  loadVoiceWorks,
  updateVoiceWork,
  voice,
  type VoiceWork,
} from '@/state/voice';
import {
  bindVoiceWork,
  nextVoiceLine,
  player,
  playVoice,
  previousVoiceLine,
  setAltCachePrompter,
  stopVoice,
  toggleVoice,
} from '@/state/voicePlayer';
import { prepare, prepareVoices } from '@/state/voicePrepare';
import { formatShortDate } from './format';
import AppDialog from './AppDialog.vue';
import Icon from './Icon.vue';
import SelectMenu from './SelectMenu.vue';
import TextPresetEditor from './TextPresetEditor.vue';
import VoiceStage from './VoiceStage.vue';
import VoiceLocalStage from './VoiceLocalStage.vue';
import VoiceWobble from './VoiceWobble.vue';
import { closeAlbum, showToast, ui } from './uiState';

const mode = ref<'create' | 'library'>('create');
const templates = ref<VoiceTemplate[]>([]);
const templatesError = ref('');
/**
 * 文字预设改成直接读写设置：以前是 `ref('')`，退出酒馆就丢，
 * 每次进来都被重置成列表里的第一个。
 */
const selectedPresetId = computed({
  get: () => settings.voiceTemplateId,
  set: (value: string) => {
    settings.voiceTemplateId = value;
  },
});
const brief = ref(settings.voiceBrief);
watch(brief, value => {
  settings.voiceBrief = value;
});
const panels = ref(new Set<string>(['tone', 'time']));
function togglePanel(key: string): void {
  const next = new Set(panels.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  panels.value = next;
}
const templateOptions = computed(() => templates.value.map(item => ({ value: item.id, label: item.name })));
const seed = ref(randomSeed());
const channel = ref<'sub' | 'main'>(settings.voiceChannel);
const imagePresets = ref<ReturnType<typeof listImagePresets>>([]);
const artists = ref<ReturnType<typeof listVoiceArtists>>([]);
const channelOptions = [
  { value: 'sub', label: '柏宝绘副 API' },
  { value: 'main', label: '酒馆主 API' },
];
const contextOptions = [
  { value: '2', label: '最近 2 楼' },
  { value: '3', label: '最近 3 楼' },
  { value: '5', label: '最近 5 楼' },
  { value: '8', label: '最近 8 楼' },
];
const lineCountOptions = [
  { value: '0', label: '篇幅不限' },
  { value: '10', label: '短 · 约 10 句' },
  { value: '20', label: '中 · 约 20 句' },
  { value: '30', label: '长 · 约 30 句' },
];
const endActionOptions = [
  { value: 'pause', label: '放完后暂停' },
  { value: 'replay', label: '放完后重播' },
];
const jellyOptions = [
  { value: 'off', label: '不动' },
  { value: 'whole', label: '整幅摇' },
  { value: 'local', label: '局部摇 · 选区' },
];
const jellyTriggerOptions = [
  { value: 'auto', label: '自己摇' },
  { value: 'tap', label: '点一下才摇' },
];
const jellyDragOptions = [
  { value: 'shift', label: '整块拖走' },
  { value: 'smudge', label: '抹开' },
];
const glassOptions = [
  { value: 'on', label: '开 · 雾面' },
  { value: 'off', label: '关 · 清晰' },
];
const beadOptions = [
  { value: '0.8', label: '小' },
  { value: '1', label: '标准' },
  { value: '1.3', label: '大' },
  { value: '1.7', label: '更大' },
];
// 触发方式对「整幅摇」和「局部摇」都生效：选了「点一下才摇」就不自动。
const jellyInterval = computed(() =>
  settings.voiceJelly !== 'off' && settings.voiceJellyTrigger !== 'tap' ? settings.voiceJellyInterval : 0,
);
const jellyStrengthOptions = [
  { value: '0.6', label: '轻' },
  { value: '1', label: '中' },
  { value: '1.5', label: '重' },
];
const jellyIntervalOptions = [
  { value: '6', label: '每 6 秒' },
  { value: '9', label: '每 9 秒' },
  { value: '14', label: '每 14 秒' },
  { value: '22', label: '每 22 秒' },
  { value: '0', label: '只点才摇' },
];
const anchorCells = [
  { key: 'nw', label: '左上', x: 0.28, y: 0.28 },
  { key: 'n', label: '上中', x: 0.5, y: 0.28 },
  { key: 'ne', label: '右上', x: 0.72, y: 0.28 },
  { key: 'w', label: '左中', x: 0.28, y: 0.5 },
  { key: 'c', label: '正中', x: 0.5, y: 0.5 },
  { key: 'e', label: '右中', x: 0.72, y: 0.5 },
  { key: 'sw', label: '左下', x: 0.28, y: 0.72 },
  { key: 's', label: '下中', x: 0.5, y: 0.72 },
  { key: 'se', label: '右下', x: 0.72, y: 0.72 },
];
function setJellyAnchor(cell: { x: number; y: number }): void {
  settings.voiceJellyX = cell.x;
  settings.voiceJellyY = cell.y;
}
function isJellyAnchor(cell: { x: number; y: number }): boolean {
  return Math.abs(settings.voiceJellyX - cell.x) < 0.02 && Math.abs(settings.voiceJellyY - cell.y) < 0.02;
}
const SIZE_OPTIONS = [
  { value: '1344x768', label: '16:9 · 1344×768', width: 1344, height: 768 },
  { value: '1216x832', label: '3:2 · 1216×832', width: 1216, height: 832 },
  { value: '1152x864', label: '4:3 · 1152×864', width: 1152, height: 864 },
  { value: '1024x1024', label: '1:1 · 1024×1024', width: 1024, height: 1024 },
  { value: '864x1152', label: '3:4 · 864×1152', width: 864, height: 1152 },
  { value: '768x1344', label: '9:16 · 768×1344', width: 768, height: 1344 },
];
const sizeOptions = [...SIZE_OPTIONS.map(item => ({ value: item.value, label: item.label })), { value: 'custom', label: '自定义…' }];
const sizeKey = computed(() => `${settings.voiceBgWidth}x${settings.voiceBgHeight}`);
const customSizeMode = ref(false);
const sizeSelectValue = computed(() =>
  customSizeMode.value || !SIZE_OPTIONS.some(item => item.value === sizeKey.value) ? 'custom' : sizeKey.value,
);
const isCustomSize = computed(
  () => customSizeMode.value || !SIZE_OPTIONS.some(item => item.value === sizeKey.value),
);

function setBgSize(value: string): void {
  if (value === 'custom') {
    customSizeMode.value = true;
    return;
  }
  const found = SIZE_OPTIONS.find(item => item.value === value);
  if (!found) return;
  customSizeMode.value = false;
  settings.voiceBgWidth = found.width;
  settings.voiceBgHeight = found.height;
}

function clampBgCount(): void {
  const n = Number(settings.voiceBgCount);
  settings.voiceBgCount = Number.isFinite(n) ? Math.min(20, Math.max(1, Math.round(n))) : 3;
}

function clampBgSize(): void {
  const snap = (value: number, fallback: number) => {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(2048, Math.max(256, Math.round(value / 64) * 64));
  };
  settings.voiceBgWidth = snap(Number(settings.voiceBgWidth), 1344);
  settings.voiceBgHeight = snap(Number(settings.voiceBgHeight), 768);
}
const presetOptions = computed(() => [
  { value: '', label: '自动（当前后端第一个单图预设）' },
  ...imagePresets.value.map(item => ({ value: item.id, label: item.name })),
]);
const artistOptions = computed(() => [
  { value: '', label: '当前画师串' },
  ...artists.value.map(item => ({ value: item.id, label: item.name })),
]);

function refreshImageOptions(): void {
  let backend: string | null = null;
  try {
    backend = getRecipeBackendStatus()?.backend ?? null;
  } catch {
    backend = null;
  }
  const matchBackend = backend === 'nai' || backend === 'comfyui' ? backend : null;
  imagePresets.value = listImagePresets().filter(
    item => item.mode === 'single' && (!matchBackend || item.backend === matchBackend),
  );
  artists.value = listVoiceArtists();
  // 柏宝绘还没就绪时列表可能为空：空列表不能当作“用户选的预设没了”，
  // 否则每次启动都会把保存的预设/画师串清空。
  if (
    imagePresets.value.length &&
    settings.voicePresetId &&
    !imagePresets.value.some(item => item.id === settings.voicePresetId)
  ) {
    settings.voicePresetId = '';
  }
  if (
    artists.value.length &&
    settings.voiceArtistId &&
    !artists.value.some(item => item.id === settings.voiceArtistId)
  ) {
    settings.voiceArtistId = '';
  }
}
const imageProgress = ref('');
const bgIndex = ref(0);
const stageRef = ref<InstanceType<typeof VoiceStage>>();
const wobbleRef = ref<InstanceType<typeof VoiceWobble>>();
const linesEl = ref<HTMLElement>();
const bgConfirm = ref(false);
const bgMode = ref<'replace' | 'append'>('replace');
const bgFrom = ref(1);
const bgTo = ref(1);
function openBgDialog(): void {
  bgFrom.value = 1;
  bgTo.value = Math.max(1, lines.value.length);
  bgConfirm.value = true;
}
const editorOpen = ref(false);
const chromeVisible = ref(false);
const linesOpen = ref(settings.voiceLinesOpen);
const subtitleOn = ref(settings.voiceSubtitleOn);
const autoBg = ref(settings.voiceAutoBg);
watch(autoBg, value => {
  settings.voiceAutoBg = value;
});
let busyController: AbortController | null = null;

const current = computed(() => currentVoiceWork.value);
const lines = computed(() => current.value?.script.lines ?? []);
const activeLine = computed(() => lines.value[player.index] ?? null);
const backgrounds = computed(() => current.value?.backgrounds ?? []);
const workGroups = computed(() => {
  const groups = new Map<string, VoiceWork[]>();
  for (const work of voice.works) {
    const key = work.character?.trim() || '未分组';
    const list = groups.get(key);
    if (list) list.push(work);
    else groups.set(key, [work]);
  }
  return [...groups.entries()].map(([character, works]) => ({ character, works }));
});

function chatLabel(work: VoiceWork): string {
  if (!work.chatId) return '';
  return work.chatId === currentChatId() ? '本聊天' : '历史聊天';
}
const cachedBgUrls = ref<Record<number, string>>({});
const archiveBusy = ref('');

interface ConfirmState {
  title: string;
  text: string;
  confirmText: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}
const dialog = ref<ConfirmState | null>(null);

function askConfirm(options: { title: string; text: string; confirmText?: string; danger?: boolean }): Promise<boolean> {
  if (dialog.value) {
    dialog.value.resolve(false);
    dialog.value = null;
  }
  return new Promise<boolean>((resolve) => {
    dialog.value = {
      title: options.title,
      text: options.text,
      confirmText: options.confirmText || '确定',
      danger: options.danger === true,
      resolve,
    };
  });
}

function closeConfirm(ok: boolean): void {
  const cur = dialog.value;
  dialog.value = null;
  cur?.resolve(ok);
}

function clearCachedBgUrls(): void {
  const urlApi = hostWindow.URL || URL;
  for (const url of Object.values(cachedBgUrls.value)) {
    try {
      urlApi.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }
  cachedBgUrls.value = {};
}

async function refreshCachedBgUrls(workId: string): Promise<void> {
  clearCachedBgUrls();
  if (!workId) return;
  const cache = await loadVoiceCache(workId);
  if (!cache || current.value?.id !== workId) return;
  const urlApi = hostWindow.URL || URL;
  const next: Record<number, string> = {};
  for (const [key, blob] of Object.entries(cache.images)) {
    const idx = Number(key);
    if (Number.isInteger(idx) && isBlobLike(blob)) {
      next[idx] = urlApi.createObjectURL(blob);
    }
  }
  cachedBgUrls.value = next;
}

function formatArchiveProgress(p: ArchiveProgress): string {
  if (p.phase === 'audio') return `读取语音 ${p.done}/${p.total}…`;
  if (p.phase === 'image') return `读取背景 ${p.done}/${p.total}…`;
  return '打包 ZIP…';
}

async function onDownloadWork(target: VoiceWork): Promise<void> {
  if (archiveBusy.value) return;
  const ok = await askConfirm({
    title: `打包下载「${target.title}」？`,
    text: `将从相册、voice 与图库收集 ${target.script.lines.length} 句语音和 ${target.backgrounds.length} 张背景图并打包为 .zip（已缓存语音直接复用，未生成的会现场合成）。`,
    confirmText: '开始下载',
  });
  if (!ok) return;
  archiveBusy.value = '准备打包…';
  try {
    const res = await downloadVoiceArchive(target, {
      onProgress: p => {
        archiveBusy.value = formatArchiveProgress(p);
      },
    });
    showToast(
      `已打包下载（${res.audioCount}/${res.audioTotal} 条语音 · ${res.imageCount}/${res.imageTotal} 张背景）`,
      res.audioSkipped ? 'warning' : 'success',
    );
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), 'error');
  } finally {
    archiveBusy.value = '';
  }
}

async function onImportArchive(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || archiveBusy.value) return;
  archiveBusy.value = '正在导入离线包…';
  try {
    const imported = await importVoiceArchive(file);
    const saved = insertImportedVoiceWork(imported.work);
    if (!saved) throw new Error('导入的留声作品无效');
    openWork(saved.id);
    showToast(
      `已导入「${saved.title}」（${imported.audioCount} 条语音 · ${imported.imageCount} 张背景）`,
      'success',
    );
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), 'error');
  } finally {
    archiveBusy.value = '';
  }
}

const bgSrc = computed(() => {
  const idx = backgrounds.value[bgIndex.value] ? bgIndex.value : 0;
  if (cachedBgUrls.value[idx]) return cachedBgUrls.value[idx];
  const bg = backgrounds.value[idx];
  return bg?.path ? imageSrc(bg.path) : '';
});

const timeSummary = computed(
  () => `参考 ${settings.voiceContextMessages} 楼 · ${settings.voiceLineCount ? `约 ${settings.voiceLineCount} 句` : '篇幅不限'}`,
);
const bgSummary = computed(() => `${settings.voiceBgCount} 张 · ${sizeKey.value}`);
const fxSummary = computed(() => {
  if (settings.voiceJelly === 'off') return '不动';
  if (settings.voiceJelly === 'local') return settings.voiceJellyTrigger === 'tap' ? '局部摇 · 点一下' : '局部摇 · 自己摇';
  return settings.voiceJellyTrigger === 'tap' ? '整幅摇 · 点一下' : '整幅摇 · 自己摇';
});

/** 轻点玻璃：擦一小块的同时弹一下，不用去设置里找按钮。 */
function onStageTap(): void {
  if (settings.voiceJelly !== 'whole') return;
  wobbleRef.value?.kick(0.9);
}

async function toggleShake(value: boolean): Promise<void> {
  if (!value) {
    settings.voiceJellyShake = false;
    return;
  }
  const DM = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (DM && typeof DM.requestPermission === 'function') {
    try {
      const result = await DM.requestPermission();
      settings.voiceJellyShake = result === 'granted';
      if (result !== 'granted') showToast('没拿到动作传感器权限');
      return;
    } catch {
      settings.voiceJellyShake = false;
      showToast('请求动作传感器权限失败');
      return;
    }
  }
  settings.voiceJellyShake = true;
}

/** 控制栏的「摇一下」：手动弹一次；没开果冻就顺手打开。 */
async function shakeNow(): Promise<void> {
  if (settings.voiceJelly === 'off') settings.voiceJelly = 'whole';
  if (settings.voiceJelly === 'local') {
    maskEdit.value = true;
    return;
  }
  await nextTick();
  wobbleRef.value?.kick(1.2);
}

/* ---------- 局部动效：选区 ---------- */

const maskEdit = ref(false);
const maskTool = ref<'brush' | 'erase'>('brush');
const maskBrush = ref(0.075);
const currentMask = computed(() => decodeMask(backgrounds.value[bgIndex.value]?.mask) ?? emptyMask());

function writeMask(bytes: Uint8Array): void {
  const work = current.value;
  if (!work) return;
  const next = work.backgrounds.map((bg, index) =>
    index === bgIndex.value ? { ...bg, mask: encodeMask(bytes) } : bg,
  );
  updateVoiceWork(work.id, { backgrounds: next });
}

function clearMask(): void {
  writeMask(emptyMask());
}
const selectedTemplate = computed(() => templates.value.find(item => item.id === selectedPresetId.value) ?? null);
const canGenerate = computed(() => textGenReady() && Boolean(selectedPresetId.value) && voice.busy !== 'text');
const busyStatus = computed(() => {
  if (prepare.running && prepare.workId === current.value?.id) {
    return `语音生成 ${prepare.done}/${prepare.total}`;
  }
  if (voice.busy === 'image') return imageProgress.value || '正在出图…';
  if (player.phase === 'loading') return '正在生成这一句…';
  return '';
});
const speakerRows = computed(() =>
  (current.value?.script.speakers ?? []).map(speaker => ({
    ...speaker,
    status: voiceStatus(speaker.voiceRole || speaker.name),
  })),
);

function openVoicePanel(): void {
  if (openVoice()) return;
  showToast(VOICE_MISSING, 'warning');
}

function randomSeed(): number {
  return Math.floor(Math.random() * 1_000_000);
}

function refreshTemplates(): void {
  templates.value = listVoiceTemplates();
  templatesError.value = templates.value.length ? '' : '柏宝绘还没有文字预设：请先更新柏宝绘，或点右上角「编辑预设」新建一套。';
  // 列表为空（柏宝绘还没就绪）时不要清掉用户选过的模板，否则启动顺序一变就丢。
  if (!templates.value.length) return;
  if (templates.value.some(item => item.id === selectedPresetId.value)) return;
  selectedPresetId.value = templates.value[0]?.id ?? '';
}

function handleImageReady(): void {
  refreshTemplates();
  refreshImageOptions();
}

function onPresetSaved(id: string): void {
  refreshTemplates();
  if (templates.value.some(item => item.id === id)) selectedPresetId.value = id;
}

function closePresetEditor(): void {
  editorOpen.value = false;
  refreshTemplates();
}

function cancelBusy(): void {
  busyController?.abort();
  busyController = null;
  voice.busy = '';
  imageProgress.value = '';
}

async function generate(): Promise<void> {
  if (!canGenerate.value) return;
  if (!textGenReady()) {
    showToast('请先把柏宝绘更新到带文字生成接口的版本', 'warning');
    return;
  }
  stopVoice();
  voice.error = '';
  voice.busy = 'text';
  busyController = new AbortController();
  try {
    const result = await generateVoiceScript({
      presetId: selectedPresetId.value,
      brief: brief.value.trim(),
      seed: seed.value,
      lineCount: settings.voiceLineCount,
      channel: channel.value,
      contextMessages: settings.voiceContextMessages,
      signal: busyController.signal,
    });
    const work = createVoiceWork({
      script: result.script,
      presetId: selectedPresetId.value,
      presetName: selectedTemplate.value?.name ?? '',
      brief: brief.value.trim(),
      seed: seed.value,
    });
    bindVoiceWork(work);
    showToast(`已生成「${work.title}」，共 ${work.script.lines.length} 句`, 'success');
    if (settings.voiceAutoTts) void prepareVoices(work);
    // 等 generate 的 finally 把「写稿中」清掉，再切到「出图中」，否则 busy 会被覆盖。
    if (settings.voiceAutoBackground && imageRecipeReady()) {
      setTimeout(() => void runBackgrounds(work, true), 60);
    }
  } catch (error) {
    if ((error as { name?: string })?.name !== 'AbortError') {
      voice.error = error instanceof Error ? error.message : String(error);
    }
  } finally {
    voice.busy = '';
    busyController = null;
  }
}

async function runBackgrounds(
  work: VoiceWork,
  auto = false,
  append?: { from: number; to: number },
): Promise<void> {
  if (!work) return;
  if (voice.busy === 'image') return;
  if (!imageRecipeReady()) {
    showToast('请先把柏宝绘更新到带「从文字出图」接口的版本', 'warning');
    return;
  }
  // 自动出图可能在柏宝绘就绪前就触发，先补一次列表，避免空预设直接跳过。
  refreshImageOptions();
  let backend: string | null = null;
  try {
    backend = getRecipeBackendStatus()?.backend ?? null;
  } catch {
    backend = null;
  }
  const preset =
    imagePresets.value.find(item => item.id === settings.voicePresetId) ??
    imagePresets.value.find(item => !backend || item.backend === backend) ??
    imagePresets.value[0];
  if (!preset) {
    showToast('柏宝绘里没有可用的单图提示词预设', 'warning');
    return;
  }
  bgConfirm.value = false;
  voice.busy = 'image';
  voice.error = '';
  imageProgress.value = '准备中…';
  busyController = new AbortController();
  if (auto) showToast('文稿已生成，正在后台出背景…', 'info');
  try {
    const all = work.script.lines;
    const rangeFrom = append ? Math.max(0, Math.min(all.length - 1, append.from)) : 0;
    const rangeTo = append ? Math.max(rangeFrom, Math.min(all.length - 1, append.to)) : all.length - 1;
    const slice = all.slice(rangeFrom, rangeTo + 1);
    const text = slice.map(line => `${line.speaker}：${line.text}`).join('\n');
    const backgrounds = await generateVoiceBackgrounds({
      text,
      angles: settings.voiceBgAngles,
      title: work.title,
      layout: work.script.layout,
      presetId: preset.id,
      artistId: settings.voiceArtistId || undefined,
      pages: settings.voiceBgCount,
      note: settings.voiceBgNote,
      width: settings.voiceBgWidth,
      height: settings.voiceBgHeight,
      signal: busyController.signal,
      onProgress: progress => {
        imageProgress.value =
          progress.phase === 'tagging'
            ? '正在从文稿提炼画面…'
            : progress.page && progress.pages
              ? `正在画第 ${progress.page} / ${progress.pages} 张…`
              : '正在出图…';
      },
    });
    if (append) {
      // 补充：新图的位置编号是相对“这一段”的，先加回全局句号，再按起点重排。
      const shifted = backgrounds.map(bg => ({
        ...bg,
        ...(bg.from != null ? { from: bg.from + rangeFrom } : {}),
        ...(bg.to != null ? { to: bg.to + rangeFrom } : {}),
      }));
      const merged = [...work.backgrounds, ...shifted]
        .slice()
        .sort((a, b) => (a.from ?? Number.MAX_SAFE_INTEGER) - (b.from ?? Number.MAX_SAFE_INTEGER));
      for (let i = 0; i < merged.length - 1; i += 1) {
        const from = merged[i].from;
        if (from == null) continue;
        const next = merged.slice(i + 1).find(item => item.from != null);
        const nextFrom = next?.from;
        if (nextFrom == null) continue;
        merged[i] = { ...merged[i], to: Math.max(from, nextFrom - 1) };
      }
      updateVoiceWork(work.id, { backgrounds: merged });
      showToast(`补了 ${backgrounds.length} 张，现在共 ${merged.length} 张`, 'success');
    } else {
      updateVoiceWork(work.id, { backgrounds });
      bgIndex.value = 0;
      showToast(`背景图已生成 ${backgrounds.length} 张`, 'success');
    }
  } catch (error) {
    if ((error as { name?: string })?.name !== 'AbortError') {
      const message = error instanceof Error ? error.message : String(error);
      voice.error = message;
      if (auto) showToast(`自动出图失败：${message}`, 'error', 8000);
    }
  } finally {
    voice.busy = '';
    imageProgress.value = '';
    busyController = null;
  }
}

function generateBackgrounds(): void {
  const work = current.value;
  if (!work) return;
  if (bgMode.value === 'append') {
    void runBackgrounds(work, false, { from: bgFrom.value - 1, to: bgTo.value - 1 });
    return;
  }
  void runBackgrounds(work);
}

async function redrawCurrentBackground(): Promise<void> {
  const work = current.value;
  const bg = backgrounds.value[bgIndex.value];
  if (!work || !bg?.path || voice.busy === 'image') return;
  voice.busy = 'image';
  voice.error = '';
  imageProgress.value = '正在重画这张…';
  try {
    const page = await regenerateVoiceBackground(bg.path, {
      width: bg.width || settings.voiceBgWidth,
      height: bg.height || settings.voiceBgHeight,
      artistId: settings.voiceArtistId || undefined,
    });
    const next = work.backgrounds.map((item, index) =>
      index === bgIndex.value
        ? {
            ...item,
            path: page.path,
            seed: page.seed,
            width: page.width,
            height: page.height,
            // 旧图不删：留在柏宝绘图库里，地址记进 history，随时能切回来。
            history: bg.path ? [bg.path, ...(item.history || [])].slice(0, 10) : item.history || [],
          }
        : item,
    );
    updateVoiceWork(work.id, { backgrounds: next });
    showToast('这张重画好了，旧图还在「上一版」里', 'success');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    voice.error = message;
    showToast(`重画失败：${message}`, 'error', 7000);
  } finally {
    voice.busy = '';
    imageProgress.value = '';
  }
}

const canRestoreBackground = computed(() => {
  const bg = backgrounds.value[bgIndex.value];
  return Boolean(bg?.history?.length);
});

/** 切回上一版背景：history 头部换回来，当前这张压回头部，方便来回对比。 */
function restorePreviousBackground(): void {
  const work = current.value;
  const bg = backgrounds.value[bgIndex.value];
  const previous = bg?.history?.[0];
  if (!work || !bg || !previous) return;
  const rest = (bg.history || []).slice(1);
  const next = work.backgrounds.map((item, index) =>
    index === bgIndex.value
      ? {
          ...item,
          path: previous,
          history: [item.path, ...rest].filter((path): path is string => Boolean(path)).slice(0, 10),
        }
      : item,
  );
  updateVoiceWork(work.id, { backgrounds: next });
  showToast('已切回上一版背景', 'success');
}

function hideChrome(): void {
  chromeVisible.value = false;
  linesOpen.value = false;
}

function showChrome(): void {
  chromeVisible.value = true;
  linesOpen.value = settings.voiceLinesOpen;
}

function toggleSubtitle(): void {
  subtitleOn.value = !subtitleOn.value;
  settings.voiceSubtitleOn = subtitleOn.value;
}

function toggleLines(): void {
  linesOpen.value = !linesOpen.value;
  settings.voiceLinesOpen = linesOpen.value;
}

function cycleBg(delta: number): void {
  const total = backgrounds.value.length;
  if (!total) return;
  if (autoBg.value) showToast('已切到手动切图，点「自动」恢复', 'info', 2600);
  autoBg.value = false;
  const next = (bgIndex.value + delta + total) % total;
  preloadBackground(backgrounds.value[next]);
  bgIndex.value = next;
}

function preloadBackground(bg: VoiceBackground | undefined): void {
  if (!bg?.path) return;
  const img = new Image();
  img.src = imageSrc(bg.path);
}

watch(backgrounds, list => list.forEach(preloadBackground), { immediate: true });

function openWork(id: string): void {
  const work = voice.works.find(item => item.id === id);
  if (!work) return;
  stopVoice();
  hideChrome();
  bgConfirm.value = false;
  voice.currentId = work.id;
  bgIndex.value = 0;
  bindVoiceWork(work);
  ui.voiceImmersive = true;
  void nextTick(scrollActiveLine);
}

function backToLibrary(): void {
  stopVoice();
  hideChrome();
  bgConfirm.value = false;
  voice.currentId = '';
  ui.voiceImmersive = false;
  mode.value = 'library';
}

function onToggle(): void {
  const work = current.value;
  if (!work) return;
  if (player.workId !== work.id) bindVoiceWork(work);
  toggleVoice();
}

function playLine(index: number): void {
  const work = current.value;
  if (!work) return;
  if (player.workId !== work.id) bindVoiceWork(work);
  void playVoice(index);
}

function scrollActiveLine(): void {
  const box = linesEl.value;
  if (!box) return;
  const active = box.querySelector<HTMLElement>('.is-active');
  active?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function confirmDelete(work: VoiceWork): Promise<void> {
  const ok = await askConfirm({
    title: `删除「${work.title}」？`,
    text: '会从留声作品库移除该文稿；背景图仍保留在柏宝绘图库，可在那里手动删除。',
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;
  stopVoice();
  void deleteVoiceWork(work.id);
  showToast('作品已删除', 'info');
}

watch(
  () => player.index,
  index => {
    if (autoBg.value && backgrounds.value.length > 1 && lines.value.length) {
      // 图上有位置编号就从第几句开始算（to 缺省表示一直到下一张之前）；
      // 老作品没编号才退回按句数均分。
      let ranged = -1;
      for (let i = 0; i < backgrounds.value.length; i += 1) {
        const bg = backgrounds.value[i];
        if (!Number.isFinite(bg.from)) continue;
        const from = Number(bg.from);
        const to = Number.isFinite(bg.to) ? Number(bg.to) : Infinity;
        if (index >= from && index <= to) ranged = i;
      }
      const per = Math.max(1, Math.ceil(lines.value.length / backgrounds.value.length));
      const next =
        ranged >= 0 ? ranged : Math.min(backgrounds.value.length - 1, Math.floor(index / per));
      if (next !== bgIndex.value) preloadBackground(backgrounds.value[next]);
      bgIndex.value = next;
    }
    void nextTick(scrollActiveLine);
  },
);

watch(
  () => prepare.running,
  (running, previous) => {
    if (previous && !running && prepare.workId === current.value?.id) {
      showToast(
        prepare.failed
          ? `语音已生成 ${prepare.done - prepare.failed}/${prepare.total}，${prepare.failed} 条失败`
          : `语音已生成 ${prepare.done}/${prepare.total}`,
        prepare.failed ? 'warning' : 'success',
      );
    }
  },
);

watch(
  () => prepare.error,
  error => {
    if (error) showToast(error, 'warning');
  },
);

watch(channel, value => {
  settings.voiceChannel = value;
});

watch(
  () => settings.voiceChannel,
  value => {
    if (channel.value !== value) channel.value = value;
  },
);

watch(bgConfirm, open => {
  if (open) refreshImageOptions();
});

watch(
  () => current.value?.id,
  id => {
    ui.voiceImmersive = Boolean(id);
    if (id && current.value) {
      bindVoiceWork(current.value);
      void refreshCachedBgUrls(id);
    } else {
      clearCachedBgUrls();
    }
  },
);

onMounted(async () => {
  setAltCachePrompter(({ speaker, voiceName }) =>
    askConfirm({
      title: '发现已缓存的旧音色音频',
      text: `「${speaker || '本句'}」曾用音色「${voiceName}」生成过缓存。要直接用原缓存播放吗？选取消将按当前音色重新生成。`,
      confirmText: '用原缓存播',
    }),
  );
  await loadVoiceWorks();
  refreshTemplates();
  refreshImageOptions();
  if (voice.currentId && current.value) {
    bindVoiceWork(current.value);
    void refreshCachedBgUrls(current.value.id);
    ui.voiceImmersive = true;
  }
  // 插件加载顺序不固定：柏宝绘晚到时，模板列表要能自己补上。
  hostWindow.addEventListener('st-baibai-image:ready', handleImageReady, { once: true });
});

onBeforeUnmount(() => {
  setAltCachePrompter(null);
  closeConfirm(false);
  hostWindow.removeEventListener('st-baibai-image:ready', handleImageReady);
  clearCachedBgUrls();
  stopVoice();
  ui.voiceImmersive = false;
});
</script>

<template>
  <div class="bba-voice-view">
    <!-- 没有打开作品：新建 / 作品库 -->
    <div v-if="!current" class="bba-voice-home">
      <div class="bba-voice-top-row">
        <label class="bba-voice-import-btn" :class="{ 'is-disabled': !!archiveBusy }" title="导入离线包 (.zip)" aria-label="导入离线包">
          <Icon name="upload" :size="14" />
          <input type="file" accept=".zip,application/zip" style="display: none" :disabled="!!archiveBusy" @change="onImportArchive" />
        </label>
        <div class="bba-voice-switch" role="tablist">
          <button type="button" :class="{ 'is-on': mode === 'create' }" @click="mode = 'create'">新建</button>
          <button type="button" :class="{ 'is-on': mode === 'library' }" @click="mode = 'library'">作品库 {{ voice.works.length }}</button>
        </div>
        <span v-if="archiveBusy" class="bba-voice-hint" style="margin: 0">{{ archiveBusy }}</span>
      </div>

      <section v-if="mode === 'create'" class="bba-voice-create">
        <header class="bba-voice-hero">
          <div class="bba-voice-hero-copy">
            <span class="bba-voice-eyebrow">留声 · 听一段新的</span>
            <h2>今晚想听点什么？</h2>
            <p>选一个语气，留一句要求。柏宝绘写稿，voice 配音，背景从文字里画出来。</p>
          </div>
        </header>

        <div class="bba-voice-form">
          <section class="bba-voice-panel">
            <button type="button" class="bba-voice-panel-head" @click="togglePanel('tone')">
              <span>01 · 语气</span>
              <span class="bba-voice-panel-head-right">
                <small>{{ selectedTemplate?.name || '先选一个' }}</small>
                <Icon
                  class="bba-voice-chevron"
                  :class="{ 'is-open': panels.has('tone') }"
                  name="chevronDown"
                  :size="13"
                />
              </span>
            </button>
            <div v-show="panels.has('tone')" class="bba-voice-panel-body">
              <label class="bba-voice-field bba-voice-field-select">
                <span>文字预设</span>
                <SelectMenu
                  :model-value="selectedPresetId"
                  :options="templateOptions"
                  size="sm"
                  placeholder="选一个文字预设"
                  @update:model-value="selectedPresetId = $event"
                />
              </label>
              <div class="bba-voice-tone-row">
                <small>{{ selectedTemplate?.output === 'json' ? '结构化 JSON · 带情绪和停顿' : '纯文本' }}</small>
                <button type="button" class="bba-voice-edit-presets" @click="editorOpen = true">
                  <Icon name="edit" :size="12" /> 编辑预设
                </button>
              </div>
              <p v-if="!templates.length" class="bba-voice-hint">{{ templatesError }}</p>
            </div>
          </section>

          <section class="bba-voice-panel">
            <button type="button" class="bba-voice-panel-head" @click="togglePanel('time')">
              <span>02 · 这一次</span>
              <span class="bba-voice-panel-head-right">
                <small>{{ timeSummary }}</small>
                <Icon
                  class="bba-voice-chevron"
                  :class="{ 'is-open': panels.has('time') }"
                  name="chevronDown"
                  :size="13"
                />
              </span>
            </button>
            <div v-show="panels.has('time')" class="bba-voice-panel-body">
            <textarea
              v-model="brief"
              class="bba-voice-brief"
              rows="5"
              placeholder="临时要求，例如：雨夜便利店，两个人，十分钟；或者留空让模板自己挑场景。"
            />

            <div class="bba-voice-options">
              <label class="bba-voice-field">
                <span>变化种子</span>
                <input v-model.number="seed" type="number" min="0" step="1" />
                <button type="button" class="bba-voice-mini" @click="seed = randomSeed()">换一个</button>
              </label>
              <label class="bba-voice-field bba-voice-field-select">
                <span>文稿渠道</span>
                <SelectMenu v-model="channel" :options="channelOptions" size="sm" />
              </label>
              <label class="bba-voice-field bba-voice-field-select">
                <span>参考楼层</span>
                <SelectMenu
                  :model-value="String(settings.voiceContextMessages)"
                  :options="contextOptions"
                  size="sm"
                  @update:model-value="settings.voiceContextMessages = Number($event)"
                />
              </label>
              <label class="bba-voice-field bba-voice-field-select">
                <span>篇幅</span>
                <SelectMenu
                  :model-value="String(settings.voiceLineCount)"
                  :options="lineCountOptions"
                  size="sm"
                  @update:model-value="settings.voiceLineCount = Number($event)"
                />
              </label>
              <label class="bba-voice-field bba-voice-field-select">
                <span>放完后</span>
                <SelectMenu
                  v-model="settings.voiceEndAction"
                  :options="endActionOptions"
                  size="sm"
                />
              </label>
            </div>

            <p class="bba-voice-seed-hint">
              种子只影响模板留白处的随机发挥。角色、历史和要求越具体，它影响越小；换一个只换随机细节，不会改角色设定或聊天记录。
            </p>

            <div class="bba-voice-auto">
              <label>
                <input v-model="settings.voiceAutoTts" type="checkbox" />
                生成后自动预配音
              </label>
              <label>
                <input v-model="settings.voiceAutoBackground" type="checkbox" />
                生成后自动出背景（消耗额度）
              </label>
            </div>
            </div>
          </section>
        </div>

        <section class="bba-voice-panel bba-voice-bg-panel">
          <button type="button" class="bba-voice-panel-head" @click="togglePanel('bg')">
            <span>03 · 背景</span>
            <span class="bba-voice-panel-head-right">
              <small>{{ bgSummary }}</small>
              <Icon
                class="bba-voice-chevron"
                :class="{ 'is-open': panels.has('bg') }"
                name="chevronDown"
                :size="13"
              />
            </span>
          </button>
          <div v-show="panels.has('bg')" class="bba-voice-panel-body">
          <div class="bba-voice-bg-grid">
            <label class="bba-voice-field bba-voice-field-select">
              <span>图片预设</span>
              <SelectMenu v-model="settings.voicePresetId" :options="presetOptions" size="sm" />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>画师串</span>
              <SelectMenu v-model="settings.voiceArtistId" :options="artistOptions" size="sm" />
            </label>
            <label class="bba-voice-field">
              <span>张数</span>
              <input
                v-model.number="settings.voiceBgCount"
                type="number"
                min="1"
                max="20"
                step="1"
                @change="clampBgCount"
              />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>画幅</span>
              <SelectMenu
                :model-value="sizeSelectValue"
                :options="sizeOptions"
                size="sm"
                @update:model-value="setBgSize"
              />
            </label>
          </div>
          <label class="bba-voice-bg-note">
            <span>背景要求</span>
            <textarea
              v-model="settings.voiceBgNote"
              rows="3"
              maxlength="200"
              placeholder="可选，例如：器官特写 / 只看手 / 俯视 / 雨夜霓虹"
            />
          </label>
          <div class="bba-voice-auto">
            <label>
              <input v-model="settings.voiceBgAngles" type="checkbox" />
              同一场景多角度（同一场景可出 2–3 张不同景别）
            </label>
          </div>
          <div v-if="isCustomSize" class="bba-voice-custom-size bba-voice-custom-size-create">
            <span>自定义</span>
            <input
              v-model.number="settings.voiceBgWidth"
              type="number"
              min="256"
              max="2048"
              step="64"
              @change="clampBgSize"
            />
            <em>×</em>
            <input
              v-model.number="settings.voiceBgHeight"
              type="number"
              min="256"
              max="2048"
              step="64"
              @change="clampBgSize"
            />
          </div>
          </div>
        </section>

        <section class="bba-voice-panel bba-voice-bg-panel">
          <button type="button" class="bba-voice-panel-head" @click="togglePanel('fx')">
            <span>04 · 动效</span>
            <span class="bba-voice-panel-head-right">
              <small>{{ fxSummary }}</small>
              <Icon
                class="bba-voice-chevron"
                :class="{ 'is-open': panels.has('fx') }"
                name="chevronDown"
                :size="13"
              />
            </span>
          </button>
          <div v-show="panels.has('fx')" class="bba-voice-panel-body">
          <div class="bba-voice-bg-grid">
            <label class="bba-voice-field bba-voice-field-select">
              <span>毛玻璃</span>
              <SelectMenu
                :model-value="settings.voiceGlass ? 'on' : 'off'"
                :options="glassOptions"
                size="sm"
                :disabled="settings.voiceJelly === 'local'"
                @update:model-value="settings.voiceGlass = $event === 'on'"
              />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>水珠</span>
              <SelectMenu
                :model-value="String(settings.voiceGlassBead)"
                :options="beadOptions"
                size="sm"
                :disabled="!settings.voiceGlass || settings.voiceJelly === 'local'"
                @update:model-value="settings.voiceGlassBead = Number($event)"
              />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>果冻</span>
              <SelectMenu v-model="settings.voiceJelly" :options="jellyOptions" size="sm" />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>触发</span>
              <SelectMenu
                v-model="settings.voiceJellyTrigger"
                :options="jellyTriggerOptions"
                size="sm"
                :disabled="settings.voiceJelly === 'off'"
              />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>力度</span>
              <SelectMenu
                :model-value="String(settings.voiceJellyStrength)"
                :options="jellyStrengthOptions"
                size="sm"
                @update:model-value="settings.voiceJellyStrength = Number($event)"
              />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>拖动</span>
              <SelectMenu
                v-model="settings.voiceJellyDrag"
                :options="jellyDragOptions"
                size="sm"
                :disabled="settings.voiceJelly !== 'local'"
              />
            </label>
            <label class="bba-voice-field bba-voice-field-select">
              <span>自动间隔</span>
              <SelectMenu
                :model-value="String(settings.voiceJellyInterval)"
                :options="jellyIntervalOptions"
                size="sm"
                :disabled="jellyInterval === 0"
                @update:model-value="settings.voiceJellyInterval = Number($event)"
              />
            </label>
          </div>
          <div v-if="settings.voiceJelly !== 'off'" class="bba-voice-auto">
            <label>
              <input
                type="checkbox"
                :checked="settings.voiceJellyShake"
                @change="toggleShake(($event.target as HTMLInputElement).checked)"
              />
              摇手机也会动（手机要允许动作权限）
            </label>
          </div>
          <div v-if="settings.voiceJelly === 'whole'" class="bba-voice-anchor">
            <span>摇动中心</span>
            <div class="bba-voice-anchor-grid" role="group" aria-label="摇动中心">
              <button
                v-for="cell in anchorCells"
                :key="cell.key"
                type="button"
                class="bba-voice-anchor-dot"
                :class="{ 'is-on': isJellyAnchor(cell) }"
                :aria-label="cell.label"
                :title="cell.label"
                @click="setJellyAnchor(cell)"
              />
            </div>
          </div>
          <p class="bba-voice-hint">
            毛玻璃和果冻可以只开一个，也可以都开。「整幅摇」是整张背景一起晃，字幕和按钮不动；「触发」选「点一下才摇」就两种模式都不会自己动；「局部摇」会暂时关掉毛玻璃，默认点哪摇哪；想要只让某一块动，再点「选区」把那块涂出来（可选）。
          </p>
          </div>
        </section>

        <footer class="bba-voice-submit">
          <div class="bba-voice-submit-info">
            <strong>{{ selectedTemplate?.name || '未选择模板' }}</strong>
            <small>{{ templates.length }} 个模板 · {{ channel === 'sub' ? '柏宝绘副 API' : '酒馆主 API' }}</small>
          </div>
          <div class="bba-voice-actions">
            <button v-if="voice.busy === 'text'" type="button" class="bba-voice-ghost" @click="cancelBusy">
              取消生成
            </button>
            <button
              v-else
              type="button"
              class="bba-voice-primary is-large"
              :disabled="!canGenerate"
              @click="generate"
            >
              <Icon name="sparkles" :size="16" /> 生成文稿
            </button>
          </div>
        </footer>

        <p v-if="voice.busy === 'text'" class="bba-voice-hint">正在写稿，通常要十几秒…</p>
        <p v-if="voice.error" class="bba-voice-error">{{ voice.error }}</p>
        <p v-if="!textGenReady()" class="bba-voice-hint">
          需要柏宝绘 0.6.7+（`generateText`）。更新后这里会自动出现模板。
        </p>
      </section>

      <section v-else class="bba-voice-library">
        <div v-if="voice.loading" class="bba-voice-hint">正在读作品库…</div>
        <div v-for="group in workGroups" :key="group.character" class="bba-voice-group">
          <header class="bba-voice-group-head">
            <strong>{{ group.character }}</strong>
            <small>{{ group.works.length }} 篇</small>
          </header>
          <article v-for="work in group.works" :key="work.id" class="bba-voice-work" @click="openWork(work.id)">
            <div class="bba-voice-work-main">
              <h3>{{ work.title }}</h3>
              <p>
                {{ work.script.lines.length }} 句 · {{ work.backgrounds.length }} 张背景 · {{ formatShortDate(work.createdAt) }}
                <span v-if="work.cachedAt"> · 离线导入</span>
                <span v-if="chatLabel(work)"> · {{ chatLabel(work) }}</span>
                <span v-if="work.script.summary"> · {{ work.script.summary }}</span>
              </p>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; flex: none">
              <button
                type="button"
                class="bba-voice-work-del"
                :disabled="!!archiveBusy"
                title="打包下载整篇文稿、语音与背景图 (.zip)"
                @click.stop="onDownloadWork(work)"
              >
                下载
              </button>
              <button type="button" class="bba-voice-work-del" @click.stop="confirmDelete(work)">删除</button>
            </div>
          </article>
        </div>
        <p v-if="!voice.works.length && !voice.loading" class="bba-voice-hint">还没有作品。先去「新建」生成一篇，或导入离线包。</p>
      </section>
    </div>

    <!-- 作品页：默认沉浸式，只留一个播放键和右上角「⋯」 -->
    <div v-else class="bba-voice-reader">
      <div class="bba-voice-stage-wrap">
        <VoiceLocalStage
          v-if="settings.voiceJelly === 'local'"
          :src="bgSrc"
          :mask="currentMask"
          :editable="maskEdit"
          :tool="maskTool"
          :brush="maskBrush"
          :playing="player.phase === 'playing'"
          :strength="settings.voiceJellyStrength"
          :interval="jellyInterval"
          :drag="settings.voiceJellyDrag"
          :shake="settings.voiceJellyShake"
          @update:mask="writeMask"
        />
        <VoiceWobble
          v-else
          ref="wobbleRef"
          :enabled="settings.voiceJelly !== 'off'"
          :strength="settings.voiceJellyStrength"
          :interval="jellyInterval"
          :anchor-x="settings.voiceJellyX"
          :anchor-y="settings.voiceJellyY"
        >
          <VoiceStage
            ref="stageRef"
            :src="bgSrc"
            :glass="settings.voiceGlass"
            :bead="settings.voiceGlassBead"
            :rain="settings.voiceGlass && settings.voiceGlassRain"
            @tap="onStageTap"
          />
        </VoiceWobble>

        <!-- 选区编辑条 -->
        <div v-if="maskEdit" class="bba-hot-edit">
          <div class="bba-hot-edit-head">
            <strong>选区</strong>
            <span>在画面上涂要会动的地方，涂过之后只有这里动</span>
            <button type="button" class="bba-hot-done" @click="maskEdit = false">完成</button>
          </div>
          <div class="bba-hot-edit-row">
            <div class="bba-hot-seg">
              <button type="button" :class="{ 'is-on': maskTool === 'brush' }" @click="maskTool = 'brush'">
                画笔
              </button>
              <button type="button" :class="{ 'is-on': maskTool === 'erase' }" @click="maskTool = 'erase'">
                橡皮
              </button>
            </div>
            <label class="bba-hot-size">
              <span>笔刷</span>
              <input
                type="range"
                min="2"
                max="20"
                step="1"
                :value="Math.round(maskBrush * 100)"
                @input="maskBrush = Number(($event.target as HTMLInputElement).value) / 100"
              />
            </label>
            <button type="button" class="bba-hot-del" @click="clearMask">清空</button>
          </div>
        </div>

        <div v-if="busyStatus || archiveBusy" class="bba-voice-status">{{ archiveBusy || busyStatus }}</div>

        <button
          v-if="!chromeVisible"
          type="button"
          class="bba-voice-fab"
          aria-label="显示控制"
          @click="showChrome"
        >
          <Icon name="more" :size="17" />
        </button>

        <div v-if="chromeVisible" class="bba-voice-stage-top">
          <button type="button" class="bba-voice-chip is-icon" aria-label="返回" @click="backToLibrary">
            <Icon name="chevronLeft" :size="15" />
          </button>
          <strong class="bba-voice-stage-title">{{ current.title }}</strong>
          <button
            type="button"
            class="bba-voice-chip is-icon"
            aria-label="背景"
            :disabled="voice.busy === 'image'"
            @click="openBgDialog"
          >
            <Icon name="imagePlus" :size="15" />
          </button>
          <button
            v-if="bgSrc"
            type="button"
            class="bba-voice-chip is-icon"
            aria-label="重画这张"
            :disabled="voice.busy === 'image'"
            @click="redrawCurrentBackground"
          >
            <Icon name="refresh" :size="15" />
          </button>
          <button
            v-if="canRestoreBackground"
            type="button"
            class="bba-voice-chip is-icon"
            aria-label="上一版"
            :disabled="voice.busy === 'image'"
            @click="restorePreviousBackground"
          >
            <Icon name="undo" :size="15" />
          </button>
          <button
            type="button"
            class="bba-voice-chip is-icon"
            aria-label="打包下载"
            :disabled="!!archiveBusy"
            @click="onDownloadWork(current)"
          >
            <Icon name="download" :size="15" />
          </button>
          <button type="button" class="bba-voice-chip is-icon" aria-label="收起控制" @click="hideChrome">
            <Icon name="chevronUp" :size="15" />
          </button>
          <button type="button" class="bba-voice-chip is-icon" aria-label="关闭相册" @click="closeAlbum">
            <Icon name="close" :size="15" />
          </button>
        </div>

        <button v-if="bgSrc && chromeVisible" type="button" class="bba-voice-reset" @click="stageRef?.reset()">
          重擦
        </button>

        <div v-if="(chromeVisible || subtitleOn) && !maskEdit" class="bba-voice-overlay">
          <span class="bba-voice-speaker">{{ activeLine?.speaker || '旁白' }}</span>
          <p class="bba-voice-text">{{ activeLine?.translation || activeLine?.text || '点播放，从第一句开始。' }}</p>
          <small v-if="activeLine?.translation" class="bba-voice-original">{{ activeLine?.text }}</small>
        </div>

        <button
          v-if="!chromeVisible"
          type="button"
          class="bba-voice-immersive-play"
          :class="{ 'is-busy': player.phase === 'loading' }"
          :aria-label="player.phase === 'playing' ? '暂停' : '播放'"
          @click="onToggle"
        >
          <Icon :name="player.phase === 'playing' ? 'pause' : 'play'" :size="22" />
        </button>

        <div v-if="bgConfirm" class="bba-voice-confirm" @click.self="bgConfirm = false">
          <div class="bba-voice-confirm-card">
            <strong>{{ bgMode === 'append' ? `补充 ${settings.voiceBgCount} 张？` : `生成 ${settings.voiceBgCount} 张背景？` }}</strong>
            <p>用柏宝绘的图片预设和画师串出图，可能消耗额度；图会存进柏宝绘图库的「留声_{{ current.title }}」目录。</p>
            <div class="bba-voice-confirm-mode">
              <button
                type="button"
                :class="{ 'is-on': bgMode === 'replace' }"
                @click="bgMode = 'replace'"
              >
                重出全部
              </button>
              <button
                type="button"
                :class="{ 'is-on': bgMode === 'append' }"
                @click="bgMode = 'append'"
              >
                补充几张
              </button>
            </div>
            <button
              v-if="bgSrc"
              type="button"
              class="bba-voice-confirm-redraw"
              @click="bgConfirm = false; redrawCurrentBackground()"
            >
              只重画当前这张（原提示词换种子，其他图不动）
            </button>
            <div v-if="bgMode === 'append'" class="bba-voice-confirm-range">
              <span>只补第</span>
              <input v-model.number="bgFrom" type="number" min="1" :max="lines.length" />
              <span>到</span>
              <input v-model.number="bgTo" type="number" min="1" :max="lines.length" />
              <span>句</span>
            </div>
            <div class="bba-voice-confirm-options">
              <label>
                <span>图片预设</span>
                <SelectMenu v-model="settings.voicePresetId" :options="presetOptions" size="sm" />
              </label>
              <label>
                <span>画师串</span>
                <SelectMenu v-model="settings.voiceArtistId" :options="artistOptions" size="sm" />
              </label>
              <label>
                <span>张数</span>
                <input
                  v-model.number="settings.voiceBgCount"
                  type="number"
                  min="1"
                  max="20"
                  step="1"
                  @change="clampBgCount"
                />
              </label>
              <label>
                <span>画幅</span>
                <SelectMenu
                  :model-value="sizeSelectValue"
                  :options="sizeOptions"
                  size="sm"
                  @update:model-value="setBgSize"
                />
              </label>
              <div v-if="isCustomSize" class="bba-voice-custom-size">
                <span>自定义</span>
                <input
                  v-model.number="settings.voiceBgWidth"
                  type="number"
                  min="256"
                  max="2048"
                  step="64"
                  @change="clampBgSize"
                />
                <em>×</em>
                <input
                  v-model.number="settings.voiceBgHeight"
                  type="number"
                  min="256"
                  max="2048"
                  step="64"
                  @change="clampBgSize"
                />
              </div>
            </div>
            <label class="bba-voice-bg-note bba-voice-bg-note-dialog">
              <span>背景要求</span>
              <textarea
                v-model="settings.voiceBgNote"
                rows="3"
                maxlength="200"
                placeholder="可选，例如：器官特写 / 只看手 / 俯视"
              />
            </label>
            <div class="bba-voice-auto">
              <label>
                <input v-model="settings.voiceBgAngles" type="checkbox" />
                同一场景多角度（同一场景可出 2–3 张不同景别）
              </label>
            </div>
            <div class="bba-voice-confirm-actions">
              <button type="button" class="bba-voice-ghost" @click="bgConfirm = false">先不</button>
              <button type="button" class="bba-voice-primary" @click="generateBackgrounds">开始出图</button>
            </div>
          </div>
        </div>
      </div>

      <div v-if="chromeVisible" class="bba-voice-controls">
        <button type="button" class="bba-voice-control" aria-label="上一句" @click="previousVoiceLine">
          <Icon name="skipBack" :size="16" />
        </button>
        <button type="button" class="bba-voice-play" :aria-label="player.phase === 'playing' ? '暂停' : '播放'" @click="onToggle">
          <Icon :name="player.phase === 'playing' ? 'pause' : 'play'" :size="18" />
        </button>
        <button type="button" class="bba-voice-control" aria-label="下一句" @click="nextVoiceLine">
          <Icon name="skipForward" :size="16" />
        </button>
        <span class="bba-voice-count">{{ lines.length ? player.index + 1 : 0 }} / {{ lines.length }}</span>
        <button type="button" class="bba-voice-control" aria-label="停止" @click="stopVoice">
          <Icon name="close" :size="15" />
        </button>
        <span class="bba-voice-control-spacer" />
        <template v-if="backgrounds.length > 1">
          <button type="button" class="bba-voice-pill" aria-label="上一张背景" @click="cycleBg(-1)">‹</button>
          <span class="bba-voice-bg-counter">背景 {{ bgIndex + 1 }}/{{ backgrounds.length }}</span>
          <button type="button" class="bba-voice-pill" aria-label="下一张背景" @click="cycleBg(1)">›</button>
          <button
            type="button"
            class="bba-voice-pill"
            :class="{ 'is-on': autoBg }"
            title="背景跟着台词自动换；手动切过图会切成手动"
            @click="autoBg = !autoBg"
          >
            {{ autoBg ? '自动切图' : '手动切图' }}
          </button>
        </template>
        <button
          v-if="backgrounds.length && bgSrc"
          type="button"
          class="bba-voice-pill"
          :disabled="voice.busy === 'image'"
          title="用这张图自己的提示词重画一张，其他图不动"
          @click="redrawCurrentBackground"
        >
          重画
        </button>
        <button
          type="button"
          class="bba-voice-pill"
          :class="{ 'is-on': linesOpen }"
          @click="toggleLines"
        >
          台本
        </button>
        <button
          v-if="settings.voiceGlass"
          type="button"
          class="bba-voice-pill"
          :class="{ 'is-on': settings.voiceGlassRain }"
          @click="settings.voiceGlassRain = !settings.voiceGlassRain"
        >
          雨滴
        </button>
        <button
          v-if="settings.voiceJelly === 'local'"
          type="button"
          class="bba-voice-pill bba-voice-pill-icon"
          :class="{ 'is-on': maskEdit }"
          title="选区（可选）：想让只有某块动时再涂"
          aria-label="选区"
          @click="maskEdit = !maskEdit"
        >
          <Icon name="brush" :size="13" />
        </button>
        <button
          v-if="settings.voiceJelly !== 'local'"
          type="button"
          class="bba-voice-pill"
          :class="{ 'is-on': settings.voiceJelly !== 'off' }"
          @click="shakeNow"
        >
          摇一下
        </button>
        <button
          type="button"
          class="bba-voice-pill"
          :class="{ 'is-on': subtitleOn }"
          @click="toggleSubtitle"
        >
          字幕
        </button>
      </div>

      <div v-if="linesOpen && chromeVisible" ref="linesEl" class="bba-voice-lines">
        <div class="bba-voice-lines-head">
          <span>台本 · 语种由 voice 配音页里这个人的设置决定</span>
          <button type="button" class="bba-voice-mini" @click="linesOpen = false">收起</button>
        </div>
        <div class="bba-voice-voices">
          <span v-for="row in speakerRows" :key="row.name" class="bba-voice-voice-chip" :class="{ 'is-ok': row.status.ready }">
            {{ row.name }} → {{ row.voiceRole }}
            <em>{{ row.status.ready ? row.status.engine || '可用' : row.status.missing }}</em>
          </span>
          <button type="button" class="bba-voice-mini" @click="openVoicePanel">去 voice 配角色</button>
        </div>
        <button
          v-for="(line, index) in lines"
          :key="index"
          type="button"
          class="bba-voice-line"
          :class="{ 'is-active': index === player.index }"
          @click="playLine(index)"
        >
          <span>{{ line.speaker }}</span>
          <div class="bba-voice-line-body">
            <p>{{ line.translation || line.text }}</p>
            <small v-if="line.translation">{{ line.text }}</small>
          </div>
        </button>
      </div>

      <p v-if="player.error" class="bba-voice-error">{{ player.error }}</p>
      <p v-if="voice.error" class="bba-voice-error">{{ voice.error }}</p>
    </div>

    <TextPresetEditor :open="editorOpen" @close="closePresetEditor" @saved="onPresetSaved" />
    <AppDialog
      v-if="dialog"
      :title="dialog.title"
      :text="dialog.text"
      :confirm-text="dialog.confirmText"
      :danger="dialog.danger"
      @confirm="closeConfirm(true)"
      @cancel="closeConfirm(false)"
    />
  </div>
</template>

<style scoped>
.bba-voice-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.bba-voice-home {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 16px 22px;
}

.bba-voice-top-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
}
.bba-voice-import-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-dim);
  cursor: pointer;
  flex: none;
  transition: background 0.16s, color 0.16s;
}
.bba-voice-import-btn:hover {
  background: rgba(var(--bba-ink-rgb), 0.12);
  color: var(--bba-text);
}
.bba-voice-import-btn.is-disabled {
  opacity: 0.45;
  pointer-events: none;
}
.bba-voice-switch {
  display: inline-flex;
  gap: 3px;
  padding: 3px;
  border-radius: 999px;
  background: rgba(var(--bba-ink-rgb), 0.06);
}
.bba-voice-switch button {
  border: 0;
  background: none;
  color: var(--bba-dim);
  font-size: 12px;
  padding: 5px 14px;
  border-radius: 999px;
  cursor: pointer;
}
.bba-voice-switch button.is-on {
  background: var(--bba-accent);
  color: var(--bba-strong-text);
  font-weight: 600;
}

.bba-voice-create {
  padding-bottom: 4px;
}
.bba-voice-hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 2px 18px;
}
.bba-voice-hero-copy {
  min-width: 0;
}
.bba-voice-eyebrow {
  font-size: 10px;
  letter-spacing: 0.14em;
  color: var(--bba-accent);
}
.bba-voice-hero h2 {
  margin: 6px 0 6px;
  font-size: 26px;
  line-height: 1.15;
  letter-spacing: -0.02em;
  color: var(--bba-text-strong);
}
.bba-voice-hero p {
  margin: 0;
  max-width: 54ch;
  font-size: 12px;
  line-height: 1.7;
  color: var(--bba-dim);
}
.bba-voice-edit-presets {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 1px solid var(--bba-panel-border);
  border-radius: 7px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-text);
  font: inherit;
  font-size: 10px;
  padding: 3px 6px;
  cursor: pointer;
}
.bba-voice-edit-presets:hover {
  background: rgba(var(--bba-ink-rgb), 0.08);
}

.bba-voice-form {
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 12px;
  align-items: start;
}
.bba-voice-panel {
  border: 1px solid var(--bba-panel-border);
  border-radius: 16px;
  background: rgba(var(--bba-ink-rgb), 0.025);
  padding: 12px;
}
.bba-voice-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
  font-size: 10.5px;
  letter-spacing: 0.12em;
  color: var(--bba-dim);
}
.bba-voice-panel-head:hover {
  color: var(--bba-text);
}
.bba-voice-panel-body {
  margin-top: 10px;
}
.bba-voice-chevron {
  flex: none;
  transition: transform 0.18s ease;
  color: var(--bba-dim);
}
.bba-voice-chevron.is-open {
  transform: rotate(180deg);
}
.bba-voice-tone-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 8px;
}
.bba-voice-tone-row small {
  font-size: 10.5px;
  color: var(--bba-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-voice-panel-head small {
  letter-spacing: 0;
  font-size: 10.5px;
  color: var(--bba-accent);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-voice-bg-panel {
  margin-top: 12px;
}
.bba-voice-bg-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.bba-voice-bg-grid .bba-voice-field {
  min-width: 0;
}
.bba-voice-custom-size-create {
  margin-top: 9px;
}
.bba-voice-anchor {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-voice-anchor > span {
  flex: none;
}
.bba-voice-anchor-grid {
  display: grid;
  grid-template-columns: repeat(3, 22px);
  grid-template-rows: repeat(3, 22px);
  gap: 4px;
}
.bba-voice-anchor-dot {
  all: unset;
  box-sizing: border-box;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  border: 1px solid var(--bba-panel-border);
  background: rgba(var(--bba-ink-rgb), 0.04);
  cursor: pointer;
  position: relative;
}
.bba-voice-anchor-dot::after {
  content: '';
  position: absolute;
  inset: 7px;
  border-radius: 50%;
  background: var(--bba-dim);
  opacity: 0.45;
}
.bba-voice-anchor-dot.is-on {
  border-color: var(--bba-accent);
  background: rgba(var(--bba-accent-rgb, 120, 120, 255), 0.16);
}
.bba-voice-anchor-dot.is-on::after {
  background: var(--bba-accent);
  opacity: 1;
}
.bba-hot-edit {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 12px;
  z-index: 8;
  padding: 12px 14px 13px;
  border-radius: 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 16, 24, 0.78);
  backdrop-filter: blur(18px) saturate(1.2);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
  color: #fff;
}
.bba-hot-edit-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 10px;
}
.bba-hot-edit-head strong {
  font-size: 13px;
  letter-spacing: 0.02em;
}
.bba-hot-edit-head span {
  flex: 1;
  min-width: 0;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.5);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-hot-done {
  all: unset;
  flex: none;
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--bba-accent);
  color: #1b1216;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.bba-hot-edit-row {
  display: flex;
  align-items: center;
  gap: 10px;
}
.bba-hot-seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.08);
}
.bba-hot-seg button {
  all: unset;
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.62);
  cursor: pointer;
}
.bba-hot-seg button.is-on {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
}
.bba-hot-size {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.62);
}
.bba-hot-size input[type='range'] {
  flex: 1;
  min-width: 0;
  accent-color: var(--bba-accent);
}
.bba-hot-del {
  all: unset;
  flex: none;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 120, 120, 0.5);
  color: #ff9d9d;
  font-size: 11px;
  cursor: pointer;
}
.bba-voice-panel-head-right {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bba-voice-templates {
  display: grid;
  grid-template-columns: 1fr;
  gap: 6px;
}
.bba-voice-template {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 10px 11px;
  border-radius: 11px;
  border: 1px solid var(--bba-panel-border);
  background: rgba(var(--bba-ink-rgb), 0.03);
  color: var(--bba-text);
  cursor: pointer;
  transition: border-color 0.16s ease, background 0.16s ease;
}
.bba-voice-template:hover {
  background: rgba(var(--bba-ink-rgb), 0.055);
}
.bba-voice-template-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bba-voice-template strong {
  font-size: 13px;
  font-weight: 600;
}
.bba-voice-template-kind {
  flex: none;
  font-size: 9px;
  padding: 2px 6px;
  border-radius: 999px;
  color: #7d927d;
  background: rgba(125, 146, 125, 0.16);
}
.bba-voice-template small {
  font-size: 9.5px;
  color: var(--bba-dim);
}
.bba-voice-template.is-on {
  border-color: rgba(125, 146, 125, 0.55);
  background: rgba(125, 146, 125, 0.1);
}
.bba-voice-template.is-on small {
  color: #7d927d;
}

.bba-voice-brief {
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
  min-height: 132px;
  padding: 11px 12px;
  border-radius: 12px;
  border: 1px solid var(--bba-panel-border);
  background: rgba(var(--bba-ink-rgb), 0.035);
  color: var(--bba-text);
  font: inherit;
  font-size: 13px;
  line-height: 1.65;
}
.bba-voice-brief:focus {
  outline: none;
  border-color: rgba(125, 146, 125, 0.55);
}

.bba-voice-options {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 12px 0 8px;
}
.bba-voice-field {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-voice-field input {
  width: 104px;
  height: 28px;
  box-sizing: border-box;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  color: var(--bba-text);
  font: inherit;
  font-size: 11.5px;
}
.bba-voice-field-select {
  flex: 1;
  min-width: 170px;
}
.bba-voice-field-select :deep(.bba-select) {
  flex: 1;
  min-width: 0;
}
.bba-voice-mini {
  border: 0;
  background: rgba(var(--bba-ink-rgb), 0.07);
  color: var(--bba-text);
  border-radius: 8px;
  padding: 5px 8px;
  font-size: 11px;
  cursor: pointer;
}
.bba-voice-mini:hover {
  background: rgba(var(--bba-ink-rgb), 0.11);
}
.bba-voice-seed-hint {
  margin: 0;
  font-size: 10.5px;
  line-height: 1.65;
  color: rgba(var(--bba-ink-rgb), 0.42);
}
.bba-voice-auto {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px dashed var(--bba-line);
}
.bba-voice-auto label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--bba-dim);
  cursor: pointer;
}
.bba-voice-auto input {
  accent-color: #7d927d;
}

.bba-voice-submit {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 14px;
  padding: 12px 2px 0;
  border-top: 1px solid var(--bba-line);
}
.bba-voice-submit-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bba-voice-submit-info strong {
  font-size: 12px;
  color: var(--bba-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-voice-submit-info small {
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-voice-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}
.bba-voice-primary,
.bba-voice-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  border-radius: 10px;
  padding: 9px 16px;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.bba-voice-primary {
  background: var(--bba-accent);
  color: var(--bba-strong-text);
}
.bba-voice-primary.is-large {
  padding: 11px 22px;
  border-radius: 12px;
  font-size: 13.5px;
  box-shadow: 0 12px 26px -14px rgba(var(--bba-accent-rgb), 0.7);
}
.bba-voice-primary:disabled {
  opacity: 0.45;
  cursor: default;
  box-shadow: none;
}
.bba-voice-ghost {
  background: rgba(var(--bba-ink-rgb), 0.07);
  color: var(--bba-text);
}

.bba-voice-hint {
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--bba-dim);
}
.bba-voice-error {
  margin: 10px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--bba-danger);
}

.bba-voice-library {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bba-voice-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.bba-voice-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px;
  color: var(--bba-dim);
}
.bba-voice-group-head strong {
  font-size: 12px;
  color: var(--bba-text);
}
.bba-voice-group-head small {
  font-size: 10px;
}
.bba-voice-work {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 13px;
  border-radius: 12px;
  border: 1px solid var(--bba-panel-border);
  background: rgba(var(--bba-ink-rgb), 0.035);
  cursor: pointer;
}
.bba-voice-work-main {
  flex: 1;
  min-width: 0;
}
.bba-voice-work h3 {
  margin: 0 0 3px;
  font-size: 14px;
  color: var(--bba-text-strong);
}
.bba-voice-work p {
  margin: 0;
  font-size: 11px;
  color: var(--bba-dim);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bba-voice-work-del {
  flex: none;
  border: 0;
  background: none;
  color: var(--bba-dim);
  font-size: 11px;
  cursor: pointer;
  padding: 4px 6px;
}
.bba-voice-work-del:hover {
  color: var(--bba-danger);
}

/* —— 作品页 —— */
.bba-voice-reader {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.bba-voice-stage-wrap {
  position: relative;
  flex: 1;
  min-height: 240px;
  overflow: hidden;
}
.bba-voice-stage-top {
  position: absolute;
  top: 10px;
  left: 10px;
  right: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  z-index: 3;
}
.bba-voice-status {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 4;
  padding: 5px 10px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.44);
  color: rgba(255, 255, 255, 0.86);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  backdrop-filter: blur(8px);
  pointer-events: none;
}
.bba-voice-fab {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 4;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.36);
  color: rgba(255, 255, 255, 0.82);
  backdrop-filter: blur(10px);
  cursor: pointer;
}
.bba-voice-fab:hover {
  background: rgba(0, 0, 0, 0.5);
}
.bba-voice-immersive-play {
  position: absolute;
  left: 14px;
  top: 14px;
  z-index: 4;
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.42);
  color: #fff;
  backdrop-filter: blur(12px);
  box-shadow: 0 14px 34px -16px rgba(0, 0, 0, 0.8);
  cursor: pointer;
  transition: transform 0.16s ease, background 0.16s ease;
}
.bba-voice-immersive-play:hover {
  background: rgba(0, 0, 0, 0.56);
  transform: scale(1.04);
}
.bba-voice-immersive-play.is-busy {
  animation: bba-voice-pulse 1.4s ease-in-out infinite;
}
@keyframes bba-voice-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 0 rgba(255, 255, 255, 0.12);
  }
  50% {
    box-shadow: 0 0 0 10px rgba(255, 255, 255, 0);
  }
}
.bba-voice-stage-title {
  flex: 1;
  min-width: 0;
  text-align: center;
  font-size: 13px;
  color: #fff;
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.6);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-voice-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 0;
  border-radius: 999px;
  padding: 6px 10px;
  background: rgba(0, 0, 0, 0.42);
  color: #fff;
  font: inherit;
  font-size: 11.5px;
  backdrop-filter: blur(8px);
  cursor: pointer;
}
.bba-voice-chip.is-icon {
  width: 32px;
  height: 32px;
  padding: 0;
  flex: none;
}
.bba-voice-chip:disabled {
  opacity: 0.6;
}
.bba-voice-reset {
  position: absolute;
  right: 12px;
  bottom: 82px;
  z-index: 3;
  border: 0;
  border-radius: 999px;
  padding: 5px 10px;
  background: rgba(0, 0, 0, 0.4);
  color: rgba(255, 255, 255, 0.82);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.bba-voice-overlay {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 46px 20px 18px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.68), rgba(0, 0, 0, 0));
  pointer-events: none;
  z-index: 2;
}
.bba-voice-speaker {
  display: inline-block;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: rgba(255, 255, 255, 0.62);
  margin-bottom: 4px;
}
.bba-voice-text {
  margin: 0;
  font-size: 17px;
  line-height: 1.6;
  color: #fff;
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.5);
  max-height: 5.2em;
  overflow: hidden;
}
.bba-voice-original {
  display: block;
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 1.5;
  color: rgba(255, 255, 255, 0.62);
  text-shadow: 0 1px 8px rgba(0, 0, 0, 0.5);
  max-height: 3em;
  overflow: hidden;
}
.bba-voice-confirm {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  padding: 20px;
}
.bba-voice-confirm-card {
  width: min(360px, 100%);
  border-radius: 14px;
  padding: 16px;
  background: var(--bba-panel-solid);
  border: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
}
.bba-voice-confirm-card strong {
  font-size: 14px;
  color: var(--bba-text-strong);
}
.bba-voice-confirm-card p {
  margin: 8px 0 14px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--bba-dim);
}
.bba-voice-confirm-redraw {
  all: unset;
  display: block;
  margin: 0 0 12px;
  font-size: 11px;
  color: var(--bba-accent);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.bba-voice-confirm-mode {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: rgba(var(--bba-ink-rgb), 0.05);
  margin-bottom: 12px;
}
.bba-voice-confirm-mode button {
  all: unset;
  padding: 5px 14px;
  border-radius: 8px;
  font-size: 11px;
  color: var(--bba-dim);
  cursor: pointer;
}
.bba-voice-confirm-mode button.is-on {
  background: var(--bba-accent);
  color: #1b1216;
  font-weight: 600;
}
.bba-voice-confirm-range {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 12px;
  font-size: 11.5px;
  color: var(--bba-dim);
}
.bba-voice-confirm-range input {
  width: 64px;
  height: 28px;
  box-sizing: border-box;
  padding: 3px 7px;
  border-radius: 8px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  color: var(--bba-text);
  font: inherit;
  font-size: 11px;
}
.bba-voice-confirm-options {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 14px;
}
.bba-voice-confirm-options label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--bba-dim);
}
.bba-voice-confirm-options span {
  flex: none;
  width: 54px;
}
.bba-voice-confirm-options select {
  flex: 1;
  min-width: 0;
  padding: 5px 7px;
  border-radius: 8px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  color: var(--bba-text);
  font: inherit;
  font-size: 11.5px;
}
.bba-voice-confirm-options :deep(.bba-select) {
  flex: 1;
  min-width: 0;
}
.bba-voice-bg-note {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 9px;
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-voice-bg-note > span {
  flex: none;
}
.bba-voice-bg-note textarea {
  width: 100%;
  min-height: 66px;
  box-sizing: border-box;
  padding: 7px 9px;
  border-radius: 10px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  color: var(--bba-text);
  font: inherit;
  font-size: 11.5px;
  line-height: 1.55;
  resize: vertical;
}
.bba-voice-bg-note textarea:focus {
  outline: none;
  border-color: var(--bba-accent-line);
}
.bba-voice-bg-note-dialog {
  margin: 0 0 12px;
}
.bba-voice-custom-size {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--bba-dim);
}
.bba-voice-custom-size span {
  flex: none;
  width: 54px;
}
.bba-voice-custom-size input {
  width: 68px;
  height: 28px;
  box-sizing: border-box;
  padding: 3px 6px;
  border-radius: 8px;
  border: 1px solid var(--bba-panel-border);
  background: var(--bba-panel-solid);
  color: var(--bba-text);
  font: inherit;
  font-size: 11px;
}
.bba-voice-custom-size em {
  font-style: normal;
  color: var(--bba-dim);
}
.bba-voice-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.bba-voice-progress {
  flex: none;
  padding: 6px 14px;
  font-size: 11px;
  color: var(--bba-dim);
  background: rgba(var(--bba-ink-rgb), 0.03);
}

.bba-voice-controls {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  row-gap: 6px;
  gap: 10px;
  padding: 10px 14px;
  border-top: 1px solid var(--bba-line);
  background: var(--bba-bar-bg);
}
.bba-voice-control,
.bba-voice-play {
  display: grid;
  place-items: center;
  border: 0;
  cursor: pointer;
}
.bba-voice-control {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-text);
}
.bba-voice-play {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  background: var(--bba-accent);
  color: var(--bba-strong-text);
}
.bba-voice-count {
  margin-left: auto;
  font-size: 11px;
  color: var(--bba-dim);
  font-variant-numeric: tabular-nums;
}
.bba-voice-bg-counter {
  flex: none;
  font-size: 10.5px;
  color: var(--bba-dim);
  letter-spacing: 0.02em;
}
.bba-voice-control-spacer {
  flex: 0 0 6px;
}
.bba-voice-pill {
  border: 1px solid var(--bba-panel-border);
  border-radius: 999px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: var(--bba-dim);
  font: inherit;
  font-size: 10.5px;
  padding: 5px 9px;
  cursor: pointer;
}
.bba-voice-pill-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  padding: 0;
  height: 24px;
}
.bba-voice-pill.is-on {
  color: #7d927d;
  border-color: rgba(125, 146, 125, 0.5);
  background: rgba(125, 146, 125, 0.12);
}

.bba-voice-lines {
  flex: 0 0 34%;
  min-height: 96px;
  overflow-y: auto;
  padding: 8px 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.bba-voice-lines-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 2px 4px 6px;
  font-size: 10px;
  color: var(--bba-dim);
}
.bba-voice-voices {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 0 4px 6px;
}
.bba-voice-voice-chip {
  font-size: 9.5px;
  padding: 3px 6px;
  border-radius: 999px;
  background: rgba(var(--bba-ink-rgb), 0.06);
  color: var(--bba-dim);
}
.bba-voice-voice-chip.is-ok {
  color: #7d927d;
  background: rgba(125, 146, 125, 0.14);
}
.bba-voice-voice-chip em {
  font-style: normal;
  opacity: 0.72;
  margin-left: 3px;
}
.bba-voice-line {
  display: flex;
  gap: 9px;
  text-align: left;
  border: 0;
  border-radius: 9px;
  padding: 7px 9px;
  background: none;
  color: var(--bba-text);
  cursor: pointer;
}
.bba-voice-line span {
  flex: none;
  width: 54px;
  font-size: 10.5px;
  color: var(--bba-dim);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bba-voice-line-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bba-voice-line p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
}
.bba-voice-line-body small {
  font-size: 10px;
  line-height: 1.45;
  color: var(--bba-dim);
}
.bba-voice-line.is-active {
  background: var(--bba-accent-soft);
}
.bba-voice-line.is-active span {
  color: var(--bba-accent);
}

@media (max-width: 760px) {
  .bba-voice-home {
    padding: 12px 12px 20px;
  }
  .bba-voice-hero {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding-bottom: 14px;
  }
  .bba-voice-hero h2 {
    font-size: 22px;
  }
  .bba-voice-form {
    grid-template-columns: 1fr;
  }
  .bba-voice-bg-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .bba-voice-submit {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .bba-voice-actions {
    margin-left: 0;
  }
  .bba-voice-primary.is-large {
    width: 100%;
  }
  .bba-voice-stage-wrap {
    min-height: 200px;
  }
  .bba-voice-text {
    font-size: 16px;
  }
  .bba-voice-lines {
    flex-basis: 38%;
  }
  .bba-voice-controls {
    flex-wrap: wrap;
    row-gap: 6px;
  }
  .bba-voice-status {
    bottom: 14px;
  }
}
</style>
