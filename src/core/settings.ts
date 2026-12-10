import { reactive, watch } from 'vue';
import { kvGet, kvSet } from './db';

export type Appearance = 'auto' | 'light' | 'dark';
export type LightboxMeta = 'compact' | 'hidden' | 'panel';
/** 作品列表版式：网格 / 列表；两套共用同一套「系列 → 作品 → 话」层级。 */
export type ScrollSkin = 'grid' | 'list';
/**
 * 画卷阅读方式：
 * - `flip`：一次一页，左右翻页（原来的日漫单页阅读）；
 * - `strip`：条漫，全部页上下连续滑动，一屏可以横跨两页。
 * 两者读的是同一份 chapter.pages，只换排布，不换数据。
 */
export type ReaderMode = 'flip' | 'strip';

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
  /** 画卷阅读方式：单页翻页 / 条漫上下滑动。 */
  readerMode: ReaderMode;
  /** 条漫页间留白（px，0 = 完全接缝）。只对条漫生效。 */
  stripGap: number;
  /** 留声：默认文稿渠道。 */
  voiceChannel: 'sub' | 'main';
  /** 留声：背景图使用的柏宝绘单图预设 id；空串 = 自动挑当前后端的第一个。 */
  voicePresetId: string;
  /** 留声：背景图画师串 id；空串 = 用用户当前画师串。 */
  voiceArtistId: string;
  /** 留声：背景图张数。 */
  voiceBgCount: number;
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
  readerMode: 'flip',
  stripGap: 6,
  voiceChannel: 'sub',
  voicePresetId: '',
  voiceArtistId: '',
  voiceBgCount: 3,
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
    // 阅读方式只有两档，旧存档没有这个键就按翻页（原行为）走。
    if (settings.readerMode !== 'flip' && settings.readerMode !== 'strip') {
      settings.readerMode = 'flip';
    }
    // 页间留白：0~24 的偶数，脏值一律回默认 6。
    const gap = Number(settings.stripGap);
    settings.stripGap = Number.isFinite(gap) && gap >= 0 && gap <= 24 ? Math.round(gap) : DEFAULT_SETTINGS.stripGap;
    if (settings.voiceChannel !== 'main' && settings.voiceChannel !== 'sub') {
      settings.voiceChannel = DEFAULT_SETTINGS.voiceChannel;
    }
    settings.voicePresetId = typeof settings.voicePresetId === 'string' ? settings.voicePresetId : '';
    settings.voiceArtistId = typeof settings.voiceArtistId === 'string' ? settings.voiceArtistId : '';
    settings.voiceBgCount = settings.voiceBgCount === 2 ? 2 : 3;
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
