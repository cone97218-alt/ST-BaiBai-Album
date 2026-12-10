/**
 * ST 集成自测页：伪造最小可用的 SillyTavern 上下文与 /api/images 服务，
 * 然后加载构建产物 dist/st-baibai-album.js，验证菜单注入、取图、当前聊天提示词与窗口 API。
 */
import { buildChat, installFetch } from './mock-api';

installFetch(window);

// 给画卷楼层按钮一个最小可注入的聊天 DOM：AI 剧情楼 + extraMesButtons。
const fakeChat = document.getElementById('fake-chat')!;
fakeChat.id = 'chat';
fakeChat.innerHTML = Array.from({ length: 6 }, (_, index) => `
  <div class="mes" mesid="${index}">
    <div class="mes_text">第 ${index + 1} 楼</div>
    <div class="extraMesButtons"></div>
  </div>
`).join('');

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

window.addEventListener('error', (event) => {
  checks.push(`✗ 运行时错误 — ${event.message}`);
  result.textContent = checks.join('\n');
});
window.addEventListener('unhandledrejection', (event) => {
  checks.push(`✗ Promise 错误 — ${String(event.reason)}`);
  result.textContent = checks.join('\n');
});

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

await new Promise((r) => setTimeout(r, 4000));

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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T extends Element>(selector: string, timeout = 6000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const found = document.querySelector<T>(selector);
    if (found) return found;
    await wait(100);
  }
  return null;
}

const stage = new URLSearchParams(location.search).get('stage');
const listMode = ['pixiv', 'list'].includes(new URLSearchParams(location.search).get('skin') || '');
if (listMode) api?.setScrollSkin?.('list');
api?.open();
await waitFor('.bba-logo');
(document.querySelector<HTMLButtonElement>('.bba-logo'))?.click();
check('左上角图标打开视图菜单', Boolean(await waitFor('.bba-view-menu')));
const viewItems = document.querySelectorAll<HTMLButtonElement>('.bba-view-item');
viewItems[1]?.click();
await waitFor('.bba-scroll-view');
await waitFor('.bba-scroll-empty, .bba-work-grid');
check('画卷视图渲染', Boolean(document.querySelector('.bba-scroll-view')));
check('画卷空状态/书架可见', Boolean(document.querySelector('.bba-scroll-empty, .bba-work-grid')));
check('楼层画卷按钮注入', Boolean(document.querySelector('.bba-scroll-action')));
if (listMode) {
  check(
    '列表模式仍走系列→作品→话',
    !document.querySelector('.bba-pixiv-feed') &&
      Boolean(document.querySelector('.bba-scroll-view')?.classList.contains('is-list')),
  );
}

