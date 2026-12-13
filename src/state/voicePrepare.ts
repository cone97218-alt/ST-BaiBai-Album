import { reactive } from 'vue';
import { synthesizeVoice, ttsReady, VOICE_MISSING, voiceStatus } from '@/core/tts';
import type { VoiceWork } from './voice';

/**
 * 文稿生成后的后台预热：逐句让 voice（st-voice.js）合成，命中它的缓存。
 * 需要把语音和图片一起长期留在本机时，走 `voiceArchive.ts` 的离线缓存 / 打包下载。
 */

export const prepare = reactive({
  workId: '',
  running: false,
  done: 0,
  total: 0,
  failed: 0,
  error: '',
});

let controller: AbortController | null = null;

function roleOf(work: VoiceWork, speaker: string): string {
  const found = work.script.speakers.find(item => item.name === speaker);
  return found?.voiceRole || speaker || '旁白';
}

export function cancelPrepare(): void {
  controller?.abort();
  controller = null;
  prepare.running = false;
}

/** 预热一份作品的全部台词；并发 2，避免一次把 voice 的并发槽占满。 */
export async function prepareVoices(work: VoiceWork): Promise<void> {
  if (prepare.running && prepare.workId === work.id) return;
  cancelPrepare();
  if (!ttsReady()) {
    prepare.error = VOICE_MISSING;
    return;
  }

  const lines = work.script.lines;
  prepare.workId = work.id;
  prepare.running = true;
  prepare.done = 0;
  prepare.total = lines.length;
  prepare.failed = 0;
  prepare.error = '';

  const myController = new AbortController();
  controller = myController;
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (!myController.signal.aborted) {
      const index = cursor;
      cursor += 1;
      const line = lines[index];
      if (!line) return;
      const role = roleOf(work, line.speaker);
      if (!voiceStatus(role).ready) {
        prepare.failed += 1;
        prepare.done += 1;
        continue;
      }
      try {
        await synthesizeVoice({
          role,
          text: line.text,
          emotion: line.emotion,
          scopeId: `voice-work:${work.id}`,
          signal: myController.signal,
        });
      } catch (error) {
        if (myController.signal.aborted) return;
        prepare.failed += 1;
        prepare.done += 1;
        if ((error as { cancelled?: boolean })?.cancelled) {
          prepare.error = '配音脚本没有授权留声使用配音';
          return;
        }
        continue;
      }
      if (myController.signal.aborted) return;
      prepare.done += 1;
    }
  };

  try {
    await Promise.all([worker(), worker()]);
  } finally {
    if (controller === myController) {
      controller = null;
      prepare.running = false;
    }
  }
}
