import { reactive, watch } from 'vue';
import { kvGet, kvSet } from './db';

export interface AlbumSettings {
  /** 魔法棒菜单入口 */
  entryMenu: boolean;
  /** 悬浮球入口 */
  entryOrb: boolean;
  /** 双列/多列密度：方格或瀑布 */
  layout: 'grid' | 'masonry';
  /** 时间轴分月 */
  timeline: boolean;
  /** 动效 */
  motion: boolean;
  /** 缩略图宽度（px） */
  thumbWidth: number;
  /** 打开面板时检查远端更新 */
  autoUpdate: boolean;
  /** 记住上次筛选的角色 */
  rememberFilter: boolean;
}

export const DEFAULT_SETTINGS: AlbumSettings = {
  entryMenu: true,
  entryOrb: false,
  layout: 'grid',
  timeline: true,
  motion: true,
  thumbWidth: 480,
  autoUpdate: true,
  rememberFilter: false,
};

const KEY = 'album:settings:v1';

export const settings = reactive<AlbumSettings>({ ...DEFAULT_SETTINGS });

let loaded = false;
export async function loadSettings(): Promise<void> {
  if (loaded) return;
  loaded = true;
  const saved = await kvGet<Partial<AlbumSettings>>(KEY);
  if (saved && typeof saved === 'object') Object.assign(settings, saved);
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
