import { reactive } from 'vue';
import { settings } from '@/core/settings';
import { effectChain, voiceEffect, type EffectChain } from '@/core/voiceEffect';
import { synthesizeVoice, ttsReady, voiceStatus } from '@/core/tts';
import { setVoiceProgress, type VoiceWork } from './voice';

/**
 * 留声的播放器：逐句向小手机要音频，拿到 blob 后自己播。
 *
 * 用 Web Audio 而不是 <audio>：iOS 要求播放必须由用户手势触发，而 TTS 要先 await 合成。
 * 在点击时同步 resume AudioContext，合成完成后再 start，就不会被自动播放策略拦掉。
 *
 * 为什么不在相册里缓存音频：小手机已有按「角色+文本+情绪」的缓存，
 * 重播会直接命中 fromCache；相册再存一份等于第二套缓存。
 */

export type PlayerPhase = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export const player = reactive({
  workId: '',
  index: 0,
  phase: 'idle' as PlayerPhase,
  error: '',
  duration: 0,
  currentTime: 0,
  /** 整篇已经播完：再点播放应从第一句开始，而不是重复最后一句。 */
  finished: false,
});

let work: VoiceWork | null = null;
let audioCtx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;
let buffer: AudioBuffer | null = null;
let controller: AbortController | null = null;
let token = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let startedAt = 0;
let offset = 0;
/** 电话 / 心声的音频链，每句按情绪重新搭。 */
let fx: EffectChain | null = null;

function dropFx(): void {
  if (!fx) return;
  const current = fx;
  fx = null;
  try {
    current.dispose();
  } catch {
    /* ignore */
  }
}

function clampIndex(value: number, count: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(Math.max(0, count - 1), Math.floor(value)));
}

function roleOf(target: VoiceWork, speaker: string): string {
  const found = target.script.speakers.find(item => item.name === speaker);
  return found?.voiceRole || speaker || '旁白';
}

