import { hostWindow } from './env';
import type { RecipeArtist, RecipePage, RecipePreset } from './recipe';

/**
 * 留声的数据层：文字预设 / 生成文稿 / 从文稿出背景图。
 *
 * 所有模型调用都在柏宝绘里（它是唯一知道副 API、上下文和图片预设的地方）；
 * 相册这里只做参数转接与结构校验，不自己拼提示词。
 */

export interface VoiceTemplate {
  id: string;
  name: string;
  builtin: boolean;
  output: 'json' | 'text';
  active?: boolean;
}

export interface VoicePresetVariant {
  id: string;
  label: string;
  content: string;
}

export interface VoicePresetEntry {
  id: string;
  name: string;
  enabled: boolean;
  role: 'system' | 'user' | 'assistant';
  kind: 'text' | 'marker' | 'variant';
  builtin?: boolean;
  content?: string;
  markerKey?: string;
  variantKey?: string;
  activeVariantId?: string;
  variants?: VoicePresetVariant[];
}

export interface VoicePresetDetail extends VoiceTemplate {
  entries: VoicePresetEntry[];
}

export interface VoiceScriptLine {
  speaker: string;
  /** 真正送去 TTS 朗读的原文。 */
  text: string;
  /** 中文对照；角色说中文时可省略。 */
  translation?: string;
  emotion?: string;
  pauseAfter?: number;
  /** 场景编号：同一场景的台词同号，背景按场景出图；老作品没有就退回均分。 */
  scene?: number;
}

export interface VoiceScriptSpeaker {
  name: string;
  voiceRole: string;
}

export type VoiceLayout = 'right-third' | 'left-third' | 'center-back' | 'top-down';

export interface VoiceScript {
  title: string;
  summary: string;
  layout: VoiceLayout;
  speakers: VoiceScriptSpeaker[];
  lines: VoiceScriptLine[];
}

export interface VoiceBackground {
  path: string | null;
  seed: number;
  width: number;
  height: number;
  position: string;
  /** 局部动效选区（48×48 灰度，base64），跟着这张背景走。 */
  mask?: string;
  /** 这张背景负责的台词范围（含首尾）；老作品没有，播放时退回均分。 */
  from?: number;
  to?: number;
}

interface TextResult {
  text: string;
  channel: 'sub' | 'main';
  model: string;
}

interface TextApi {
  capabilities?: { textGen?: boolean };
  listTextPresets?: () => VoiceTemplate[];
  getTextPreset?: (id: string) => VoicePresetDetail | null;
  saveTextPreset?: (preset: VoicePresetDetail, options?: { activate?: boolean }) => VoicePresetDetail;
  createTextPreset?: (name?: string, baseId?: string) => VoicePresetDetail;
  deleteTextPreset?: (id: string) => boolean;
  resetTextPreset?: (id: string) => VoicePresetDetail | null;
  generateText?: (
    request: {
      presetId: string;
      brief: string;
      seed?: number;
      lineCount?: number;
      channel?: 'sub' | 'main';
    },
    options?: { signal?: AbortSignal },
  ) => Promise<TextResult>;
  listPromptPresets?: () => RecipePreset[];
  listArtists?: () => RecipeArtist[];
  generateFromRecipe?: (
    request: {
      text: string;
      presetId: string;
      artistId?: string;
      minPages?: number;
      maxPages?: number;
      size?: 'portrait' | 'landscape';
      width?: number;
      height?: number;
      group?: string;
      note?: string;
      save?: boolean;
      anchorFloor?: number;
    },
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: { phase: string; page?: number; pages?: number }) => void;
    },
  ) => Promise<{ pages: RecipePage[]; plan?: { pages: Array<{ position?: string }> } }>;
}

function api(): TextApi {
  const found = (hostWindow as any).STBaiBaiImage as TextApi | undefined;
  if (!found) throw new Error('没有找到柏宝绘：请先启用柏宝绘插件');
  return found;
}

export function textGenReady(): boolean {
  return typeof (hostWindow as any).STBaiBaiImage?.generateText === 'function';
}