if (stage === 'load') {
  check('画卷数据持久化', Boolean(await waitFor('.bba-work-card')));
} else {
// 新建 → 保存 → 楼层按钮 → 生成 → 阅读
(await waitFor<HTMLButtonElement>('.bba-scroll-empty-actions .bba-scroll-primary, .bba-scroll-primary.is-large'))?.click();
check('新建画卷编辑器打开', Boolean(await waitFor('.bba-editor-panel')));
check(
  '编辑器下拉使用脚本自绘',
  document.querySelectorAll('.bba-editor-panel select').length === 0 &&
    document.querySelectorAll('.bba-editor-panel .bba-select-trigger').length >= 3,
);
(document.querySelector<HTMLButtonElement>('.bba-cover-pick'))?.click();
await waitFor('.bba-cover-sheet');
const coverButtons = document.querySelectorAll('.bba-cover-grid button');
check('封面只列本角色本聊天', coverButtons.length === 6, `${coverButtons.length} 张`);
(document.querySelector<HTMLButtonElement>('.bba-cover-sheet .bba-editor-x'))?.click();
await wait(200);
const titleInput = document.querySelector<HTMLInputElement>('.bba-editor-panel input[type="text"]');
if (titleInput) {
  titleInput.value = '测试画卷';
  titleInput.dispatchEvent(new Event('input', { bubbles: true }));
}
(await waitFor<HTMLButtonElement>('.bba-editor-foot .bba-mini-btn.is-primary'))?.click();
check('画卷已创建并进入详情', Boolean(await waitFor('.bba-detail-hero')));

(await waitFor<HTMLButtonElement>('.bba-scroll-action'))?.click();
check('楼层画卷确认面板', Boolean(await waitFor('.bba-floor-card')));
(await waitFor<HTMLButtonElement>('.bba-floor-actions .bba-floor-primary'))?.click();
check(
  '生成后详情有话',
  Boolean(await waitFor('.bba-chapter', 8000)),
);
check('详情页不再出现书柜工具', !document.querySelector('.bba-scroll-tools'));
[...document.querySelectorAll<HTMLButtonElement>('.bba-chapter-actions button')]
  .find((button) => button.textContent?.includes('改名'))
  ?.click();
check('改名使用脚本弹窗', Boolean(await waitFor('.bba-dialog')));
(document.querySelector<HTMLButtonElement>('.bba-dialog .is-quiet'))?.click();
await wait(150);
[...document.querySelectorAll<HTMLButtonElement>('.bba-chapter-actions button')]
  .find((button) => button.textContent?.includes('重画'))
  ?.click();
check('重画弹窗打开', Boolean(await waitFor('.bba-redraw')));
check('重画区分两种方式', document.querySelectorAll('.bba-redraw-mode').length === 2);
check(
  '画师选择器不是浏览器原生下拉',
  Boolean(document.querySelector('.bba-redraw .bba-select-trigger')) && !document.querySelector('.bba-redraw select'),
);
(document.querySelector<HTMLButtonElement>('.bba-redraw .bba-select-trigger'))?.click();
check('画师选择器使用脚本弹层', Boolean(await waitFor('.bba-redraw .bba-select-pop')));
(document.querySelector<HTMLButtonElement>('.bba-redraw .bba-select-trigger'))?.click();
(await waitFor<HTMLButtonElement>('.bba-redraw-actions .bba-redraw-btn:not(.is-quiet)'))?.click();
await wait(80);
check('开始重画后弹窗自动关闭', !document.querySelector('.bba-redraw'));
const versionTrigger = await waitFor<HTMLButtonElement>('.bba-version-trigger', 9000);
check(
  '换画师后出现版本下拉',
  Boolean(versionTrigger) && versionTrigger!.textContent?.includes('换画师'),
  versionTrigger?.textContent?.trim() || '',
);
versionTrigger!.click();
await waitFor('.bba-version-pop');
let versionOptions = [...document.querySelectorAll<HTMLButtonElement>('.bba-version-option')];
check(
  '版本弹层是脚本样式且有原版/换画师',
  versionOptions.length === 2 &&
    versionOptions[0]?.textContent?.includes('原版') &&
    versionOptions[1]?.textContent?.includes('换画师'),
);
versionOptions[0]?.click();
await wait(120);
check(
  '可切回原版',
  document.querySelector<HTMLButtonElement>('.bba-version-trigger')?.textContent?.includes('原版') || false,
);

[...document.querySelectorAll<HTMLButtonElement>('.bba-chapter-actions button')]
  .find((button) => button.textContent?.includes('重画'))
  ?.click();
await waitFor('.bba-redraw');
document.querySelector<HTMLButtonElement>('.bba-redraw-mode:nth-child(2)')?.click();
await wait(80);
(await waitFor<HTMLButtonElement>('.bba-redraw-actions .bba-redraw-btn:not(.is-quiet)'))?.click();
const deadline = Date.now() + 9000;
while (Date.now() < deadline) {
  const text = document.querySelector<HTMLButtonElement>('.bba-version-trigger')?.textContent || '';
  if (text.includes('重写') && !document.querySelector('.bba-gen-banner')) break;
  await wait(120);
}
document.querySelector<HTMLButtonElement>('.bba-version-trigger')?.click();
await waitFor('.bba-version-pop');
versionOptions = [...document.querySelectorAll<HTMLButtonElement>('.bba-version-option')];
check('重写提示词后版本下拉有 3 项', versionOptions.length >= 3, `${versionOptions.length} 项`);
document.querySelector<HTMLButtonElement>('.bba-version-trigger')?.click();
await wait(100);

const chapterSelector = '.bba-chapter';
const countBeforeVersionDelete = document.querySelectorAll(chapterSelector).length;
document.querySelector<HTMLButtonElement>(`${chapterSelector} .is-danger`)?.click();
check('删除版本有范围选择', Boolean(await waitFor('.bba-del')));
document.querySelector<HTMLButtonElement>('.bba-del-choice:not(.is-danger)')?.click();
await wait(300);
document.querySelector<HTMLButtonElement>('.bba-version-trigger')?.click();
await waitFor('.bba-version-pop');
const optionsAfterVersionDelete = document.querySelectorAll('.bba-version-option').length;
document.querySelector<HTMLButtonElement>('.bba-version-trigger')?.click();
check(
  '删除当前版本后其它版本保留',
  optionsAfterVersionDelete === 2 &&
    document.querySelectorAll(chapterSelector).length === countBeforeVersionDelete,
  `剩 ${optionsAfterVersionDelete} 项`,
);

const beforeRecovery = document.querySelectorAll(chapterSelector).length;
[...document.querySelectorAll<HTMLButtonElement>('.bba-detail-actions button')]
  .find((button) => button.textContent?.includes('找回图片'))
  ?.click();
check('找回图片有确认弹窗', Boolean(await waitFor('.bba-dialog')));
(document.querySelector<HTMLButtonElement>('.bba-dialog .is-primary'))?.click();
const recoveryDeadline = Date.now() + 6000;
while (Date.now() < recoveryDeadline) {
  if (document.querySelectorAll(chapterSelector).length > beforeRecovery) break;
  await wait(120);
}
check(
  '找回图片加入画卷',
  document.querySelectorAll(chapterSelector).length > beforeRecovery &&
    [...document.querySelectorAll(chapterSelector)].some((node) => node.textContent?.includes('找回的图片')),
  `${beforeRecovery} → ${document.querySelectorAll(chapterSelector).length} 话`,
);

const recoveredCard = [...document.querySelectorAll(chapterSelector)].find((node) =>
  node.textContent?.includes('找回的图片'),
);
recoveredCard?.querySelector<HTMLButtonElement>('.is-danger')?.click();
check('删除找回的话有删除范围弹窗', Boolean(await waitFor('.bba-del')));
(document.querySelector<HTMLButtonElement>('.bba-del-choice.is-danger'))?.click();
await wait(250);
const afterDelete = document.querySelectorAll(chapterSelector).length;
[...document.querySelectorAll<HTMLButtonElement>('.bba-detail-actions button')]
  .find((button) => button.textContent?.includes('找回图片'))
  ?.click();
check('再次找回仍有确认', Boolean(await waitFor('.bba-dialog')));
(document.querySelector<HTMLButtonElement>('.bba-dialog .is-primary'))?.click();
await wait(800);
check(
  '删掉的话不会被再次找回',
  document.querySelectorAll(chapterSelector).length === afterDelete &&
    ![...document.querySelectorAll(chapterSelector)].some((node) => node.textContent?.includes('找回的图片')),
  `${afterDelete} 话保持不变`,
);

if (stage === 'shelf') {
  (await waitFor<HTMLButtonElement>('.bba-scroll-icon-btn'))?.click();
  await wait(300);
} else if (stage !== 'detail') {
  (await waitFor<HTMLButtonElement>('.bba-page-thumb'))?.click();
  check('阅读器打开并有图', Boolean(await waitFor('.bba-reader-page')));
}
}

