import { createApp, watch } from 'vue';
import App from './ui/App.vue';
import './styles/main.css';
import { BUILD_HASH, VERSION } from './core/build';
import { buildDiagnostics, installDiagCapture } from './core/diag';
import { hostDocument, hostWindow } from './core/env';
import { loadSettings, settings, settingsSource } from './core/settings';
import { registerAlbumStApiConsumer } from './core/stapi';
import { clearLegacyThumbs, kvDel, kvGet, kvSet } from './core/db';
import { checkForUpdate } from './core/update';
import { allSkins, ensureSkin, registerSkin, unregisterSkin } from './theme/skins';
import { album, refreshAlbum } from './state/album';
import { ensureScrollsLoaded, exportScrollWorks, renameWorkChatId, scroll } from './state/scroll';
import { loadVoiceWorks, voice } from './state/voice';
import { bindScrollFloorButtons } from './ui/floorAction';
import { closeAlbum, openAlbum, openScroll, openVoice, showToast, toggleAlbum, ui } from './ui/uiState';

declare global {
  interface Window {
    STBaiBaiAlbum?: Record<string, unknown>;
  }
}

// 先把 console 拦一份：后面的加载日志、报错都会进诊断缓冲。
installDiagCapture();

const RT_KEY = '__ST_BAI_BAI_ALBUM_DISPOSE__';
const MENU_ID = 'bba-menu-entry';
const ROOT_ID = 'st-baibai-album-root';// 构建会把占位符替换成真实 hash；开发态保留占位符。这里用格式判断，
// 避免占位符同时出现在比较式里被一起替换，导致永远显示 dev。
const BUILD = /^[0-9a-f]{8,16}$/.test(BUILD_HASH) ? BUILD_HASH : 'dev';

interface Runtime {
  dispose: () => void;
}

