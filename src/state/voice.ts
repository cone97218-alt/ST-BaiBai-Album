import { computed, reactive } from 'vue';
import { kvGetStrict, kvSetStrict } from '@/core/db';
import { currentCharacterName, currentChatId } from '@/core/env';
import { deleteImage } from '@/core/images';
import { deleteVoiceCache } from '@/core/voiceArchive';
import type { VoiceBackground, VoiceScript } from '@/core/voiceApi';

/**
 * 留声自己的数据：作品库。
 *
 * 文稿、背景图路径、播放进度存在这里；用户点「离线缓存」或「打包下载」后，
 * 语音与背景图本体会一并存入 IndexedDB（`voice:cache:<id>`），断网或清理后也能直接播。
 */

const KEY = 'voice:works:v1';
const MAX_WORKS = 60;

export type VoiceStyle = 'wipe' | 'elastic' | 'touch';

export interface VoiceWork {
  id: string;
  title: string;
  presetId: string;
  presetName: string;
  brief: string;
  seed: number;
  createdAt: number;
  /** 角色档名（生成时当前聊天角色），作品库按它分组。 */
  character?: string;
  /** 聊天档 id（生成时当前聊天）。 */
  chatId?: string;
  script: VoiceScript;
  backgrounds: VoiceBackground[];
  style: VoiceStyle;
  progress: { line: number; playedAt: number };
  /** 本机离线缓存写入时间（语音 + 背景图均已存进 IndexedDB 时有值）。 */
  cachedAt?: number;
}

export const voice = reactive({
  works: [] as VoiceWork[],
  loaded: false,
  loading: false,
  currentId: '',
  /** 正在做的事：写稿 / 出图；空串 = 空闲。 */
  busy: '' as '' | 'text' | 'image',
  error: '',
});

export const currentVoiceWork = computed<VoiceWork | null>(
  () => voice.works.find(work => work.id === voice.currentId) ?? null,
);

function normalizeWork(raw: unknown): VoiceWork | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Partial<VoiceWork>;
  if (!o.id || !o.script || !Array.isArray(o.script.lines)) return null;
  const script: VoiceScript = {
    title: String(o.script.title || o.title || '未命名').slice(0, 40),
    summary: String(o.script.summary || '').slice(0, 120),
    layout:
      o.script.layout === 'left-third' || o.script.layout === 'center-back' || o.script.layout === 'top-down'
        ? o.script.layout
        : 'right-third',
    speakers: Array.isArray(o.script.speakers)
      ? o.script.speakers
          .filter(item => item && typeof item.name === 'string')
          .map(item => ({ name: item.name, voiceRole: item.voiceRole || item.name }))
      : [],
    lines: o.script.lines
      .filter(line => line && typeof line.text === 'string' && line.text.trim())
      .map(line => ({
        speaker: String(line.speaker || '旁白'),
        text: String(line.text).slice(0, 400),
        ...(line.translation ? { translation: String(line.translation).slice(0, 400) } : {}),
        ...(line.emotion ? { emotion: String(line.emotion).slice(0, 20) } : {}),
        ...(Number.isFinite(line.pauseAfter) ? { pauseAfter: Number(line.pauseAfter) } : {}),
      })),
  };
  if (!script.lines.length) return null;
  return {
    id: String(o.id),
    title: String(o.title || script.title).slice(0, 60),
    presetId: String(o.presetId || ''),
    presetName: String(o.presetName || ''),
    brief: String(o.brief || '').slice(0, 4000),
    seed: Number.isFinite(o.seed) ? Number(o.seed) : 0,
    createdAt: Number.isFinite(o.createdAt) ? Number(o.createdAt) : Date.now(),
    character: typeof o.character === 'string' ? o.character : '',
    chatId: typeof o.chatId === 'string' ? o.chatId : '',
    script,
    backgrounds: Array.isArray(o.backgrounds)
      ? o.backgrounds
          .filter(item => item && typeof item === 'object')
          .map(item => ({
            path: typeof item.path === 'string' ? item.path : null,
            seed: Number.isFinite(item.seed) ? Number(item.seed) : 0,
            width: Number.isFinite(item.width) ? Number(item.width) : 0,
            height: Number.isFinite(item.height) ? Number(item.height) : 0,
            position: String(item.position || ''),
            mask: typeof item.mask === 'string' ? item.mask : '',
            ...(Number.isFinite(Number(item.from)) ? { from: Math.max(0, Math.round(Number(item.from))) } : {}),
            ...(Number.isFinite(Number(item.to)) ? { to: Math.max(0, Math.round(Number(item.to))) } : {}),
            ...(Array.isArray(item.history)
              ? {
                  history: item.history
                    .filter((path): path is string => typeof path === 'string' && Boolean(path))
                    .slice(0, 10),
                }
              : {}),
          }))
      : [],
    style: o.style === 'elastic' || o.style === 'touch' ? o.style : 'wipe',
    progress: {
      line: Number.isFinite(o.progress?.line) ? Math.max(0, Math.floor(Number(o.progress?.line))) : 0,
      playedAt: Number.isFinite(o.progress?.playedAt) ? Number(o.progress?.playedAt) : 0,
    },
    ...(Number.isFinite(o.cachedAt) && Number(o.cachedAt) > 0 ? { cachedAt: Number(o.cachedAt) } : {}),
  };
}