// 楼层按钮只弹确认框，不打开画卷全屏
api?.close();
await wait(700);
(document.querySelector<HTMLButtonElement>('.bba-scroll-action'))?.click();
check(
  '楼层确认框不打开全屏',
  Boolean(await waitFor('.bba-floor-card')) && !document.querySelector('.bba-panel:not(.bba-panel-leave-active)'),
);
check('已画楼层出现重复提示', Boolean(document.querySelector('.bba-floor-dupe')));
const floorActionButtons = [...document.querySelectorAll<HTMLButtonElement>('.bba-floor-dupe-actions button')];
check(
  '重复楼层只给换画师/重写提示词',
  floorActionButtons.length === 2 &&
    floorActionButtons[0]?.textContent?.includes('换画师') &&
    floorActionButtons[1]?.textContent?.includes('重写提示词'),
);
check('已画楼层不再提供新增一话', !document.querySelector('.bba-floor-actions .bba-floor-primary')?.textContent?.includes('再画'));
floorActionButtons[1]?.click();
check(
  '重新生成可跳到重画',
  Boolean(await waitFor('.bba-panel')) && Boolean(await waitFor('.bba-redraw')),
);
check(
  '跳转后默认选中重写提示词',
  document.querySelector('.bba-redraw-mode.is-on')?.textContent?.includes('重写提示词') || false,
);

(window as any).__TEST__ = { api, tiles: tiles.length, checks };
console.log('[st-mock]', checks.join(' | '));
