import { hostWindow } from './env';
import { resolveSelectedStApiChannel, type StApiCustomChannel } from './stapi';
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
  /**
   * 重画前被替换掉的旧图路径（新的在前，最多留 10 张）。
   * 图片文件本来就在柏宝绘图库里，这里只是记住地址，不复制字节。
   */
  history?: string[];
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
      customChannel?: StApiCustomChannel;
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
      customChannel?: StApiCustomChannel;
    },
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: { phase: string; page?: number; pages?: number }) => void;
    },
  ) => Promise<{ pages: RecipePage[]; plan?: { pages: Array<{ position?: string }> } }>;
  regeneratePage?: (request: {
    path: string;
    artistId?: string;
    seed?: number;
    size?: 'portrait' | 'landscape';
    width?: number;
    height?: number;
  }) => Promise<RecipePage>;
}

/** 单张重画：用这张图自己的侧写提示词重出一张，其他图不动。 */
export async function regenerateVoiceBackground(
  path: string,
  options?: { width?: number; height?: number; artistId?: string },
): Promise<VoiceBackground> {
  const fn = api().regeneratePage;
  if (typeof fn !== 'function') throw new Error('当前柏宝绘不支持单张重画，请更新到 0.4.1+');
  const page = await fn({
    path,
    ...(options?.artistId ? { artistId: options.artistId } : {}),
    ...(options?.width && options?.height ? { width: options.width, height: options.height } : {}),
  });
  return {
    path: page.path,
    seed: page.seed,
    width: page.width,
    height: page.height,
    position: page.position || '',
  };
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
  const customChannel = options.channel === 'sub' ? resolveSelectedStApiChannel() : undefined;
  const result = await fn(
    {
      presetId: options.presetId,
      brief: options.brief,
      seed: options.seed,
      lineCount: options.lineCount ?? 0,
      channel: options.channel,
      ...(customChannel ? { customChannel } : {}),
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
  /** 同一场景多角度。 */
  angles?: boolean;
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
  const count = Number.isFinite(rawCount) ? Math.min(20, Math.max(1, Math.round(rawCount))) : 3;
  const angleNote = options.angles
    ? '\n【多角度】同一个场景如果戏份重，可以拆成 2–3 张，用不同景别和机位（全景 / 特写 / 侧面 / 俯视）；同一场景内的服装、光线、姿势必须一致，只换机位，不要换人换衣服。'
    : '';
  const extra = options.note ? `\n【这次的额外要求】${options.note}` : '';
  const baseNote = `【留声背景】${LAYOUT_NOTE[options.layout]}${angleNote}${extra}`;

  const customChannel = resolveSelectedStApiChannel();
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
      ...(customChannel ? { customChannel } : {}),
    },
    {
      signal: options.signal,
      onProgress: options.onProgress,
    },
  );
  // 每张图都带一个位置编号（P1/P2…，对应我们按行拼进去的第几句），
  // 用它把图绑回台词范围：这张从第几句开始，到下一张的起点前一句结束。
  const lineOfPosition = (position?: string): number | null => {
    const match = /^P(\d+)$/i.exec(String(position ?? ''));
    if (!match) return null;
    return Math.max(0, Number(match[1]) - 1);
  };
  const starts = result.pages.map((page, index) =>
    lineOfPosition(page.position || result.plan?.pages?.[index]?.position),
  );
  const nextStart = (index: number): number | null => {
    for (let i = index + 1; i < starts.length; i += 1) {
      if (starts[i] != null) return starts[i];
    }
    return null;
  };

  return result.pages.map((page, index) => {
    const from = starts[index];
    const next = nextStart(index);
    return {
      path: page.path,
      seed: page.seed,
      width: page.width,
      height: page.height,
      position: page.position || result.plan?.pages?.[index]?.position || '',
      ...(from != null ? { from } : {}),
      ...(from != null && next != null ? { to: Math.max(from, next - 1) } : {}),
    };
  });
}
