import { imageSrc } from './cover';
import { kvDel, kvGet, kvSetStrict } from './db';
import { hostDocument, hostWindow } from './env';
import { isBlobLike, synthesizeVoice, ttsReady, voiceStatus } from './tts';
import { buildZip, readZip, type ZipEntry } from './zip';
import type { VoiceWork } from '@/state/voice';

/**
 * 留声的打包下载与离线包导入（语音 + 背景图 + 文稿一体化）：
 *
 * - 打包下载时直接按需从相册（文稿）、voice（语音，复用其自身缓存）与柏宝绘/酒馆图库（背景图）收集文件并导出 `.zip`，
 *   **不往相册本地重复写第二份缓存**，避免与 voice / 图库重复占空间；
 * - 只有「导入离线包 (.zip)」时会把包里的语音与背景图存进相册 IndexedDB（`voice:cache:<workId>`），
 *   让换设备 / 无原图 / 无 voice 缓存时导入的作品也能直接播放。
 */

const CACHE_PREFIX = 'voice:cache:';

export interface VoiceOfflineCache {
  cachedAt: number;
  audios: Record<number, Blob>;
  images: Record<number, Blob>;
}

export interface ArchiveProgress {
  phase: 'audio' | 'image' | 'pack';
  done: number;
  total: number;
}

export interface CacheResult {
  audioCount: number;
  audioTotal: number;
  audioSkipped: number;
  imageCount: number;
  imageTotal: number;
  cache: VoiceOfflineCache;
}

function cacheKey(workId: string): string {
  return `${CACHE_PREFIX}${workId}`;
}

export async function loadVoiceCache(workId: string): Promise<VoiceOfflineCache | null> {
  if (!workId) return null;
  const raw = await kvGet<VoiceOfflineCache>(cacheKey(workId));
  if (!raw || typeof raw !== 'object') return null;
  return {
    cachedAt: Number(raw.cachedAt) || 0,
    audios: raw.audios && typeof raw.audios === 'object' ? raw.audios : {},
    images: raw.images && typeof raw.images === 'object' ? raw.images : {},
  };
}

async function saveVoiceCache(workId: string, cache: VoiceOfflineCache): Promise<void> {
  if (!workId) return;
  await kvSetStrict(cacheKey(workId), cache);
}

export async function deleteVoiceCache(workId: string): Promise<void> {
  if (!workId) return;
  await kvDel(cacheKey(workId));
}

export async function getCachedVoiceAudio(workId: string, lineIndex: number): Promise<Blob | null> {
  const cache = await loadVoiceCache(workId);
  const blob = cache?.audios?.[lineIndex];
  return isBlobLike(blob) ? blob : null;
}

function roleOf(work: VoiceWork, speaker: string): string {
  const found = work.script.speakers.find((item) => item.name === speaker);
  return found?.voiceRole || speaker || '旁白';
}

function safeFilePart(name: string, fallback: string): string {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || fallback;
}

function extFromMime(mime: string, fallback: string): string {
  const m = String(mime || '').toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('flac')) return 'flac';
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('gif')) return 'gif';
  return fallback;
}

function mimeFromExt(name: string, fallback: string): string {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const table: Record<string, string> = {
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    png: 'image/png',
    webp: 'image/webp',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
  };
  return table[ext] || fallback;
}

function stamp(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/**
 * 仅在内存中收集整篇留声的语音 + 背景图（不往相册本地重复落盘缓存）。
 * 语音优先复用导入离线包或 voice 自身缓存；背景图直接从图库拉取原图。
 */
async function collectVoiceAssets(
  work: VoiceWork,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: ArchiveProgress) => void;
  },
): Promise<CacheResult> {
  const existing = (await loadVoiceCache(work.id)) ?? { cachedAt: 0, audios: {}, images: {} };
  const audios: Record<number, Blob> = { ...existing.audios };
  const images: Record<number, Blob> = { ...existing.images };

  const lines = work.script.lines;
  let audioSkipped = 0;
  const canSynth = ttsReady();

  for (let i = 0; i < lines.length; i += 1) {
    if (options?.signal?.aborted) throw new DOMException('已取消', 'AbortError');
    options?.onProgress?.({ phase: 'audio', done: i, total: lines.length });
    if (isBlobLike(audios[i])) continue;
    if (!canSynth) {
      audioSkipped += 1;
      continue;
    }
    const line = lines[i];
    const role = roleOf(work, line.speaker);
    if (!voiceStatus(role).ready) {
      audioSkipped += 1;
      continue;
    }
    try {
      const res = await synthesizeVoice({
        role,
        text: line.text,
        emotion: line.emotion,
        scopeId: `voice-work:${work.id}`,
        signal: options?.signal,
      });
      audios[i] = res.blob;
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw error;
      audioSkipped += 1;
    }
  }
  options?.onProgress?.({ phase: 'audio', done: lines.length, total: lines.length });

  const bgs = work.backgrounds;
  const fetchFn = hostWindow.fetch ? hostWindow.fetch.bind(hostWindow) : fetch;
  for (let i = 0; i < bgs.length; i += 1) {
    if (options?.signal?.aborted) throw new DOMException('已取消', 'AbortError');
    options?.onProgress?.({ phase: 'image', done: i, total: bgs.length });
    if (isBlobLike(images[i])) continue;
    const bg = bgs[i];
    if (!bg?.path) continue;
    try {
      const resp = await fetchFn(imageSrc(bg.path), { signal: options?.signal });
      if (resp.ok) {
        const blob = await resp.blob();
        if (blob.size > 0) images[i] = blob;
      }
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw error;
    }
  }
  options?.onProgress?.({ phase: 'image', done: bgs.length, total: bgs.length });

  const cache: VoiceOfflineCache = {
    cachedAt: existing.cachedAt,
    audios,
    images,
  };

  return {
    audioCount: Object.keys(audios).length,
    audioTotal: lines.length,
    audioSkipped,
    imageCount: Object.keys(images).length,
    imageTotal: bgs.length,
    cache,
  };
}

