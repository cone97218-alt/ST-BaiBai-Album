/**
 * 模拟「酒馆助手脚本 iframe」：父页面持有 ST 上下文与菜单，
 * 真正的 bundle 在子 iframe 里运行，验证跨 document 挂载 / 观察器 / 事件。
 */
import { buildChat, installFetch } from './mock-api';

installFetch(window);

(window as any).SillyTavern = {
  getContext: () => ({
    chat: buildChat(),
    chatId: 'iframe-chat',
    name2: '公路求生',
    characters: [{ name: '公路求生' }],
    characterId: 0,
    getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
    eventSource: { on() {}, removeListener() {} },
    eventTypes: {
      MESSAGE_RECEIVED: 'message_received',
      MESSAGE_SENT: 'message_sent',
      MESSAGE_EDITED: 'message_edited',
      MESSAGE_DELETED: 'message_deleted',
      CHAT_CHANGED: 'chat_changed',
    },
  }),
};

const menu = document.createElement('div');
menu.id = 'extensionsMenu';
menu.style.cssText = 'position:fixed;left:16px;bottom:16px;display:flex;gap:8px;background:#23242b;padding:8px;border-radius:12px;';
document.body.appendChild(menu);

const frame = document.createElement('iframe');
frame.src = '/frame.html';
frame.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;visibility:hidden;';
document.body.appendChild(frame);

window.addEventListener('st-baibai-album:ready', (e) => {
  console.log('[iframe-test] ready', (e as CustomEvent).detail);
  setTimeout(() => {
    const api = (window as any).STBaiBaiAlbum;
    api?.open();
    setTimeout(() => {
      const tiles = document.querySelectorAll('.bba-tile');
      (window as any).__TEST__ = {
        api: Boolean(api),
        menu: Boolean(document.getElementById('bba-menu-entry')),
        tiles: tiles.length,
        hero: document.querySelector('.bba-hero-title')?.textContent,
      };
      console.log('[iframe-test]', (window as any).__TEST__);
    }, 1800);
  }, 400);
});
