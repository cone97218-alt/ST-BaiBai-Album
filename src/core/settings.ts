import { reactive, watch } from 'vue';
import { kvGet, kvSet } from './db';
import { hostWindow } from './env';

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
/** 画卷话列表排序：asc = 按楼层正序；desc = 倒序；latest = 最新产出/更新在最前 */
export type ScrollChapterOrder = 'asc' | 'desc' | 'latest';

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
  /** 画卷话列表排序：asc = 正序；desc = 倒序；latest = 最新在最前 */
  scrollChapterOrder: ScrollChapterOrder;
  /** 画卷阅读方式：单页翻页 / 条漫上下滑动。 */
  readerMode: ReaderMode;
  /** 条漫页间留白（px，0 = 完全接缝）。只对条漫生效。 */
  stripGap: number;
  /** 全局 LLM API：选用 ST-API（apiVault）里的某条配置 id；空串 = 跟随柏宝绘默认。 */
  stApiProfileId: string;
  /** 全局 LLM API 模型覆盖：空串 = 使用该 ST-API 配置当前模型。 */
  stApiModel: string;
  /** 留声：默认文稿渠道。 */
  voiceChannel: 'sub' | 'main';
  /** 留声：上次选中的文字预设（文稿模板）id。 */
  voiceTemplateId: string;
  /** 留声：背景图使用的柏宝绘单图预设 id；空串 = 自动挑当前后端的第一个。 */
  voicePresetId: string;
  /** 留声：背景图画师串 id；空串 = 用用户当前画师串。 */
  voiceArtistId: string;
  /** 留声：背景图张数（1–20）。 */
  voiceBgCount: number;
  /** 留声：同一场景多角度。 */
  voiceBgAngles: boolean;
  /** 留声：这次的要求（临时要求），记住上次填的。 */
  voiceBrief: string;
  /** 留声：背景要求，写进出图提示词的额外说明。 */
  voiceBgNote: string;
  /** 留声：背景图画幅（宽 × 高，64 的倍数）。 */
  voiceBgWidth: number;
  voiceBgHeight: number;
  /** 留声：文稿携带最近多少楼（最新一楼之前）。 */
  voiceContextMessages: number;
  /** 留声：期望句数；0 = 不限制。 */
  voiceLineCount: number;
  /** 留声：背景自动切换，记住用户上次的选择。 */
  voiceAutoBg: boolean;
  /** 留声：字幕开关，记住用户上次的选择。 */
  voiceSubtitleOn: boolean;
  /** 留声：台本抽屉开关，记住用户上次的选择。 */
  voiceLinesOpen: boolean;
  /** 留声：玻璃雨滴效果。 */
  voiceGlassRain: boolean;
  /** 留声：毛玻璃（关掉就是直接看清晰图）。 */
  voiceGlass: boolean;
  /** 留声：雾面水珠大小倍率。 */
  voiceGlassBead: number;
  /** 留声：果冻动效。off = 不动；whole = 整幅摇；local = 只摇选区。 */
  voiceJelly: 'off' | 'whole' | 'local';
  /** 留声：整幅摇的触发方式。auto = 自己摇；tap = 点一下才摇。 */
  voiceJellyTrigger: 'auto' | 'tap';
  /** 留声：局部摇的拖动方式。shift = 整块拖走；smudge = 抹开。 */
  voiceJellyDrag: 'shift' | 'smudge';
  /** 留声：摇手机触发。 */
  voiceJellyShake: boolean;
  /** 留声：果冻力度（0.6 轻 / 1 中 / 1.5 重）。 */
  voiceJellyStrength: number;
  /** 留声：自动摇的间隔（秒）；0 = 不自动。 */
  voiceJellyInterval: number;
  /** 留声：摇动中心（0~1 的舞台坐标）。 */
  voiceJellyX: number;
  voiceJellyY: number;
  /** 留声：整篇播完后暂停，或回到开头重播。 */
  voiceEndAction: 'pause' | 'replay';
  /** 留声：文稿生成后自动出背景（会消耗额度）。 */
  voiceAutoBackground: boolean;
  /** 留声：文稿生成后自动预配音。 */
  voiceAutoTts: boolean;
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
  scrollChapterOrder: 'asc',
  readerMode: 'flip',
  stripGap: 6,
  stApiProfileId: '',
  stApiModel: '',
  voiceChannel: 'sub',
  voiceTemplateId: '',
  voicePresetId: '',
  voiceArtistId: '',
  voiceBgCount: 3,
  voiceBgAngles: false,
  voiceBrief: '',
  voiceBgNote: '',
  voiceBgWidth: 1344,
  voiceBgHeight: 768,
  voiceContextMessages: 3,
  voiceLineCount: 0,
  voiceAutoBg: true,
  voiceSubtitleOn: false,
  voiceLinesOpen: false,
  voiceGlassRain: true,
  voiceGlass: true,
  voiceGlassBead: 1,
  voiceJelly: 'whole',
  voiceJellyTrigger: 'auto',
  voiceJellyDrag: 'shift',
  voiceJellyShake: false,
  voiceJellyStrength: 1,
  voiceJellyInterval: 9,
  voiceJellyX: 0.5,
  voiceJellyY: 0.62,
  voiceEndAction: 'pause',
  voiceAutoBackground: true,
  voiceAutoTts: true,
};