export function imageRecipeReady(): boolean {
  const found = (hostWindow as any).STBaiBaiImage as TextApi | undefined;
  return Boolean(
    typeof found?.generateFromRecipe === 'function' && found?.capabilities?.textGen === true,
  );
}

export function listVoiceTemplates(): VoiceTemplate[] {
  const fn = api().listTextPresets;
  if (typeof fn !== 'function') return [];
  try {
    return fn();
  } catch {
    return [];
  }
}

export function getVoicePreset(id: string): VoicePresetDetail | null {
  const fn = api().getTextPreset;
  if (typeof fn !== 'function') return null;
  return fn(id);
}

export function saveVoicePreset(preset: VoicePresetDetail, activate = true): VoicePresetDetail {
  const fn = api().saveTextPreset;
  if (typeof fn !== 'function') throw new Error('柏宝绘还没有文字预设编辑接口，请先更新到 0.6.7+');
  return fn(preset, { activate });
}

export function createVoicePreset(name?: string, baseId?: string): VoicePresetDetail {
  const fn = api().createTextPreset;
  if (typeof fn !== 'function') throw new Error('柏宝绘还没有文字预设编辑接口，请先更新到 0.6.7+');
  return fn(name, baseId);
}

export function deleteVoicePreset(id: string): boolean {
  const fn = api().deleteTextPreset;
  if (typeof fn !== 'function') return false;
  return fn(id);
}

export function resetVoicePreset(id: string): VoicePresetDetail | null {
  const fn = api().resetTextPreset;
  if (typeof fn !== 'function') return null;
  return fn(id);
}

export function listImagePresets(): RecipePreset[] {
  const fn = api().listPromptPresets;
  if (typeof fn !== 'function') return [];
  try {
    return fn();
  } catch {
    return [];
  }
}

export function listVoiceArtists(): RecipeArtist[] {
  const fn = api().listArtists;
  if (typeof fn !== 'function') return [];
  try {
    return fn();
  } catch {
    return [];
  }
}

const LAYOUTS: VoiceLayout[] = ['right-third', 'left-third', 'center-back', 'top-down'];

function asLayout(value: unknown): VoiceLayout {
  return LAYOUTS.includes(value as VoiceLayout) ? (value as VoiceLayout) : 'right-third';
}

function extractJson(raw: string): unknown {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('模型没有返回内容');
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型返回的不是 JSON 文稿');
  return JSON.parse(body.slice(start, end + 1));
}

