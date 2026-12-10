/**
 * ST 集成自测页：伪造最小可用的 SillyTavern 上下文与 /api/images 服务，
 * 然后加载构建产物 dist/st-baibai-album.js，验证菜单注入、取图、当前聊天提示词与窗口 API。
 */
import { buildChat, installFetch } from './mock-api';

installFetch(window);

(window as any).SillyTavern = {
  getContext: () => ({
    chat: (() => { const chat = buildChat(new URLSearchParams(location.search).get('slow') === '1'); if (new URLSearchParams(location.search).get('noprompt') === '1') { for (const m of chat) { const store = m?.extra?.bbiImage; if (!store) continue; for (const b of Object.values(store)) for (const list of Object.values(b as any)) for (const e of list as any[]) delete e.prompt; } } return chat; })(),
    chatId: 'mock-chat',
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
const checks: string[] = [];

function check(name: string, ok: boolean, detail = ''): void {
  checks.push(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
  result.textContent = checks.join('\n');
}

await new Promise<void>((resolve, reject) => {
  const script = document.createElement('script');
  script.src = '/raw-bundle.js';
  script.onload = () => resolve();
  script.onerror = () => reject(new Error('bundle load failed'));
  document.head.appendChild(script);
});

await new Promise((r) => setTimeout(r, 1200));

const api = (window as any).STBaiBaiAlbum;
check('window.STBaiBaiAlbum 存在', Boolean(api), api ? `v${api.version}` : '');
check('菜单入口已注入', Boolean(document.getElementById('bba-menu-entry')));
check('样式已注入', Boolean(document.getElementById('st-baibai-album-style')));

api?.open();
await new Promise((r) => setTimeout(r, 1800));

const tiles = document.querySelectorAll('.bba-tile');
check('图片卡片渲染', tiles.length > 0, `${tiles.length} 张`);
const hero = document.querySelector('.bba-hero-title');
check('最近生成 Hero', Boolean(hero), hero?.textContent?.trim() || '');
check('角色筛选条', document.querySelectorAll('.bba-char').length > 1, `${document.querySelectorAll('.bba-char').length} 个`);

(window as any).__TEST__ = { api, tiles: tiles.length, checks };
console.log('[st-mock]', checks.join(' | '));