function mount(): Runtime {
  // 酒馆助手在切聊天/热更新时可能重新执行全局脚本；同 build 已经活着就直接复用，
  // 避免整页卸载重挂，用户看到的就是一次“屏闪 + 图片全部重载”。
  const existing = (hostWindow as any).STBaiBaiAlbum as { build?: string } | undefined;
  if (existing && existing.build === BUILD_HASH && hostDocument.getElementById(ROOT_ID)) {
    return { dispose: () => {} };
  }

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

  let floorButtonsDispose: (() => void) | null = null;
  try {
    floorButtonsDispose = bindScrollFloorButtons();
  } catch (error) {
    console.warn('[柏宝绘相册] 画卷楼层按钮注入失败', error);
  }

  // 热更新时旧实例会先把面板状态留在宿主上，新实例接着打开，用户几乎无感。
  if ((hostWindow as any).__ST_BAI_BAI_ALBUM_WAS_OPEN__) {
    (hostWindow as any).__ST_BAI_BAI_ALBUM_WAS_OPEN__ = false;
    openAlbum();
  }

  const disposers: Array<() => void> = [];
  disposers.push(registerAlbumStApiConsumer());
  let disposed = false;

  const api = {
    apiVersion: 1,
    version: VERSION,
    build: BUILD_HASH,
    open: (opts?: { character?: string; view?: 'album' | 'scroll' | 'voice' }) => openAlbum(opts),
    openScroll: (floor?: number) => openScroll(floor),
    openVoice: () => openVoice(),
    close: closeAlbum,
    toggle: toggleAlbum,
    settings: () => {
      openAlbum();
      ui.settingsOpen = true;
    },
    setScrollSkin: (skin: 'grid' | 'list' | 'picacg' | 'pixiv') => {
      settings.scrollSkin =
        skin === 'list' || skin === 'pixiv' ? 'list' : 'grid';
    },
    /** 画卷阅读方式：单页翻页 / 条漫上下滑动。 */
    setReaderMode: (mode: 'flip' | 'strip') => {
      settings.readerMode = mode === 'strip' ? 'strip' : 'flip';
      return settings.readerMode;
    },
    refresh: () => refreshAlbum(true),
    checkUpdate: checkForUpdate,
    count: () => album.items.length,
    favorites: () => [...album.favorites],
    /** 只读快照：给外部脚本/测试确认画卷目录，不要直接改返回值。 */
    scrollWorks: () => {
      // 目录只在打开相册时才读盘；第三方先读到时这里顺手补一次（后台进行，不阻塞），
      // 下一次调用就能拿到数据。要一次性拿到就 await ensureScrollWorks()。
      if (!scroll.loaded && !scroll.loading) void ensureScrollsLoaded();
      return exportScrollWorks();
    },
    /**
     * 预热画卷目录，返回「是否已可用」。第三方在脚本启动时 await 一次，
     * 就不用再要求用户「先点开一次相册」。
     */
    ensureScrollWorks: () => ensureScrollsLoaded(),
    scrollLoaded: () => scroll.loaded,
    skins: () => allSkins(),
    registerSkin: (skin: Parameters<typeof registerSkin>[0]) => registerSkin(skin),
    unregisterSkin: (id: string) => unregisterSkin(id),
    /** 诊断文本：手机上开不了控制台，靠这个把现场信息带出来。 */
    diag: () =>
      buildDiagnostics({
        version: VERSION,
        build: BUILD_HASH,
        settingsSource,
        counts: { album: album.items.length, scroll: scroll.works.length, voice: voice.works.length },
        settings: { ...settings },
      }),
    dispose: () => dispose(),
  };

  (hostWindow as any).STBaiBaiAlbum = api;
  (hostWindow as any).__ST_BAI_BAI_ALBUM_OPEN__ = (opts?: { character?: string; view?: 'album' | 'scroll' | 'voice' }) =>
    openAlbum(opts);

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
    floorButtonsDispose?.();
    floorButtonsDispose = null;
    menuDispose?.();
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
    const el = hostDocument.getElementById(MENU_ID);
    if (!el) return;
    const wrap = el.closest('.extension_container');
    (wrap || el).remove();
  }

  function insertMenu(): boolean {
    const menu = hostDocument.getElementById('extensionsMenu');
    if (!menu) return false;
    if (hostDocument.getElementById(MENU_ID)) return true;
    // 必须照抄酒馆原生扩展入口的结构（extension_container > list-group-item），
    // 否则字号/行高会继承错层级，看起来比别的入口小一圈。
    const wrap = hostDocument.createElement('div');
    wrap.className = 'extension_container interactable';
    wrap.tabIndex = 0;
    wrap.innerHTML = `
      <a id="${MENU_ID}" class="list-group-item" href="#" title="相册">
        <i class="fa-solid fa-images extensionsMenuExtensionButton"></i>
        <span>相册</span>
      </a>
    `;
    const link = wrap.querySelector<HTMLAnchorElement>('a');
    link?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openAlbum();
      // 贴合原生行为：点完收起魔杖菜单
      try {
        const menuEl = hostDocument.getElementById('extensionsMenu');
        if (menuEl) menuEl.style.display = 'none';
      } catch {
        /* ignore */
      }
    });
    menu.appendChild(wrap);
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

  // LogManager 里改名后广播一次，画卷这边把作品的 chatId 原地换成新名字。
  // 不这么做的话，改名后作品详情还写着旧档名，点「打开」也找不到那个档。
  const onChatRenamed = (event: Event): void => {
    const detail = (event as CustomEvent<{ oldName?: string; newName?: string }>).detail;
    if (!detail?.oldName || !detail?.newName) return;
    const changed = renameWorkChatId(detail.oldName, detail.newName);
    if (changed) showToast(`画卷已同步：${changed} 本作品改绑到「${detail.newName}」`, 'success', 5000);
  };
  hostWindow.addEventListener('st-logmanager:chat-renamed', onChatRenamed);
  disposers.push(() => hostWindow.removeEventListener('st-logmanager:chat-renamed', onChatRenamed));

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

// IndexedDB 在某些 iframe/隐私模式里会一直不回调；界面不能因此永远不出现。
// 设置读取最多等 1.5s，超时先用默认值挂载，读到了再照常生效。
void Promise.race([
  loadSettings(),
  new Promise<void>((resolve) => setTimeout(resolve, 1500)),
]).then(async () => {
  settings.skin = ensureSkin(settings.skin);
  mount();
  // 留声作品库以前只在切到留声页时才读，所以停在相册时页签角标显示「0 片」，
  // 点进去一次才变对。启动就读，角标从第一帧起就是准的。
  void loadVoiceWorks();
  // 0.2.x 曾把缩略图与全库索引抄进 IndexedDB；现在只保留“原数据在哪读哪”，一次性清掉。
  if (!(await kvGet('migrated:noLocalCache'))) {
    await clearLegacyThumbs();
    await kvDel('album:index:v2');
    await kvDel('album:index:v3');
    await kvSet('migrated:noLocalCache', Date.now());
  }
});