/** 从相册、voice 与图库直接收集整篇文稿、语音与背景图并打包成 `.zip` 下载（不重复写入相册缓存）。 */
export async function downloadVoiceArchive(
  work: VoiceWork,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: ArchiveProgress) => void;
  },
): Promise<CacheResult> {
  const result = await collectVoiceAssets(work, options);
  options?.onProgress?.({ phase: 'pack', done: 0, total: 1 });

  const encoder = new TextEncoder();
  const entries: ZipEntry[] = [];
  const audioManifest: Record<number, string> = {};
  const imageManifest: Record<number, string> = {};

  for (let i = 0; i < work.script.lines.length; i += 1) {
    const blob = result.cache.audios[i];
    if (!isBlobLike(blob)) continue;
    const line = work.script.lines[i];
    const ext = extFromMime(blob.type, 'wav');
    const file = `audio/${String(i + 1).padStart(3, '0')}_${safeFilePart(line.speaker, 'line')}.${ext}`;
    audioManifest[i] = file;
    entries.push({ name: file, data: new Uint8Array(await blob.arrayBuffer()) });
  }

  for (let i = 0; i < work.backgrounds.length; i += 1) {
    const blob = result.cache.images[i];
    if (!isBlobLike(blob)) continue;
    const ext = extFromMime(blob.type, 'png');
    const file = `images/${String(i + 1).padStart(2, '0')}.${ext}`;
    imageManifest[i] = file;
    entries.push({ name: file, data: new Uint8Array(await blob.arrayBuffer()) });
  }

  const manifest = {
    app: 'ST-BaiBai-Album',
    kind: 'voice-archive',
    version: 1,
    exportedAt: new Date().toISOString(),
    work: JSON.parse(JSON.stringify(work)),
    audioFiles: audioManifest,
    imageFiles: imageManifest,
  };
  entries.unshift({ name: 'work.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) });

  const scriptText = [
    `《${work.title}》`,
    work.script.summary ? work.script.summary : '',
    '',
    ...work.script.lines.map((line, i) => {
      const head = `${String(i + 1).padStart(2, '0')}. [${line.speaker}${line.emotion ? ` · ${line.emotion}` : ''}]`;
      return line.translation ? `${head} ${line.translation}\n    (${line.text})` : `${head} ${line.text}`;
    }),
  ]
    .filter((row, idx, arr) => !(row === '' && arr[idx - 1] === ''))
    .join('\n');
  entries.push({ name: 'script.txt', data: encoder.encode(scriptText) });

  const BlobCtor = hostWindow.Blob || Blob;
  const zipBlob = buildZip(entries, BlobCtor);
  const url = (hostWindow.URL || URL).createObjectURL(zipBlob);
  const anchor = hostDocument.createElement('a');
  anchor.href = url;
  anchor.download = `留声_${safeFilePart(work.title, '未命名')}_${stamp()}.zip`;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  hostDocument.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    try {
      (hostWindow.URL || URL).revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }, 8000);

  options?.onProgress?.({ phase: 'pack', done: 1, total: 1 });
  return result;
}

export interface ImportedVoiceArchive {
  work: VoiceWork;
  audioCount: number;
  imageCount: number;
}

/** 导入之前导出的 `.zip` 留声包，还原作品、全部语音与背景图到本地离线缓存。 */
export async function importVoiceArchive(file: File): Promise<ImportedVoiceArchive> {
  const files = await readZip(file);
  const rawMeta = files.get('work.json');
  if (!rawMeta) throw new Error('这个压缩包里没有 work.json，不是留声离线包');
  const parsed = JSON.parse(new TextDecoder('utf-8').decode(rawMeta)) as {
    kind?: string;
    work?: VoiceWork;
    audioFiles?: Record<string, string>;
    imageFiles?: Record<string, string>;
  };
  if (parsed.kind !== 'voice-archive' || !parsed.work || !Array.isArray(parsed.work.script?.lines)) {
    throw new Error('压缩包格式不对：不是有效的留声离线包');
  }

  const work: VoiceWork = {
    ...parsed.work,
    id: `vw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    cachedAt: Date.now(),
  };

  const audios: Record<number, Blob> = {};
  const images: Record<number, Blob> = {};

  for (const [key, path] of Object.entries(parsed.audioFiles || {})) {
    const idx = Number(key);
    const bytes = files.get(path);
    if (!Number.isInteger(idx) || idx < 0 || !bytes) continue;
    audios[idx] = new Blob([bytes as unknown as BlobPart], { type: mimeFromExt(path, 'audio/wav') });
  }
  for (const [key, path] of Object.entries(parsed.imageFiles || {})) {
    const idx = Number(key);
    const bytes = files.get(path);
    if (!Number.isInteger(idx) || idx < 0 || !bytes) continue;
    images[idx] = new Blob([bytes as unknown as BlobPart], { type: mimeFromExt(path, 'image/png') });
  }

  await saveVoiceCache(work.id, { cachedAt: Date.now(), audios, images });
  return {
    work,
    audioCount: Object.keys(audios).length,
    imageCount: Object.keys(images).length,
  };
}
