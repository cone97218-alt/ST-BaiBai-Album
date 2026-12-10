/** 真实热更新链路：本地只有 loader，bundle 从 GitHub/jsDelivr 拉取。 */
import { buildChat, installFetch } from './mock-api';

installFetch(window);

(window as any).SillyTavern = {
  getContext: () => ({
    chat: buildChat(),
    chatId: 'loader-chat',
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

const result = document.getElementById('result')!;
const lines: string[] = [];
function log(line: string): void {
  lines.push(line);
  result.textContent = lines.join('\n');
  console.log('[loader-test]', line);
}

await new Promise<void>((resolve, reject) => {
  const script = document.createElement('script');
  script.src = '/raw-loader.js';
  script.onload = () => resolve();
  script.onerror = () => reject(new Error('loader load failed'));
  document.head.appendChild(script);
});

log('✓ loader 已执行');

// 首次没有缓存：等 loader 从远端拉取并执行 bundle。
const started = Date.now();
await new Promise<void>((resolve) => {
  const timer = setInterval(() => {
    if ((window as any).STBaiBaiAlbum) {
      clearInterval(timer);
      resolve();
    } else if (Date.now() - started > 25000) {
      clearInterval(timer);
      resolve();
    }
  }, 300);
});

const api = (window as any).STBaiBaiAlbum;
log(`${api ? '✓' : '✗'} 远端 bundle 执行 ${api ? `v${api.version} / ${api.build}` : '超时'}`);
log(`${document.getElementById('bba-menu-entry') ? '✓' : '✗'} 菜单入口`);

api?.open();
await new Promise((r) => setTimeout(r, 2200));
log(`${document.querySelectorAll('.bba-tile').length > 0 ? '✓' : '✗'} 卡片渲染 ${document.querySelectorAll('.bba-tile').length} 张`);

(window as any).__TEST__ = { api: Boolean(api), build: api?.build, menu: Boolean(document.getElementById('bba-menu-entry')) };
