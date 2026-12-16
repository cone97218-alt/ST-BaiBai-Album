import { getSTContext } from './env';
import { settings } from './settings';

export interface StApiProfile {
  id: string;
  name: string;
  url: string;
  key: string;
  model: string;
  models: string[];
}

export interface StApiCustomChannel {
  url: string;
  key: string;
  model: string;
  name: string;
}

/**
 * 读取 ST-API（apiVault）保存在 SillyTavern extensionSettings 里的全部 API 配置。
 * 只读不写，不依赖 ST-API 的加载顺序或 DOM。
 */
export function listStApiProfiles(): StApiProfile[] {
  const ctx = getSTContext() as { extensionSettings?: Record<string, unknown> } | null;
  const vault = ctx?.extensionSettings?.apiVault as { profiles?: unknown } | undefined;
  const raw = Array.isArray(vault?.profiles) ? vault.profiles : [];
  const out: StApiProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p.id === 'string' ? p.id.trim() : '';
    const url = typeof p.url === 'string' ? p.url.trim() : '';
    if (!id || !url) continue;
    const name = (typeof p.name === 'string' && p.name.trim()) || url;
    const key = typeof p.key === 'string' ? p.key.trim() : '';
    const model = typeof p.model === 'string' ? p.model.trim() : '';
    const models = Array.isArray(p.models)
      ? [...new Set(p.models.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).map(m => m.trim()))]
      : [];
    out.push({ id, name, url, key, model, models });
  }
  return out;
}

/**
 * 根据相册设置解析当前选中的 ST-API 渠道。
 * - 未选用（stApiProfileId 为空）：返回 undefined，沿用柏宝绘默认副 API。
 * - 已选用但配置被删或缺少模型：同样返回 undefined（回落柏宝绘默认），避免静默报错卡死。
 */
export function resolveSelectedStApiChannel(): StApiCustomChannel | undefined {
  const profiles = listStApiProfiles();
  if (!profiles.length) return undefined;
  const ctx = getSTContext() as { extensionSettings?: Record<string, any> } | null;
  const route = ctx?.extensionSettings?.apiVault?.extensionRoutes?.['baibai-album'];
  const routePid = typeof route?.profileId === 'string' ? route.profileId.trim() : '';
  const routeModel = typeof route?.model === 'string' ? route.model.trim() : '';
  const id = routePid || settings.stApiProfileId.trim();
  const profile = (id ? profiles.find(item => item.id === id) : undefined) ?? profiles[0];
  const model = routeModel || settings.stApiModel.trim() || profile.model || profile.models[0] || '';
  if (!profile.url || !model) return undefined;
  return {
    url: profile.url,
    key: profile.key,
    model,
    name: profile.name,
  };
}

export function selectedStApiLabel(): string {
  const ch = resolveSelectedStApiChannel();
  if (!ch) return '未检测到 ST-API 渠道';
  return `ST-API · ${ch.name} (${ch.model})`;
}
