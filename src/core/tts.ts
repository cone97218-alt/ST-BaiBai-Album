import { hostWindow } from './env';

/**
 * 留声的配音后端：只生成音频，不负责播放（播放、预取、暂停、跳句由留声自己管）。
 * 只接 **voice**（`window.STVoice`，独立脚本 `st-voice.js`）。
 * 约定：相册不碰网络、不碰缓存、不碰密钥，一切都在 voice 里。
 */

export interface VoiceStatus {
  ready: boolean;
  missing: string;
  role: string;
  engine: string;
}

export interface SynthResult {
  blob: Blob;
  role: string;
  engine: string;
  fromCache: boolean;
}

interface SynthOptions {
  role: string;
  text: string;
  emotion?: string;
  scopeId?: string;
  signal?: AbortSignal;
}

export interface AltCachedResult {
  key: string;
  blob: Blob;
  voice: string;
  voiceName: string;
  engine: string;
  model: string;
}

interface VoiceApiLike {
  apiVersion?: number;
  voiceStatus?: (role: string) => VoiceStatus;
  synthesize?: (options: SynthOptions) => Promise<SynthResult>;
  findAltCached?: (options: { role?: string; text: string; emotion?: string; scopeId?: string }) => Promise<AltCachedResult | null>;
  open?: (options?: { tab?: string }) => void;
}

interface Backend {
  name: 'voice';
  api: VoiceApiLike;
}

/** 选后端：只要 `apiVersion >= 1` 且真的有 `synthesize` 就当可用。 */
function backend(): Backend | null {
  const host = hostWindow as any;
  const voice = host.STVoice as VoiceApiLike | undefined;
  if (voice && typeof voice.apiVersion === 'number' && voice.apiVersion >= 1 && typeof voice.synthesize === 'function') {
    return { name: 'voice', api: voice };
  }
  return null;
}

export function ttsReady(): boolean {
  return backend() !== null;
}

/** 没有装 voice 时的统一说法 */
export const VOICE_MISSING = '没有找到 voice（st-voice.js）：请先在酒馆助手里启用它';

export function voiceStatus(role: string): VoiceStatus {
  const found = backend();
  if (!found) {
    return { ready: false, missing: VOICE_MISSING, role, engine: '' };
  }
  try {
    const status = found.api.voiceStatus?.(role);
    if (!status) return { ready: false, missing: '配音脚本没有提供状态查询', role, engine: '' };
    return {
      ready: status.ready === true,
      missing: String(status.missing || ''),
      role: String(status.role || role),
      engine: String(status.engine || ''),
    };
  } catch (error) {
    return { ready: false, missing: error instanceof Error ? error.message : String(error), role, engine: '' };
  }
}

/** 跨 iframe 场景下 `instanceof Blob` 会因 realm 不同返回 false，改用品牌标签与方法检测。 */
export function isBlobLike(value: unknown): value is Blob {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Blob) return true;
  const tag = Object.prototype.toString.call(value);
  return (tag === '[object Blob]' || tag === '[object File]') && typeof (value as Blob).arrayBuffer === 'function';
}

export async function synthesizeVoice(options: {
  role: string;
  text: string;
  emotion?: string;
  scopeId?: string;
  signal?: AbortSignal;
}): Promise<SynthResult> {
  const found = backend();
  if (!found || typeof found.api.synthesize !== 'function') {
    throw new Error(VOICE_MISSING);
  }
  const raw = await found.api.synthesize({
    role: options.role,
    text: options.text,
    ...(options.emotion ? { emotion: options.emotion } : {}),
    ...(options.scopeId ? { scopeId: options.scopeId } : {}),
    signal: options.signal,
  });
  if (!raw || !isBlobLike(raw.blob)) throw new Error('配音脚本没有返回音频');
  return {
    blob: raw.blob,
    role: String(raw.role || options.role),
    engine: String(raw.engine || ''),
    fromCache: raw.fromCache === true,
  };
}

/** 查同一句台词在其他音色下是否已有缓存（用于留声换音色后的复用提示） */
export async function findAltCachedVoice(options: {
  role: string;
  text: string;
  emotion?: string;
  scopeId?: string;
}): Promise<AltCachedResult | null> {
  const found = backend();
  if (!found || typeof found.api.findAltCached !== 'function') return null;
  try {
    const raw = await found.api.findAltCached({
      role: options.role,
      text: options.text,
      ...(options.emotion ? { emotion: options.emotion } : {}),
      ...(options.scopeId ? { scopeId: options.scopeId } : {}),
    });
    if (!raw || !isBlobLike(raw.blob)) return null;
    return {
      key: String(raw.key || ''),
      blob: raw.blob,
      voice: String(raw.voice || ''),
      voiceName: String(raw.voiceName || raw.voice || '原音色'),
      engine: String(raw.engine || ''),
      model: String(raw.model || ''),
    };
  } catch {
    return null;
  }
}

/** 打开 voice 面板（留声里"去配角色"的入口） */
export function openVoicePanel(tab = 'dub'): boolean {
  const host = hostWindow as any;
  const voice = host.STVoice as VoiceApiLike | undefined;
  if (voice && typeof voice.open === 'function') {
    voice.open({ tab });
    return true;
  }
  return false;
}