export async function loadVoiceWorks(): Promise<void> {
  if (voice.loaded || voice.loading) return;
  voice.loading = true;
  try {
    const { ok, value } = await kvGetStrict<unknown>(KEY);
    if (ok && Array.isArray(value)) {
      voice.works = value
        .map(normalizeWork)
        .filter((work): work is VoiceWork => Boolean(work))
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MAX_WORKS);
    }
    voice.loaded = true;
  } finally {
    voice.loading = false;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function saveVoiceWorks(immediate = false): void {
  if (saveTimer) clearTimeout(saveTimer);
  const write = () => {
    saveTimer = null;
    // 先转成纯 JSON：Vue 的 reactive Proxy 不能直接交给 IndexedDB 的结构化克隆。
    const plain = JSON.parse(JSON.stringify(voice.works)) as VoiceWork[];
    void kvSetStrict(KEY, plain).catch(error => {
      console.warn('[留声] 作品库保存失败', error);
    });
  };
  if (immediate) write();
  else saveTimer = setTimeout(write, 250);
}

function newId(): string {
  return `vw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createVoiceWork(input: {
  script: VoiceScript;
  presetId: string;
  presetName: string;
  brief: string;
  seed: number;
}): VoiceWork {
  const work: VoiceWork = {
    id: newId(),
    title: input.script.title || input.presetName || '未命名',
    presetId: input.presetId,
    presetName: input.presetName,
    brief: input.brief,
    seed: input.seed,
    createdAt: Date.now(),
    character: currentCharacterName(),
    chatId: currentChatId(),
    script: input.script,
    backgrounds: [],
    style: 'wipe',
    progress: { line: 0, playedAt: 0 },
  };
  voice.works = [work, ...voice.works].slice(0, MAX_WORKS);
  voice.currentId = work.id;
  saveVoiceWorks(true);
  return work;
}

export function updateVoiceWork(id: string, patch: Partial<VoiceWork>): void {
  const index = voice.works.findIndex(work => work.id === id);
  if (index < 0) return;
  voice.works[index] = { ...voice.works[index], ...patch };
  saveVoiceWorks();
}

export function setVoiceProgress(id: string, line: number): void {
  const work = voice.works.find(item => item.id === id);
  if (!work) return;
  work.progress = { line, playedAt: Date.now() };
  saveVoiceWorks();
}

export function insertImportedVoiceWork(raw: VoiceWork): VoiceWork | null {
  const work = normalizeWork(raw);
  if (!work) return null;
  voice.works = [work, ...voice.works.filter(item => item.id !== work.id)].slice(0, MAX_WORKS);
  voice.currentId = work.id;
  saveVoiceWorks(true);
  return work;
}

export async function deleteVoiceWork(id: string, deleteImages = false): Promise<void> {
  const work = voice.works.find(item => item.id === id);
  if (!work) return;
  if (deleteImages) {
    for (const background of work.backgrounds) {
      if (!background.path) continue;
      try {
        await deleteImage(background.path);
      } catch {
        /* 单张删失败不阻断其余清理 */
      }
    }
  }
  await deleteVoiceCache(id).catch(() => {});
  voice.works = voice.works.filter(item => item.id !== id);
  if (voice.currentId === id) voice.currentId = '';
  saveVoiceWorks(true);
}
