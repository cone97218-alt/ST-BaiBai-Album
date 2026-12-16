import { getSTContext } from './env';

/**
 * 对白格式（详见 docs/dialogue-format.md）：
 *   “译文”<tts>角色|情绪|原文</tts>
 * 解析器同时兼容 <i-tts>、旧版 role/emotion 属性、两字段写法。
 */

export interface DialogueLine {
  /** 角色名；旁白为空串。 */
  role: string;
  /** 情绪；没写就是空串。 */
  emotion: string;
  /** 实际朗读的原文。 */
  text: string;
  /** 画面上显示的中文译文。 */
  translation: string;
  /** 标签之间的普通正文：旁白/动作。 */
  narration: boolean;
  /** 来源楼层（由调用方填）。 */
  floor?: number;
}

export interface ChapterDialogue {
  lines: DialogueLine[];
  /** 旁白、动作等非对白文字，按出现顺序拼接。 */
  prose: string;
}

const TAG_RE = /<(i-)?tts(?:\s+([^>]*))?>([\s\S]*?)<\/\1tts>/gi;

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, ' ');
}

function cleanProse(text: string): string {
  return decodeEntities(text)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[\/?[a-z-]+\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 把标签之间的正文按句拆开，方便和漫画 Text: 做匹配。 */
function splitProse(text: string): string[] {
  const clean = cleanProse(text);
  if (!clean) return [];
  const parts = clean
    .split(/(?<=[。！？!?…])/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts : [clean];
}

/** 找标签前最近的一组引号，作为译文。 */
function translationBefore(raw: string, at: number): string {
  const before = raw.slice(Math.max(0, at - 160), at);
  const match = /[“「"]([^”」"]{1,500})[”」"]\s*$/.exec(before);
  return match ? decodeEntities(match[1]).trim() : '';
}

function parseAttrs(attrs = ''): { role: string; emotion: string } {
  const role = /role\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? '';
  const emotion = /emotion\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1] ?? '';
  return { role: decodeEntities(role).trim(), emotion: decodeEntities(emotion).trim() };
}

function parseBody(
  body: string,
  attrs: { role: string; emotion: string },
): { role: string; emotion: string; text: string } {
  const value = decodeEntities(body).trim();
  if (attrs.role) return { role: attrs.role, emotion: attrs.emotion, text: value };
  const parts = value.split('|').map((part) => part.trim());
  if (parts.length >= 3) {
    return { role: parts[0], emotion: parts[1], text: parts.slice(2).join('|').trim() };
  }
  if (parts.length === 2) {
    return { role: parts[0], emotion: '', text: parts[1] };
  }
  return { role: '', emotion: '', text: value };
}

/** 把一楼正文解析成对白 + 旁白。 */
export function parseDialogueText(raw: string): ChapterDialogue {
  const text = stripCode(String(raw || ''));
  const lines: DialogueLine[] = [];
  const prose: string[] = [];
  let cursor = 0;
  let lastIndex = 0;

  TAG_RE.lastIndex = 0;
  for (let match = TAG_RE.exec(text); match; match = TAG_RE.exec(text)) {
    const at = match.index;
    let between = text.slice(cursor, at);
    // 紧贴标签的 “译文” 是这一句的译文，不该再当成旁白读一遍。
    const trailingQuote = /[“「"]([^”」"]{1,500})[”」"]\s*$/.exec(between);
    if (trailingQuote) between = between.slice(0, trailingQuote.index);
    for (const part of splitProse(between)) {
      lines.push({
        role: '',
        emotion: '',
        text: part,
        translation: part,
        narration: true,
      });
      prose.push(part);
    }

    const attrs = parseAttrs(match[2]);
    const body = parseBody(match[3], attrs);
    const translation = translationBefore(text, at) || body.text;
    if (body.text) {
      lines.push({
        role: body.role,
        emotion: body.emotion,
        text: body.text,
        translation,
        narration: !body.role || body.role === '旁白',
      });
    }
    cursor = at + match[0].length;
    lastIndex = TAG_RE.lastIndex;
  }

  for (const part of splitProse(text.slice(cursor))) {
    lines.push({ role: '', emotion: '', text: part, translation: part, narration: true });
    prose.push(part);
  }
  // 没有标签、但整楼都是正文时，至少保留旁白。
  if (!lines.length && text.trim()) {
    for (const part of splitProse(text)) {
      lines.push({ role: '', emotion: '', text: part, translation: part, narration: true });
      prose.push(part);
    }
  }

  if (lastIndex < cursor) lastIndex = cursor;
  return { lines, prose: prose.join('\n') };
}

/** 从一话的所有来源楼层解析对白，floor 记录在每一行上。 */
export function parseChapterDialogue(floors: number[]): ChapterDialogue {
  const chat = getSTContext()?.chat;
  const lines: DialogueLine[] = [];
  const prose: string[] = [];
  if (!Array.isArray(chat) || !floors.length) return { lines, prose: '' };
  for (const floor of floors) {
    const message = chat[floor];
    if (!message || typeof message.mes !== 'string') continue;
    const parsed = parseDialogueText(message.mes);
    for (const line of parsed.lines) lines.push({ ...line, floor });
    if (parsed.prose) prose.push(parsed.prose);
  }
  return { lines, prose: prose.join('\n') };
}

/**
 * 从一页的画图提示词里提取 Text: 后面的台词。
 * 兼容 “Text: 第一句, Text: 第二句” 和空行分隔两种写法。
 */
function extractTextsFromField(fieldText: string, out: string[]): void {
  const text = String(fieldText || '');
  const re = /(?:^|[\s,，])Text\s*[:：]\s*([\s\S]*?)(?=(?:[\s,，]Text\s*[:：])|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    let block = match[1];
    // 截掉后面的字段名（Negative:、Composition: 等），避免把视觉提示词吃进来。
    block = block.split(/\n\s*(?:[A-Z][A-Za-z ]{1,20})\s*[:：]/)[0];
    for (const rawLine of block.split(/\n\s*\n|\n/)) {
      const line = rawLine
        .trim()
        .replace(/^[“「"]+/, '')
        .replace(/[”」"]+$/, '')
        .trim();
      if (!line) continue;
      if (/^(?:Text)?\s*[:：]?$/.test(line)) continue;
      out.push(line);
    }
  }
}

export function extractPageTexts(prompt: string): string[] {
  const text = String(prompt || '');
  const out: string[] = [];
  const comicMatch = /<comic>([\s\S]*?)<\/comic>/i.exec(text);
  if (comicMatch) {
    try {
      const comic = JSON.parse(comicMatch[1]) as {
        page?: { base?: unknown; non_character?: unknown; Text?: unknown; text?: unknown };
        panels?: Array<{
          description?: unknown;
          non_character?: unknown;
          Text?: unknown;
          text?: unknown;
          characters?: Array<{ positive?: unknown; Text?: unknown; text?: unknown }>;
        }>;
      };
      if (comic && typeof comic === 'object') {
        if (typeof comic.page?.base === 'string') extractTextsFromField(comic.page.base, out);
        if (typeof comic.page?.non_character === 'string') {
          extractTextsFromField(comic.page.non_character, out);
        }
        const pageExtra = typeof comic.page?.Text === 'string' ? comic.page.Text : typeof comic.page?.text === 'string' ? comic.page.text : '';
        if (pageExtra.trim()) out.push(pageExtra.trim());
        if (Array.isArray(comic.panels)) {
          for (const panel of comic.panels) {
            if (!panel || typeof panel !== 'object') continue;
            if (typeof panel.description === 'string') extractTextsFromField(panel.description, out);
            if (typeof panel.non_character === 'string') {
              extractTextsFromField(panel.non_character, out);
            }
            const panelExtra = typeof panel.Text === 'string' ? panel.Text : typeof panel.text === 'string' ? panel.text : '';
            if (panelExtra.trim()) out.push(panelExtra.trim());
            if (Array.isArray(panel.characters)) {
              for (const char of panel.characters) {
                if (typeof char?.positive === 'string') extractTextsFromField(char.positive, out);
                const charExtra = typeof char?.Text === 'string' ? char.Text : typeof char?.text === 'string' ? char.text : '';
                if (charExtra.trim()) out.push(charExtra.trim());
              }
            }
          }
        }
        return out;
      }
    } catch {
      /* malformed comic JSON: fall through to plain extraction */
    }
  }
  extractTextsFromField(text, out);
  return out;
}

/** 匹配用的归一化：去掉引号、空白、常见标点，英文转小写。 */
export function normalizeForMatch(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[“”「」『』"']/g, '')
    .replace(/[\s，。！？、；：,.!?;:…—–\-（）()【】\[\]<>《》]/g, '');
}

function matchIndex(text: string, lines: DialogueLine[], used: Set<number>): number {
  const key = normalizeForMatch(text);
  if (!key) return -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (used.has(index)) continue;
    const target = normalizeForMatch(lines[index].translation || lines[index].text);
    if (!target) continue;
    if (target === key) return index;
    // 允许“页面文字是台词的一部分/台词包含页面文字”，但长度差不能太大。
    if (target.length >= 4 && key.length >= 4) {
      if (target.includes(key) && key.length / target.length >= 0.6) return index;
      if (key.includes(target) && target.length / key.length >= 0.6) return index;
    }
  }
  return -1;
}

/**
 * 把一页的 Text: 对应到台词下标；按顺序匹配，避免同一句被两页重复占用。
 * 返回与 texts 等长的数组，匹配不到为 -1。
 */
export function matchPageLines(texts: string[], lines: DialogueLine[]): number[] {
  const used = new Set<number>();
  return texts.map((text) => {
    const direct = matchIndex(text, lines, used);
    if (direct >= 0) {
      used.add(direct);
      return direct;
    }
    // 整段文字可能是多句拼在一起：拆开逐句匹配，取第一个命中的。
    for (const part of splitProse(text)) {
      const hit = matchIndex(part, lines, used);
      if (hit >= 0) {
        used.add(hit);
        return hit;
      }
    }
    return -1;
  });
}

/** 一话所有页的台词映射：pageIndex → 台词下标数组。 */
export function buildPageLineMap(
  pageTexts: Array<string[] | undefined>,
  lines: DialogueLine[],
): number[][] {
  const used = new Set<number>();
  return pageTexts.map((texts) => {
    if (!texts?.length) return [];
    const indexes: number[] = [];
    for (const text of texts) {
      const direct = matchIndex(text, lines, used);
      if (direct >= 0) {
        used.add(direct);
        indexes.push(direct);
        continue;
      }
      for (const part of splitProse(text)) {
        const hit = matchIndex(part, lines, used);
        if (hit >= 0) {
          used.add(hit);
          indexes.push(hit);
          break;
        }
      }
    }
    return indexes;
  });
}
