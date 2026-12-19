import { reactive } from 'vue';
import { currentChatId, hostWindow } from '@/core/env';

const LAST_VIEW_KEY = 'bba:last-view';

export const ui = reactive({
  open: false,
  /** 顶层视图：相册 / 画卷 / 留声 */
  view: 'album' as 'album' | 'scroll' | 'voice',
  /** 左上角图标点开的视图菜单 */
  viewMenuOpen: false,
  /** 从楼层按钮点开时，记录待画楼层；null = 没有待确认的楼层 */
  floorPrompt: null as number | null,
  settingsOpen: false,
  toast: '',
  toastKind: 'info' as 'info' | 'success' | 'warning' | 'error',
  /** 灯箱当前图片 id，空串表示关闭 */
  lightboxId: '',
  /** 启动时正在做远端检查 */
  checking: false,
  /** open({character}) 传入的待应用角色筛选 */
  pendingCharacter: '',
  /** 留声作品页：隐藏相册自己的顶部栏，做全屏沉浸 */
  voiceImmersive: false,
  /**
   * 正在跳转（LogManager 切档中）：相册整体让位。
   * 相册 z-index 100000，LogManager 的切档卡片只有 30000，面板开着就把卡片整块盖住了，
   * 所以跳转期间只把相册从视觉上收掉——DOM 留着，切档失败可以原地恢复。
   */
  jumping: false,
  /**
   * 最近一次同步到的「当前聊天档」。它本身不作为判断依据（判断仍然读实时 chatId），
   * 只用来给模板建立响应式依赖：酒馆的 ctx.chatId 是普通属性，改了不会触发 Vue 重渲染，
   * 冷启动时相册若在聊天档还没加载完时打开，「当前」标签会一直停在旧档上。
   */
  nowChat: '',
});

try {
  const last = hostWindow.localStorage.getItem(LAST_VIEW_KEY);
  if (last === 'scroll' || last === 'album' || last === 'voice') ui.view = last;
} catch {
  /* 隐私模式不阻断 */
}

export function setView(view: 'album' | 'scroll' | 'voice'): void {
  ui.view = view;
  try {
    hostWindow.localStorage.setItem(LAST_VIEW_KEY, view);
  } catch {
    /* ignore */
  }
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(
  message: string,
  kind: 'info' | 'success' | 'warning' | 'error' = 'info',
  duration = 3600,
): void {
  ui.toast = message;
  ui.toastKind = kind;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast = '';
    toastTimer = null;
  }, duration);
}

export function openAlbum(opts?: { character?: string; view?: 'album' | 'scroll' | 'voice' }): void {
  ui.open = true;
  ui.jumping = false;
  syncNowChat(currentChatId());
  if (opts?.character) ui.pendingCharacter = opts.character;
  // 魔法棒菜单是“记忆”入口：没指定 view 就回到上一次看的视图。
  if (opts?.view) setView(opts.view);
  else if (ui.view !== 'album' && ui.view !== 'scroll' && ui.view !== 'voice') setView('album');
}

export function openVoice(): void {
  ui.open = true;
  ui.jumping = false;
  syncNowChat(currentChatId());
  setView('voice');
}

export function openScroll(floor?: number): void {
  ui.open = true;
  ui.jumping = false;
  syncNowChat(currentChatId());
  setView('scroll');
  ui.floorPrompt = floor ?? null;
}

/**
 * 跳转期间让相册让位（true）／切档失败后原地恢复（false）。
 * 只影响视觉：DOM 与滚动位置都保留，恢复时用户看到的还是原来那一页。
 */
export function setJumping(on: boolean): void {
  ui.jumping = on;
}

/** 把「当前聊天档」同步进响应式状态；档名变化会让所有读它的界面重新求值。 */
export function syncNowChat(id: string): void {
  const next = String(id || '').trim().replace(/\.jsonl$/i, '');
  if (ui.nowChat !== next) ui.nowChat = next;
}

/** 楼层按钮只弹确认框，不打开画卷全屏；全屏必须由用户自己进。 */
export function promptFloor(floor: number): void {
  ui.jumping = false;
  syncNowChat(currentChatId());
  ui.floorPrompt = floor;
}

export function closeAlbum(): void {
  ui.open = false;
  ui.lightboxId = '';
  ui.settingsOpen = false;
  ui.floorPrompt = null;
  ui.viewMenuOpen = false;
  ui.voiceImmersive = false;
}

export function toggleAlbum(): void {
  if (ui.open) closeAlbum();
  else openAlbum();
}
