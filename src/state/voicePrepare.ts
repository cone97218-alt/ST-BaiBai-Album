import { reactive } from 'vue';
import { synthesizeVoice, ttsReady, voiceStatus } from '@/core/tts';
import type { VoiceWork } from './voice';

/**
 * 文稿生成后的后台预热：逐句让小手机合成，命中它的缓存。
 * 相册不保存音频；这里只负责把「语音生成到第几条」反馈给界面。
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

/** 预热一份作品的全部台词；并发 2，避免一次把小手机的 16 个并发槽占满。 */
export async function prepareVoices(work: VoiceWork): Promise<void> {
  if (prepare.running && prepare.workId === work.id) return;
  cancelPrepare();
  if (!ttsReady()) {
    prepare.error = '没有找到配音脚本（voice / 小手机）';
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