const KEY = 'album:settings:v2';
/**
 * 同一份设置再写一份到**宿主页面的** localStorage。
 *
 * 脚本跑在酒馆助手的 iframe 里，`indexedDB` 属于 iframe 的源；某些环境（blob: 源、
 * 每次重载重建 iframe、隐私模式）里它会变成"每次都是新库"，表现就是退出酒馆再进，
 * 所有设置回默认。localStorage 挂在酒馆主页面源上，跨会话稳定，所以两份都写、优先读它。
 */
const LS_KEY = 'bba:settings:v2';

/**
 * 两处 localStorage 都试：宿主页面（window.parent）和脚本自己的 iframe。
 * 跨域 iframe 里访问 parent.localStorage 会抛异常，所以两边都写一遍、读的时候取第一个有值的。
 */
function storageTargets(): Storage[] {
  const list: Storage[] = [];
  try {
    if (hostWindow.localStorage) list.push(hostWindow.localStorage);
  } catch {
    /* 跨域：跳过 */
  }
  try {
    if (window.localStorage && !list.includes(window.localStorage)) list.push(window.localStorage);
  } catch {
    /* 隐私模式：跳过 */
  }
  return list;
}

function readLocalSettings(): Partial<AlbumSettings> | null {
  for (const store of storageTargets()) {
    try {
      const raw = store.getItem(LS_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Partial<AlbumSettings>;
      }
    } catch {
      /* 这一处坏了就试下一处 */
    }
  }
  return null;
}

function writeLocalSettings(): void {
  const text = JSON.stringify({ ...settings });
  for (const store of storageTargets()) {
    try {
      store.setItem(LS_KEY, text);
    } catch {
      /* 配额满 / 隐私模式：忽略，IndexedDB 那份还在 */
    }
  }
}

export const settings = reactive<AlbumSettings>({ ...DEFAULT_SETTINGS });

/** 这次启动的设置是从哪儿读到的——诊断用，能直接看出「是不是根本没读出来」。 */
export let settingsSource = '默认值（没读到任何存档）';

/**
 * 读盘完成前一律不写盘。
 *
 * main.ts 用 `Promise.race([loadSettings(), 1.5s])` 兜底：慢设备上超时先挂载，
 * 这时 `ensureSkin()`、各处 clamp 会改一次 settings，deep watch 立刻把**整份默认值**写回去。
 * 等真正的存档读回来时，读到的已经是被覆盖后的默认值 —— 表现就是「退出酒馆全回默认」。
 * 所以：没读完之前，写盘直接跳过。
 */
let hydrated = false;