/** 必须在用户点击的同步调用链里执行：iOS 只认手势里的 resume。 */
function ensureAudioContext(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor() as AudioContext;
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

function stopSource(): void {
  if (ticker) {
    clearInterval(ticker);
    ticker = null;
  }
  if (source) {
    const current = source;
    source = null;
    current.onended = null;
    try {
      current.stop();
    } catch {
      /* 已经停了 */
    }
    try {
      current.disconnect();
    } catch {
      /* ignore */
    }
  }
}

function cleanup(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  stopSource();
  buffer = null;
  offset = 0;
  player.currentTime = 0;
  player.duration = 0;
}

function beginPlayback(myToken: number): void {
  const ctx = ensureAudioContext();
  if (!ctx || !buffer) throw new Error('浏览器不支持网页音频，无法播放');
  stopSource();
  dropFx();
  const line = work?.script.lines[player.index];
  fx = effectChain(ctx, voiceEffect(line?.emotion), ctx.destination);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(fx ? fx.input : ctx.destination);
  source = src;
  const startOffset = Math.min(Math.max(0, offset), Math.max(0, buffer.duration - 0.01));
  startedAt = ctx.currentTime - startOffset;
  offset = startOffset;
  src.onended = () => {
    if (myToken !== token) return;
    cleanup();
    player.phase = 'idle';
    if (work && player.index >= work.script.lines.length - 1) {
      player.finished = true;
      player.currentTime = 0;
      if (settings.voiceEndAction === 'replay') {
        timer = setTimeout(() => {
          timer = null;
          if (myToken === token) void playVoice(0);
        }, 900);
      }
      return;
    }
    const line = work?.script.lines[player.index];
    const pause = Math.max(0, Math.min(3000, line?.pauseAfter ?? 450));
    timer = setTimeout(() => {
      timer = null;
      if (myToken === token) void playVoice(player.index + 1);
    }, pause);
  };
  src.start(0, Math.max(0, offset));
  player.phase = 'playing';
  ticker = setInterval(() => {
    if (myToken !== token || !buffer) return;
    player.currentTime = Math.max(0, Math.min(buffer.duration, ctx.currentTime - startedAt));
  }, 200);
}

/** 预取下一句：只是让小手机提前算好，不保存 blob。 */
function prefetch(index: number): void {
  if (!work) return;
  const line = work.script.lines[index];
  if (!line) return;
  const role = roleOf(work, line.speaker);
  if (!voiceStatus(role).ready) return;
  void synthesizeVoice({ role, text: line.text, emotion: line.emotion }).catch(() => {
    /* 预取失败不影响当前播放 */
  });
}

export function bindVoiceWork(target: VoiceWork): void {
  if (player.workId === target.id && work === target) return;
  stopVoice();
  work = target;
  player.workId = target.id;
  player.index = clampIndex(target.progress?.line ?? 0, target.script.lines.length);
  player.error = '';
}

export function stopVoice(): void {
  token += 1;
  dropFx();
  controller?.abort();
  controller = null;
  cleanup();
  player.phase = 'idle';
  player.finished = false;
}

export function pauseVoice(): void {
  if (player.phase !== 'playing' || !audioCtx) return;
  offset = Math.max(0, Math.min(buffer?.duration ?? 0, audioCtx.currentTime - startedAt));
  stopSource();
  player.phase = 'paused';
  player.currentTime = offset;
}

export async function resumeVoice(): Promise<void> {
  if (player.phase !== 'paused') return;
  const myToken = token;
  try {
    beginPlayback(myToken);
  } catch (error) {
    player.phase = 'error';
    player.error = error instanceof Error ? error.message : String(error);
  }
}

export async function playVoice(index?: number): Promise<void> {
  if (!work) return;
  if (!ttsReady()) {
    player.phase = 'error';
    player.error = '没有找到配音脚本：请先装 voice（st-voice.js），或启用 ST-iPhonie（小手机）0.9.76 以上';
    return;
  }

  const target = clampIndex(index ?? player.index, work.script.lines.length);
  const line = work.script.lines[target];
  if (!line) {
    player.phase = 'idle';
    return;
  }

  // 同步解锁音频上下文：必须在 await 之前。
  const ctx = ensureAudioContext();
  if (!ctx) {
    player.phase = 'error';
    player.error = '浏览器不支持网页音频（Web Audio），无法播放';
    return;
  }

  token += 1;
  const myToken = token;
  controller?.abort();
  controller = new AbortController();
  cleanup();
  player.phase = 'loading';
  player.error = '';
  player.index = target;
  player.finished = false;
  setVoiceProgress(work.id, target);

  const role = roleOf(work, line.speaker);
  const status = voiceStatus(role);
  if (!status.ready) {
    // 角色没在小手机里配过：跳过这一句，不要卡住整篇。
    player.phase = 'idle';
    player.error = `已跳过「${line.speaker}」：${status.missing || '这个角色还没有配音'}`;
    if (target + 1 < work.script.lines.length) {
      setTimeout(() => {
        if (myToken === token) void playVoice(target + 1);
      }, 120);
    }
    return;
  }

  try {
    const result = await synthesizeVoice({
      role,
      text: line.text,
      emotion: line.emotion,
      signal: controller.signal,
    });
    if (myToken !== token) return;

    const bytes = await result.blob.arrayBuffer();
    if (myToken !== token) return;
    const decoded = await ctx.decodeAudioData(bytes);
    if (myToken !== token) return;

    buffer = decoded;
    offset = 0;
    player.duration = decoded.duration;
    beginPlayback(myToken);
    prefetch(target + 1);
  } catch (error) {
    if (myToken !== token) return;
    if ((error as { name?: string })?.name === 'AbortError') return;
    player.phase = 'error';
    player.error = error instanceof Error ? error.message : String(error);
  }
}

export function nextVoiceLine(): void {
  if (!work) return;
  void playVoice(player.index + 1);
}

export function previousVoiceLine(): void {
  if (!work) return;
  void playVoice(player.index - 1);
}

export function toggleVoice(): void {
  if (player.phase === 'playing') pauseVoice();
  else if (player.phase === 'paused') void resumeVoice();
  else if (player.finished) void playVoice(0);
  else void playVoice();
}

export function disposeVoicePlayer(): void {
  stopVoice();
  work = null;
  player.workId = '';
  void audioCtx?.close().catch(() => {});
  audioCtx = null;
}
