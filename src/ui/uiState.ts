import { reactive } from 'vue';

export const ui = reactive({
  open: false,
  /** 顶层视图：相册 / 画卷 */
  view: 'album' as 'album' | 'scroll',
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
});

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(message: string, kind: 'info' | 'success' | 'warning' | 'error' = 'info'): void {
  ui.toast = message;
  ui.toastKind = kind;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast = '';
    toastTimer = null;
  }, 2600);
}

export function openAlbum(opts?: { character?: string; view?: 'album' | 'scroll' }): void {
  ui.open = true;
  if (opts?.character) ui.pendingCharacter = opts.character;
  ui.view = opts?.view ?? 'album';
}

export function openScroll(floor?: number): void {
  ui.open = true;
  ui.view = 'scroll';
  ui.floorPrompt = floor ?? null;
}

export function closeAlbum(): void {
  ui.open = false;
  ui.lightboxId = '';
  ui.settingsOpen = false;
  ui.floorPrompt = null;
  ui.viewMenuOpen = false;
}

export function toggleAlbum(): void {
  if (ui.open) closeAlbum();
  else openAlbum();
}
