import { createApp, watch } from 'vue';
import App from './ui/App.vue';
import './styles/main.css';
import { BUILD_HASH, VERSION } from './core/build';
import { hostDocument, hostWindow } from './core/env';
import { loadSettings, settings } from './core/settings';
import { releaseThumbs } from './core/thumbs';
import { checkForUpdate } from './core/update';
import { album, refreshAlbum } from './state/album';
import { closeAlbum, openAlbum, toggleAlbum, ui } from './ui/uiState';

declare global {
  interface Window {
    STBaiBaiAlbum?: Record<string, unknown>;
  }
}

const RT_KEY = '__ST_BAI_BAI_ALBUM_DISPOSE__';
const MENU_ID = 'bba-menu-entry';
const ROOT_ID = 'st-baibai-album-root';
// 构建会把占位符替换成真实 hash；开发态保留占位符。这里用格式判断，
// 避免占位符同时出现在比较式里被一起替换，导致永远显示 dev。
const BUILD = /^[0-9a-f]{8,16}$/.test(BUILD_HASH) ? BUILD_HASH : 'dev';

interface Runtime {
  dispose: () => void;
}

function mount(): Runtime {
  const previous = (hostWindow as any)[RT_KEY] as (() => void) | undefined;
  if (typeof previous === 'function') {
    try {
      previous();
    } catch (e) {
      console.warn('[柏宝绘相册] 旧实例清理失败', e);
    }
  }

  const container = hostDocument.createElement('div');
  container.id = ROOT_ID;
  container.style.cssText = 'position:fixed;inset:0;z-index:100000;pointer-events:none;';
  hostDocument.body.appendChild(container);

  const app = createApp(App);
  app.mount(container);

  // 热更新时旧实例会先把面板状态留在宿主上，新实例接着打开，用户几乎无感。
  if ((hostWindow as any).__ST_BAI_BAI_ALBUM_WAS_OPEN__) {
    (hostWindow as any).__ST_BAI_BAI_ALBUM_WAS_OPEN__ = false;
    openAlbum();
  }

  const disposers: Array<() => void> = [];
  let disposed = false;

  const api = {
    apiVersion: 1,
    version: VERSION,
    build: BUILD_HASH,
    open: (opts?: { character?: string }) => openAlbum(opts),
    close: closeAlbum,
    toggle: toggleAlbum,
    settings: () => {
      openAlbum();
      ui.settingsOpen = true;
    },
    refresh: () => refreshAlbum(true),
    checkUpdate: checkForUpdate,
    count: () => album.items.length,
    favorites: () => [...album.favorites],
    dispose: () => dispose(),
  };

  (hostWindow as any).STBaiBaiAlbum = api;
  (hostWindow as any).__ST_BAI_BAI_ALBUM_OPEN__ = (opts?: { character?: string }) => openAlbum(opts);

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    (hostWindow as any).__ST_BAI_BAI_ALBUM_WAS_OPEN__ = ui.open;
    try {
      app.unmount();
    } catch {
      /* ignore */
    }
    container.remove();
    menuDispose?.();
    releaseThumbs();
    if ((hostWindow as any).STBaiBaiAlbum === api) delete (hostWindow as any).STBaiBaiAlbum;
    if ((hostWindow as any)[RT_KEY] === dispose) delete (hostWindow as any)[RT_KEY];
    for (const fn of disposers) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
    try {
      hostDocument.body.classList.remove('bba-lock');
    } catch {
      /* ignore */
    }
  }

  // —— 扩展菜单入口 ——
  let menuDispose: (() => void) | null = null;
  let menuObserver: MutationObserver | null = null;
  let menuTimer: ReturnType<typeof setTimeout> | null = null;

  function removeMenu(): void {
    hostDocument.getElementById(MENU_ID)?.remove();
  }

  function insertMenu(): boolean {
    const menu = hostDocument.getElementById('extensionsMenu');
    if (!menu) return false;
    if (hostDocument.getElementById(MENU_ID)) return true;
    const btn = hostDocument.createElement('div');
    btn.id = MENU_ID;
    btn.className = 'menu_button menu_button_icon';
    btn.title = '柏宝绘相册';
    btn.innerHTML = '<i class="fa-solid fa-images"></i><span>相册</span>';
    btn.addEventListener('click', () => openAlbum());
    menu.appendChild(btn);
    return true;
  }

  function syncMenu(): void {
    if (!settings.entryMenu) {
      removeMenu();
      return;
    }
    if (insertMenu()) return;
    // ST 还没渲染出菜单：观察 + 兜底定时器
    if (!menuObserver) {
      const Observer = hostWindow.MutationObserver || MutationObserver;
      menuObserver = new Observer(() => {
        if (settings.entryMenu && insertMenu() && menuObserver) {
          menuObserver.disconnect();
          menuObserver = null;
        }
      });
      menuObserver.observe(hostDocument.body, { childList: true, subtree: true });
    }
    if (!menuTimer) {
      let tries = 0;
      menuTimer = setInterval(() => {
        if (!settings.entryMenu || insertMenu() || ++tries > 40) {
          if (menuTimer) clearInterval(menuTimer);
          menuTimer = null;
        }
      }, 500);
    }
  }

  menuDispose = () => {
    removeMenu();
    menuObserver?.disconnect();
    menuObserver = null;
    if (menuTimer) clearInterval(menuTimer);
    menuTimer = null;
    if (menuGuard) clearInterval(menuGuard);
    menuGuard = null;
  };

  // 酒馆会在切聊天/重渲染时重建扩展菜单，周期检查比常驻 MutationObserver 便宜。
  let menuGuard: ReturnType<typeof setInterval> | null = setInterval(() => {
    if (!settings.entryMenu) return;
    if (hostDocument.getElementById(MENU_ID)) return;
    insertMenu();
  }, 6000);

  const stopEntryWatch = watch(() => settings.entryMenu, () => syncMenu(), { immediate: true });
  disposers.push(() => stopEntryWatch());

  const updateTimer = setTimeout(() => {
    if (!settings.autoUpdate) return;
    const bridge = (hostWindow as any).STBaiBaiAlbumLoader;
    if (bridge && typeof bridge.check === 'function') {
      Promise.resolve(bridge.check(false)).catch(() => {});
    }
  }, 4000);
  disposers.push(() => clearTimeout(updateTimer));

  (hostWindow as any)[RT_KEY] = dispose;
  const beforeUnload = () => dispose();
  hostWindow.addEventListener('pagehide', beforeUnload, { once: true });
  disposers.push(() => hostWindow.removeEventListener('pagehide', beforeUnload));

  try {
    hostWindow.dispatchEvent(new CustomEvent('st-baibai-album:ready', { detail: { version: VERSION, build: BUILD } }));
  } catch {
    /* ignore */
  }

  console.log(`%c[柏宝绘相册]%c v${VERSION} · build ${BUILD}`, 'color:#ff9d7a;font-weight:600', 'color:#888');
  return { dispose };
}

void loadSettings().then(() => {
  mount();
});