/** 宽容解析：模型偶尔多写解释、少写字段，这里统一补齐与截断。 */
export function parseVoiceScript(raw: string): VoiceScript {
  const data = extractJson(raw) as Record<string, unknown>;
  const linesRaw = Array.isArray(data.lines) ? data.lines : [];
  const lines: VoiceScriptLine[] = [];
  for (const item of linesRaw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const text = String(o.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const speaker = String(o.speaker ?? '旁白').trim() || '旁白';
    const translation = String(o.translation ?? '').replace(/\s+/g, ' ').trim().slice(0, 400);
    const emotion = String(o.emotion ?? '').trim().slice(0, 20);
    const pause = Number(o.pauseAfter);
    const scene = Number(o.scene);
    lines.push({
      speaker,
      text: text.slice(0, 400),
      ...(translation ? { translation } : {}),
      ...(emotion ? { emotion } : {}),
      ...(Number.isFinite(pause) ? { pauseAfter: Math.max(0, Math.min(3000, Math.round(pause))) } : {}),
      ...(Number.isFinite(scene) ? { scene: Math.max(0, Math.round(scene)) } : {}),
    });
    if (lines.length >= 120) break;
  }
  if (!lines.length) throw new Error('文稿里没有可朗读的台词');

  const speakersRaw = Array.isArray(data.speakers) ? data.speakers : [];
  const byName = new Map<string, VoiceScriptSpeaker>();
  for (const item of speakersRaw) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const name = String(o.name ?? '').trim();
    if (!name) continue;
    const voiceRole = String(o.voiceRole ?? name).trim() || name;
    byName.set(name, { name, voiceRole });
  }
  for (const line of lines) {
    if (!byName.has(line.speaker)) byName.set(line.speaker, { name: line.speaker, voiceRole: line.speaker });
  }

  const title = String(data.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const summary = String(data.summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

  return {
    title: title || '未命名',
    summary,
    layout: asLayout(data.layout),
    speakers: [...byName.values()],
    lines,
  };
}

/** 一次文稿生成。返回解析后的结构，调用方直接存作品。 */
export async function generateVoiceScript(options: {
  presetId: string;
  brief: string;
  seed: number;
  /** 期望句数；0 = 不限制。 */
  lineCount?: number;
  channel: 'sub' | 'main';
  /** 携带最近多少楼（最新一楼之前）；缺省由柏宝绘决定。 */
  contextMessages?: number;
  signal?: AbortSignal;
}): Promise<{ script: VoiceScript; channel: 'sub' | 'main'; model: string }> {
  const fn = api().generateText;
  if (typeof fn !== 'function') throw new Error('柏宝绘还没有文字生成接口，请先更新到 0.6.7+');
  const result = await fn(
    {
      presetId: options.presetId,
      brief: options.brief,
      seed: options.seed,
      lineCount: options.lineCount ?? 0,
      channel: options.channel,
      ...(options.contextMessages ? { context: { recentFloors: options.contextMessages } } : {}),
    },
    { signal: options.signal },
  );
  return {
    script: parseVoiceScript(result.text),
    channel: result.channel,
    model: result.model,
  };
}

const LAYOUT_NOTE: Record<VoiceLayout, string> = {
  'right-third': '人物位于画面右侧三分之一，左侧留出环境与光线；不要文字、不要对白框。',
  'left-third': '人物位于画面左侧三分之一，右侧留出环境与光线；不要文字、不要对白框。',
  'center-back': '人物在画面中央偏后，背影或侧影，前景留出桌面/窗台；不要文字、不要对白框。',
  'top-down': '俯视视角，桌面/床面占满画面，人物局部入画；不要文字、不要对白框。',
};

export interface SceneSegment {
  from: number;
  to: number;
  text: string;
}

/**
 * 按场景把台词分成刚好 count 段：
 * - 模型标了 scene，就按 scene 的连续段拿；
 * - 段数多于张数：合并相邻最小的两段（尽量平均）；
 * - 段数少于张数：把最长的那段从中间拆开，直到够数；
 * - 一句 scene 都没有：退回按句数均分（老作品）。
 */
export function buildSceneSegments(lines: VoiceScriptLine[], count: number): SceneSegment[] {
  const total = Math.max(1, lines.length);
  const want = Math.max(1, Math.min(Math.max(1, count), total));
  const toSegment = (from: number, to: number): SceneSegment => ({
    from,
    to,
    text: lines
      .slice(from, to + 1)
      .map(line => `${line.speaker}：${line.text}`)
      .join('\n'),
  });

  const hasScene = lines.some(line => Number.isFinite(line.scene));
  if (!hasScene) {
    const out: SceneSegment[] = [];
    for (let i = 0; i < want; i += 1) {
      const from = Math.floor((i * total) / want);
      const to = Math.max(from, Math.floor(((i + 1) * total) / want) - 1);
      out.push(toSegment(from, to));
    }
    return out;
  }

  const groups: Array<{ from: number; to: number; scene: number | undefined }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const scene = lines[i].scene;
    const last = groups[groups.length - 1];
    if (last && last.scene === scene) last.to = i;
    else groups.push({ from: i, to: i, scene });
  }

  const sizeOf = (g: { from: number; to: number }) => g.to - g.from + 1;

  while (groups.length > want) {
    let best = 0;
    let bestSize = Infinity;
    for (let i = 0; i < groups.length - 1; i += 1) {
      const size = sizeOf(groups[i]) + sizeOf(groups[i + 1]);
      if (size < bestSize) {
        bestSize = size;
        best = i;
      }
    }
    const merged = { from: groups[best].from, to: groups[best + 1].to, scene: groups[best].scene };
    groups.splice(best, 2, merged);
  }

  while (groups.length < want) {
    let best = -1;
    let bestSize = 0;
    for (let i = 0; i < groups.length; i += 1) {
      const size = sizeOf(groups[i]);
      if (size > bestSize) {
        bestSize = size;
        best = i;
      }
    }
    if (best < 0 || bestSize < 2) break;
    const g = groups[best];
    const mid = g.from + Math.floor(bestSize / 2) - 1;
    groups.splice(best, 1, { from: g.from, to: mid, scene: g.scene }, { from: mid + 1, to: g.to, scene: g.scene });
  }

  return groups.map(g => toSegment(g.from, g.to));
}

/** 从文稿出 1–6 张背景图。预设与画师串都由柏宝绘设置决定，这里只给构图备注。 */
export async function generateVoiceBackgrounds(options: {
  text: string;
  title: string;
  layout: VoiceLayout;
  presetId: string;
  artistId?: string;
  /** 张数 1–6；缺省 3。 */
  pages?: number;
  /** 这次出图的额外要求，接在构图提示后面。 */
  note?: string;
  /** 按场景分好的段落：有就一段一张，没有就整篇一次出 N 张。 */
  segments?: SceneSegment[];
  /** 自定义画幅；宽高都必须是 64 的倍数、256–2048。 */
  width?: number;
  height?: number;
  signal?: AbortSignal;
  onProgress?: (progress: { phase: string; page?: number; pages?: number }) => void;
}): Promise<VoiceBackground[]> {
  const fn = api().generateFromRecipe;
  if (typeof fn !== 'function') throw new Error('柏宝绘还没有“从文字出图”的接口，请先更新到 0.6.7+');
  const group = `留声_${String(options.title || '未命名').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)}`;
  const rawCount = Number(options.pages);
  const count = Number.isFinite(rawCount) ? Math.min(6, Math.max(1, Math.round(rawCount))) : 3;
  const extra = options.note ? `\n【这次的额外要求】${options.note}` : '';
  const baseNote = `【留声背景】${LAYOUT_NOTE[options.layout]}${extra}`;

  const segments = options.segments?.filter(seg => seg.text.trim());
  if (segments?.length) {
    const total = segments.length;
    const out: VoiceBackground[] = [];
    for (let i = 0; i < total; i += 1) {
      const seg = segments[i];
      options.onProgress?.({ phase: 'drawing', page: i + 1, pages: total });
      const result = await fn(
        {
          text: seg.text,
          presetId: options.presetId,
          ...(options.artistId ? { artistId: options.artistId } : {}),
          ...(options.width && options.height ? { width: options.width, height: options.height } : {}),
          minPages: 1,
          maxPages: 1,
          size: 'landscape',
          group,
          note: `${baseNote}\n【这一张只画第 ${i + 1}/${total} 段】只画这一段里的场景和动作，不要画后面段落的内容。`,
          save: true,
        },
        { signal: options.signal, onProgress: options.onProgress },
      );
      const page = result.pages?.[0];
      if (!page) continue;
      out.push({
        path: page.path,
        seed: page.seed,
        width: page.width,
        height: page.height,
        position: page.position || result.plan?.pages?.[0]?.position || '',
        from: seg.from,
        to: seg.to,
      });
    }
    if (!out.length) throw new Error('没有画出任何背景图');
    return out;
  }

  const result = await fn(
    {
      text: options.text,
      presetId: options.presetId,
      ...(options.artistId ? { artistId: options.artistId } : {}),
      ...(options.width && options.height ? { width: options.width, height: options.height } : {}),
      minPages: count,
      maxPages: count,
      size: 'landscape',
      group,
      note: baseNote,
      save: true,
    },
    {
      signal: options.signal,
      onProgress: options.onProgress,
    },
  );
  return result.pages.map((page, index) => ({
    path: page.path,
    seed: page.seed,
    width: page.width,
    height: page.height,
    position: page.position || result.plan?.pages?.[index]?.position || '',
  }));
}
