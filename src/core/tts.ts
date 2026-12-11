import { hostWindow } from './env';

/**
 * 留声的配音后端：只生成音频，不负责播放（播放、预取、暂停、跳句由留声自己管）。
 *
 * 现在优先接 **voice**（`window.STVoice`，独立脚本 `st-voice.js`），
 * 找不到再退回 **ST-iPhonie（小手机）** 的旧接口 —— 两边的方法名和返回形状基本一致，
 * 所以下面这一层就是把它们抹平成同一个 `VoiceStatus` / `SynthResult`。
 *
 * 约定：相册不碰网络、不碰缓存、不碰密钥，一切都在 voice / 小手机里。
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
  from?: string;
  signal?: AbortSignal;
}

interface Backend {
  name: 'voice' | 'iphonie';
  api: {
    voiceStatus?: (role: string) => VoiceStatus;
    synthesize?: (options: SynthOptions) => Promise<SynthResult>;
  };
}

/**
 * 选后端：
 * - voice 只要 `apiVersion >= 1` 且真的有 `synthesize`；
 * - 小手机只认 `apiVersion >= 4`（更低的即使有同名方法也不一定同协议）。
 */
function backend(): Backend | null {
  const host = hostWindow as any;
  const voice = host.STVoice;
  if (voice && typeof voice.apiVersion === 'number' && voice.apiVersion >= 1 && typeof voice.synthesize === 'function') {
    return { name: 'voice', api: voice };
  }
  const phone = host.stIphonie;
  if (phone && typeof phone.apiVersion === 'number' && phone.apiVersion >= 4 && typeof phone.synthesize === 'function') {
    return { name: 'iphonie', api: phone };
  }
  return null;
}

export function ttsReady(): boolean {
  return backend() !== null;
}

/** 现在用的是谁（界面上说人话用）。 */
export function ttsBackend(): string {
  const found = backend();
  if (!found) return '';
  return found.name === 'voice' ? 'voice' : 'ST-iPhonie（小手机）';
}

export function voiceStatus(role: string): VoiceStatus {
  const found = backend();
  if (!found) {
    return { ready: false, missing: '没有找到 voice（st-voice.js）或 ST-iPhonie（小手机）', role, engine: '' };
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

export async function synthesizeVoice(options: {
  role: string;
  text: string;
  emotion?: string;
  signal?: AbortSignal;
}): Promise<SynthResult> {
  const found = backend();
  if (!found || typeof found.api.synthesize !== 'function') {
    throw new Error('请先启用 voice（st-voice.js）或 ST-iPhonie（小手机）');
  }
  const raw = await found.api.synthesize({
    role: options.role,
    text: options.text,
    ...(options.emotion ? { emotion: options.emotion } : {}),
    // 小手机按 `from` 决定要不要向用户要一次授权；voice 不认这个字段，多传也无害
    from: '留声',
    signal: options.signal,
  });
  if (!raw || !(raw.blob instanceof Blob)) throw new Error('配音脚本没有返回音频');
  return {
    blob: raw.blob,
    role: String(raw.role || options.role),
    engine: String(raw.engine || ''),
    fromCache: raw.fromCache === true,
  };
}