let loaded = false;
export async function loadSettings(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    // 两份都在写，优先用 localStorage：它是同步的，不会因为 iframe 换源而丢。
    const local = readLocalSettings();
    const saved = local ?? (await kvGet<Partial<AlbumSettings>>(KEY));
    settingsSource = local ? 'localStorage' : saved ? 'IndexedDB' : '默认值（没读到任何存档）';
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
    if (
      settings.scrollChapterOrder !== 'asc' &&
      settings.scrollChapterOrder !== 'desc' &&
      settings.scrollChapterOrder !== 'latest'
    ) {
      settings.scrollChapterOrder = 'asc';
    }
    // 阅读方式只有两档，旧存档没有这个键就按翻页（原行为）走。
    if (settings.readerMode !== 'flip' && settings.readerMode !== 'strip') {
      settings.readerMode = 'flip';
    }
    // 页间留白：0~24 的偶数，脏值一律回默认 6。
    const gap = Number(settings.stripGap);
    settings.stripGap = Number.isFinite(gap) && gap >= 0 && gap <= 24 ? Math.round(gap) : DEFAULT_SETTINGS.stripGap;
    settings.stApiProfileId = typeof settings.stApiProfileId === 'string' ? settings.stApiProfileId.trim() : '';
    settings.stApiModel = typeof settings.stApiModel === 'string' ? settings.stApiModel.trim() : '';
    if (settings.voiceChannel !== 'main' && settings.voiceChannel !== 'sub') {
      settings.voiceChannel = DEFAULT_SETTINGS.voiceChannel;
    }
    settings.voiceTemplateId = typeof settings.voiceTemplateId === 'string' ? settings.voiceTemplateId : '';
    settings.voicePresetId = typeof settings.voicePresetId === 'string' ? settings.voicePresetId : '';
    settings.voiceArtistId = typeof settings.voiceArtistId === 'string' ? settings.voiceArtistId : '';
    settings.voiceBgCount = Number.isFinite(Number(settings.voiceBgCount))
      ? Math.min(20, Math.max(1, Math.round(Number(settings.voiceBgCount))))
      : DEFAULT_SETTINGS.voiceBgCount;
    settings.voiceBgAngles = settings.voiceBgAngles === true;
    const snap = (value: unknown, fallback: number): number => {
      const n = Number(value);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(2048, Math.max(256, Math.round(n / 64) * 64));
    };
    settings.voiceBrief = typeof settings.voiceBrief === 'string' ? settings.voiceBrief.slice(0, 400) : '';
    settings.voiceBgNote = typeof settings.voiceBgNote === 'string' ? settings.voiceBgNote.slice(0, 200) : '';
    settings.voiceBgWidth = snap(settings.voiceBgWidth, DEFAULT_SETTINGS.voiceBgWidth);
    settings.voiceBgHeight = snap(settings.voiceBgHeight, DEFAULT_SETTINGS.voiceBgHeight);
    const context = Number(settings.voiceContextMessages);
    settings.voiceContextMessages = Number.isFinite(context)
      ? Math.min(20, Math.max(1, Math.round(context)))
      : DEFAULT_SETTINGS.voiceContextMessages;
    const lineCount = Number(settings.voiceLineCount);
    settings.voiceLineCount = [0, 10, 20, 30].includes(Math.round(lineCount))
      ? Math.round(lineCount)
      : 0;
    settings.voiceAutoBg = settings.voiceAutoBg !== false;
    settings.voiceSubtitleOn = settings.voiceSubtitleOn === true;
    settings.voiceLinesOpen = settings.voiceLinesOpen === true;
    settings.voiceGlassRain = settings.voiceGlassRain !== false;
    settings.voiceGlass = settings.voiceGlass !== false;
    const bead = Number(settings.voiceGlassBead);
    settings.voiceGlassBead = Number.isFinite(bead) ? Math.min(2, Math.max(0.5, bead)) : 1;
    const legacyJelly = String(settings.voiceJelly);
    if (legacyJelly === 'tap') {
      settings.voiceJelly = 'whole';
      settings.voiceJellyTrigger = 'tap';
    } else if (legacyJelly === 'auto') {
      settings.voiceJelly = 'whole';
    } else {
      settings.voiceJelly =
        legacyJelly === 'local' ? 'local' : legacyJelly === 'whole' ? 'whole' : 'off';
    }
    settings.voiceJellyTrigger = settings.voiceJellyTrigger === 'tap' ? 'tap' : 'auto';
    settings.voiceJellyDrag = settings.voiceJellyDrag === 'smudge' ? 'smudge' : 'shift';
    settings.voiceJellyShake = settings.voiceJellyShake === true;
    const strength = Number(settings.voiceJellyStrength);
    settings.voiceJellyStrength = Number.isFinite(strength)
      ? Math.min(2, Math.max(0.4, strength))
      : DEFAULT_SETTINGS.voiceJellyStrength;
    const jellySec = Number(settings.voiceJellyInterval);
    settings.voiceJellyInterval = Number.isFinite(jellySec)
      ? Math.min(60, Math.max(0, Math.round(jellySec)))
      : DEFAULT_SETTINGS.voiceJellyInterval;
    const jx = Number(settings.voiceJellyX);
    const jy = Number(settings.voiceJellyY);
    settings.voiceJellyX = Number.isFinite(jx) ? Math.min(1, Math.max(0, jx)) : DEFAULT_SETTINGS.voiceJellyX;
    settings.voiceJellyY = Number.isFinite(jy) ? Math.min(1, Math.max(0, jy)) : DEFAULT_SETTINGS.voiceJellyY;
    settings.voiceEndAction = settings.voiceEndAction === 'replay' ? 'replay' : 'pause';
    settings.voiceAutoBackground = settings.voiceAutoBackground !== false;
    settings.voiceAutoTts = settings.voiceAutoTts !== false;
    }
  } finally {
    // 到这里（读到存档 / 确认没有存档）才允许写盘，避免超时挂载那一下把默认值写回去。
    hydrated = true;
    // 迁移/裁剪过的值顺手落一次，别等用户下次改设置才写。
    saveSettings();
  }
}

/**
 * 设置直接落盘，不做防抖：以前 200ms 的延迟在「改完就刷新/关面板」时会被吞掉，
 * 表现就是张数、画幅、背景要求这些改完又回到默认。写入很轻，逐次写没问题。
 */
export function saveSettings(): void {
  if (!hydrated) return;
  writeLocalSettings();
  void kvSet(KEY, { ...settings }).catch(() => {
    /* 写失败不影响界面；下次改动会再写 */
  });
}

watch(settings, saveSettings, { deep: true });

// 关页面/切后台时再补一次，防止最后一次改动还在等异步。
if (typeof window !== 'undefined') {
  const flush = (): void => {
    // 还没读到存档就关页面：什么都不写，否则等于用默认值覆盖真实存档。
    if (!hydrated) return;
    writeLocalSettings();
    void kvSet(KEY, { ...settings });
  };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
