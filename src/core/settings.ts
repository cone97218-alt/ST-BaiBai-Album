import { reactive, watch } from 'vue';
import { kvGet, kvSet } from './db';

export type Appearance = 'auto' | 'light' | 'dark';
export type LightboxMeta = 'compact' | 'hidden' | 'panel';

export interface AlbumSettings {
  /** 魔法棒菜单入口 */
  entryMenu: boolean;
  /** 布局：方格 / 瀑布 */
  layout: 'grid' | 'masonry';
  /** 时间轴分月 */
  timeline: boolean;
  /** 动效 */
  motion: boolean;
  /** 缩略图宽度（px） */
  thumbWidth: number;
  /** 打开面板时检查远端更新 */
  autoUpdate: boolean;
  /** 皮肤 id */
  skin: string;
  /** 明暗：跟随酒馆 / 浅色 / 深色 */
  appearance: Appearance;
  /** 隐藏相册滚动条 */
  hideScrollbar: boolean;
  /** 灯箱信息呈现：精简条 / 隐藏 / 完整侧栏 */
  lightboxMeta: LightboxMeta;
  /** 缩略图缓存上限（MB），0 = 不限 */
  cacheLimitMB: number;
}

export const DEFAULT_SETTINGS: AlbumSettings = {
  entryMenu: true,
  layout: 'grid',
  timeline: true,
  motion: true,
  thumbWidth: 480,
  autoUpdate: true,
  skin: 'warm',
  appearance: 'auto',
  hideScrollbar: false,
  lightboxMeta: 'compact',
  cacheLimitMB: 160,
};

const KEY = 'album:settings:v2';

export const settings = reactive<AlbumSettings>({ ...DEFAULT_SETTINGS });

let loaded = false;
export async function loadSettings(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const saved = await kvGet<Partial<AlbumSettings>>(KEY);
  if (saved && typeof saved === 'object') {
    for (const [k, v] of Object.entries(saved)) {
      if (k in DEFAULT_SETTINGS) (settings as any)[k] = v;
    }
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
export function saveSettings(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void kvSet(KEY, { ...settings });
  }, 200);
}

watch(settings, saveSettings, { deep: true });
