import { reactive, watch } from 'vue';
import { kvGet, kvSet } from './db';

export type Appearance = 'auto' | 'light' | 'dark';
export type LightboxMeta = 'compact' | 'hidden' | 'panel';
/** 作品列表版式：网格 / 列表；两套共用同一套「系列 → 作品 → 话」层级。 */
export type ScrollSkin = 'grid' | 'list';

export interface AlbumSettings {
  /** 魔法棒菜单入口 */
  entryMenu: boolean;
  /** 动效 */
  motion: boolean;
  /** 打开面板时检查远端更新 */
  autoUpdate: boolean;
  /** 版式皮肤 id */
  skin: string;
  /** 明暗：跟随酒馆 / 浅色 / 深色 */
  appearance: Appearance;
  /** 隐藏相册滚动条 */
  hideScrollbar: boolean;
  /** 灯箱信息呈现：精简条 / 隐藏 / 完整侧栏 */
  lightboxMeta: LightboxMeta;
  /** 画卷阅读方向：false = 左→右；true = 右→左（日漫） */
  scrollRtl: boolean;
  /** 画卷版式：两种结构不同的 UI，不是日夜配色。 */
  scrollSkin: ScrollSkin;
  /** 自动嵌字（实验）：用本地 TextSeg 模型找字、擦字、重新排中文。 */
  lettering: boolean;
}

export const DEFAULT_SETTINGS: AlbumSettings = {
  entryMenu: true,
  motion: true,
  autoUpdate: true,
  skin: 'gallery',
  appearance: 'auto',
  hideScrollbar: false,
  lightboxMeta: 'compact',
  scrollRtl: false,
  scrollSkin: 'grid',
  lettering: false,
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
    // 旧皮肤名迁移：warm/daylight/noir 曾经是“配色皮肤”，现在是版式皮肤。
    const legacySkin: Record<string, string> = {
      warm: 'gallery',
      daylight: 'magazine',
      noir: 'sheet',
    };
    if (legacySkin[settings.skin]) settings.skin = legacySkin[settings.skin];
    // 旧版画卷版式：picacg = 作品网格；pixiv = 作品列表。两者现在共用同一套层级。
    const legacyScroll: Record<string, ScrollSkin> = {
      picacg: 'grid',
      pixiv: 'list',
    };
    if (legacyScroll[settings.scrollSkin]) {
      settings.scrollSkin = legacyScroll[settings.scrollSkin];
    }
    if (settings.scrollSkin !== 'grid' && settings.scrollSkin !== 'list') {
      settings.scrollSkin = 'grid';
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
