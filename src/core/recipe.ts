import { hostWindow } from './env';
import { resolveSelectedStApiChannel, type StApiCustomChannel } from './stapi';

/**
 * 画卷只调百宝汇的“配方”接口：
 * - 预设、画师串、正文清洗、tag 生成、出图、落盘全在百宝汇；
 * - 相册不拼提示词、不解析分镜、不存图片二进制。
 */

export interface RecipePreset {
  id: string;
  name: string;
  backend: 'nai' | 'comfyui';
  mode: 'single' | 'comic';
}

export interface RecipeArtist {
  id: string;
  name: string;
  prompt: string;
  previewPath?: string;
}

export interface RecipePage {
  path: string | null;
  prompt: string;
  seed: number;
  width: number;
  height: number;
  charactersApplied: boolean;
  /** 对应正文 P 编号；从文字稿出图时用来把背景绑回台词段落。 */
  position?: string;
}

/**
 * 画卷专用画幅：不再沿用百宝绘渠道里的横竖尺寸。
 * 704×1408（1:2）在手机上接近满屏，且是 NAI 允许的 64 倍数。
 */
export const COMIC_PAGE_WIDTH = 704;
export const COMIC_PAGE_HEIGHT = 1408;

export interface RecipePlanPage {
  tag: string;
  nl?: string;
  negative?: string;
  characters?: Array<{ name: string; tag: string; nl: string }>;
  comic?: unknown;
  size?: 'portrait' | 'landscape';
  position?: string;
}

/** 一话的出图计划：存下来就能不重跑 LLM 继续画。 */
export interface RecipePlan {
  pages: RecipePlanPage[];
}

export interface RecipeCallbacks {
  onPlan?: (plan: RecipePlan) => void | Promise<void>;
  onPage?: (page: RecipePage, index: number, total: number) => void | Promise<void>;
}

export interface RecipeRequest {
  floors: number[];
  presetId: string;
  artistId?: string;
  size?: 'portrait' | 'landscape';
  /** 画卷专用固定尺寸；百宝绘 0.4.2+ 支持，旧版会忽略。 */
  width?: number;
  height?: number;
  /** 已经拿到过的计划：跳过 LLM，从 startIndex 继续画。 */
  plan?: RecipePlan;
  startIndex?: number;
  minPages?: number;
  maxPages?: number;
  contextMessages?: number;
  group?: string;
  note?: string;
  save?: boolean;
  /** 可选：临时覆盖本次写 tag / 分镜用的 LLM 渠道（来自 ST-API）。 */
  customChannel?: StApiCustomChannel;
}

export interface RecipeProgress {
  phase: 'queued' | 'generating' | 'queued-remote' | 'retrying' | 'saving' | 'tagging';
  ahead?: number | null;
  attempt?: number;
  max?: number;
  page?: number;
  pages?: number;
}

export interface RecipeResult {
  pages: RecipePage[];
  backend: 'nai' | 'comfyui';
  presetId: string;
  artistId: string;
  /** 本次计划；百宝绘 0.4.3+ 返回，用于续画。 */
  plan?: RecipePlan;
}

export interface RegenerateRequest {
  path: string;
  artistId?: string;
  seed?: number;
  size?: 'portrait' | 'landscape';
  /** 和 generateFromRecipe 一致：画卷重画也固定用同一组尺寸。 */
  width?: number;
  height?: number;
}

export interface RecipeBackendStatus {
  backend: 'nai' | 'comfyui' | 'webui';
  configured: boolean;
  model: string;
  supportsCharacters: boolean;
  reason: string;
}

interface RecipeApi {
  capabilities?: { recipe?: boolean };
  getBackendStatus?: () => RecipeBackendStatus;
  listPromptPresets?: () => RecipePreset[];
  listArtists?: () => RecipeArtist[];
  generateFromRecipe?: (
    request: RecipeRequest,
    options?: { signal?: AbortSignal; onProgress?: (progress: RecipeProgress) => void } & RecipeCallbacks,
  ) => Promise<RecipeResult>;
  regeneratePage?: (
    request: RegenerateRequest,
    options?: { signal?: AbortSignal; onProgress?: (progress: RecipeProgress) => void },
  ) => Promise<RecipePage>;
}

function api(): RecipeApi {
  const found = (hostWindow as any).STBaiBaiImage as RecipeApi | undefined;
  if (!found?.generateFromRecipe) {
    throw new Error('请先把柏宝绘更新到带画卷接口的版本');
  }
  return found;
}

export function recipeReady(): boolean {
  return Boolean((hostWindow as any).STBaiBaiImage?.generateFromRecipe);
}

export function getRecipeBackendStatus(): RecipeBackendStatus | null {
  return api().getBackendStatus?.() ?? null;
}

export function listRecipePresets(): RecipePreset[] {
  return api().listPromptPresets?.() ?? [];
}

export function listRecipeArtists(): RecipeArtist[] {
  return api().listArtists?.() ?? [];
}

export async function generateFromRecipe(
  request: RecipeRequest,
  options: { signal?: AbortSignal; onProgress?: (progress: RecipeProgress) => void } & RecipeCallbacks = {},
): Promise<RecipeResult> {
  const customChannel = request.customChannel ?? resolveSelectedStApiChannel();
  return api().generateFromRecipe!(
    customChannel ? { ...request, customChannel } : request,
    options,
  );
}

export async function regeneratePage(
  request: RegenerateRequest,
  options: { signal?: AbortSignal; onProgress?: (progress: RecipeProgress) => void } = {},
): Promise<RecipePage> {
  const fn = api().regeneratePage;
  if (!fn) throw new Error('请先把柏宝绘更新到支持重画的版本');
  return fn(request, options);
}
