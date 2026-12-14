/** 解析柏宝绘的 `<bbi_image>…</bbi_image>` 提示词壳，拆成可读的正文与中文描述。 */

import { hostWindow } from './env';

export interface ParsedPrompt {
  /** 英文/自然语言主体，已去掉控制标签 */
  main: string;
  /** `<nl>` 里的中文补充设定 */
  nl: string;
  /** `<size>` 画幅方向 */
  size: string;
  /** 用于复制/重生成的纯提示词 */
  plain: string;
}

const TAG_RE = /<(bbi_image|\/bbi_image|nl|\/nl|size|\/size|tag|\/tag|negative|\/negative|characters|\/characters|comic|\/comic)>/gi;

/**
 * 优先用柏宝绘的解析（与楼层卡片一字不差）；旧版没有接口时才退回本地。
 * 本地只做展示兜底，不参与生成/写回。
 */
export function parsePrompt(raw: string | null | undefined): ParsedPrompt {
  const text = String(raw ?? '').trim();
  if (!text) return { main: '', nl: '', size: '', plain: '' };

  const api = (hostWindow as any).STBaiBaiImage as
    | { parsePrompt?: (raw: string) => { tag: string; nl: string; size: string; text: string } }
    | undefined;
  if (api?.parsePrompt) {
    try {
      const parsed = api.parsePrompt(text);
      return {
        main: parsed.tag,
        nl: parsed.nl,
        size: parsed.size,
        plain: parsed.text || [parsed.tag, parsed.nl].filter(Boolean).join('\n'),
      };
    } catch {
      /* 退回本地 */
    }
  }

  const nl = /<nl>([\s\S]*?)<\/nl>/i.exec(text)?.[1]?.trim() ?? '';
  const size = /<size>([\s\S]*?)<\/size>/i.exec(text)?.[1]?.trim() ?? '';
  let main = text
    .replace(/<bbi_image>/gi, '')
    .replace(/<\/bbi_image>/gi, '')
    .replace(/<nl>[\s\S]*?<\/nl>/gi, '')
    .replace(/<negative>[\s\S]*?<\/negative>/gi, '')
    .replace(/<characters>[\s\S]*?<\/characters>/gi, '')
    .replace(/<comic>[\s\S]*?<\/comic>/gi, '')
    .replace(/<size>[\s\S]*?<\/size>/gi, '')
    .replace(/<\/?tag>/gi, '')
    .replace(TAG_RE, '')
    .replace(/\r\n/g, '\n')
    .trim();

  main = main.replace(/\n{3,}/g, '\n\n').trim();
  const plain = [main, nl].filter(Boolean).join('\n');
  return { main, nl, size, plain };
}

/** 复制到剪贴板时给出更克制的文本（主体 + 中文设定）。 */
export function promptForCopy(raw: string | null | undefined): string {
  return parsePrompt(raw).plain;
}
