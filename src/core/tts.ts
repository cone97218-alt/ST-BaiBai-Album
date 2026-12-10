import { hostWindow } from './env';

/**
 * ST-iPhonie（小手机）的公开配音接口。
 *
 * 只生成音频，不负责播放：播放、预取、暂停、跳句由留声自己管。
 * 角色必须先在「角色 App」里存在；首次调用会由小手机向用户要一次授权。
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

interface PhoneApi {
  apiVersion?: number;
  voiceStatus?: (role: string) => VoiceStatus;
  synthesize?: (request: {
    role: string;
    text: string;
    emotion?: string;
    from?: string;
    signal?: AbortSignal;
  }) => Promise<SynthResult>;
}

function phone(): PhoneApi | null {
  const found = (hostWindow as any).stIphonie as PhoneApi | undefined;
  if (!found || typeof found.apiVersion !== 'number') return null;
  return found;
}

/** 只认 apiVersion >= 4 的小手机；旧版即使有 synthesize 也不用，避免协议不一致。 */
function phoneV4(): PhoneApi | null {
  const found = phone();
  return found && found.apiVersion! >= 4 ? found : null;
}

export function ttsReady(): boolean {
  const found = phoneV4();
  return Boolean(found && typeof found.synthesize === 'function');
}

export function voiceStatus(role: string): VoiceStatus {
  const found = phoneV4();
  if (!found) {
    return { ready: false, missing: '没有找到 ST-iPhonie（小手机），或版本低于 0.9.76', role, engine: '' };
  }
  try {
    return found.voiceStatus?.(role) ?? { ready: false, missing: '小手机没有提供配音状态', role, engine: '' };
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
  const found = phoneV4();
  if (!found || typeof found.synthesize !== 'function') {
    throw new Error('请先启用或更新 ST-iPhonie（小手机）');
  }
  return found.synthesize({
    role: options.role,
    text: options.text,
    ...(options.emotion ? { emotion: options.emotion } : {}),
    from: '留声',
    signal: options.signal,
  });
}
