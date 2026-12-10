import { reactive } from 'vue';
import { hostWindow } from '@/core/env';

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
  if (opts?.character) ui.pendingCharacter = opts.character;
  // 魔法棒菜单是“记忆”入口：没指定 view 就回到上一次看的视图。
  if (opts?.view) setView(opts.view);
  else if (ui.view !== 'album' && ui.view !== 'scroll' && ui.view !== 'voice') setView('album');
}

export function openVoice(): void {
  ui.open = true;
  setView('voice');
}

export function openScroll(floor?: number): void {
  ui.open = true;
  setView('scroll');
  ui.floorPrompt = floor ?? null;
}

/** 楼层按钮只弹确认框，不打开画卷全屏；全屏必须由用户自己进。 */
export function promptFloor(floor: number): void {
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
