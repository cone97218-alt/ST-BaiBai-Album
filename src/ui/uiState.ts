import { reactive } from 'vue';

export const ui = reactive({
  open: false,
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

export function openAlbum(opts?: { character?: string }): void {
  ui.open = true;
  if (opts?.character) ui.pendingCharacter = opts.character;
}

export function closeAlbum(): void {
  ui.open = false;
  ui.lightboxId = '';
  ui.settingsOpen = false;
}

export function toggleAlbum(): void {
  if (ui.open) closeAlbum();
  else openAlbum();
}
