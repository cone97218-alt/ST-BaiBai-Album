/**
 * ST 集成自测页：伪造最小可用的 SillyTavern 上下文与 /api/images 服务，
 * 然后加载构建产物 dist/st-baibai-album.js，验证菜单注入、取图、当前聊天提示词与窗口 API。
 */
import { buildPageLineMap, extractPageTexts, parseDialogueText } from '../src/core/dialogue';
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

// 对白格式契约：解析、Text 提取、页 ↔ 句匹配（不依赖构建产物）。
const dialogueSample =
  '“你终于来了。”<tts>林夏|低语|You finally came.</tts>\n雨水敲在车窗上。\n“嗯。”<tts>我|平静|嗯。</tts>';
const dialogue = parseDialogueText(dialogueSample);
check(
  '对白解析：角色/情绪/原文/译文',
  dialogue.lines.some(
    (line) =>
      line.role === '林夏' &&
      line.emotion === '低语' &&
      line.text === 'You finally came.' &&
      line.translation === '你终于来了。',
  ),
  `${dialogue.lines.length} 行`,
);
check(
  '对白解析：旁白保留',
  dialogue.lines.some((line) => line.narration && line.text.includes('雨水敲在车窗上')),
);
const pageTexts = extractPageTexts('..., Text: 你终于来了。\n\nText: 嗯。');
check('页面 Text 提取', pageTexts.length === 2, pageTexts.join(' / '));
const pageMap = buildPageLineMap([['你终于来了。'], ['嗯。'], []], dialogue.lines);
check(
  '页 ↔ 台词匹配',
  pageMap[0]?.[0] === 0 && pageMap[1]?.[0] === 2 && pageMap[2]?.length === 0,
  JSON.stringify(pageMap),
);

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
// 首次进相册要等 IndexedDB 和 /api/images 都回来，固定 1.8s 在慢机器上不够。
for (let i = 0; i < 60 && !document.querySelector('.bba-tile'); i += 1) {
  await new Promise((r) => setTimeout(r, 100));
}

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
check(
  '画卷内页不重复顶栏标题',
  !document.querySelector('.bba-scroll-head h1'),
);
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
    document.querySelectorAll('.bba-editor-panel .bba-select-trigger').length >= 2,
);
const editorTriggers = [...document.querySelectorAll<HTMLButtonElement>('.bba-editor-panel .bba-select-trigger')];
editorTriggers[2]?.click();
await waitFor('.bba-select-pop');
const sizeOptionLabels = [...document.querySelectorAll('.bba-editor-panel .bba-select-option')].map(
  (node) => node.textContent || '',
);
check(
  '画幅可切换且包含 704×1408',
  sizeOptionLabels.length >= 5 && sizeOptionLabels.some((label) => label.includes('704×1408')),
  `${sizeOptionLabels.length} 项`,
);
editorTriggers[2]?.click();
await wait(120);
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
check(
  '详情页用作品列表返回',
  document.querySelector('.bba-scroll-crumb')?.textContent?.trim() === '作品列表',
);

(await waitFor<HTMLButtonElement>('.bba-scroll-action'))?.click();
check('楼层画卷确认面板', Boolean(await waitFor('.bba-floor-card')));
// 故意让第 2 页失败：验证“提示词成功就算成功、已画页不丢、能续画”。
(window as any).__failRecipePage = 2;
(await waitFor<HTMLButtonElement>('.bba-floor-actions .bba-floor-primary'))?.click();
check(
  '生成后详情有话',
  Boolean(await waitFor('.bba-chapter', 8000)),
);
const waitGeneration = async (): Promise<void> => {
  // 先等 banner 出现，避免刚点下就误判“已经画完”。
  const startDeadline = Date.now() + 3000;
  while (Date.now() < startDeadline && !document.querySelector('.bba-gen-banner')) {
    await wait(50);
  }
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (!document.querySelector('.bba-gen-banner')) break;
    await wait(150);
  }
  await wait(500);
};
await waitGeneration();
const firstRequest = (window as any).__lastRecipeRequest;
const failedPages = document.querySelectorAll('.bba-page-thumb').length;
check(
  '中途失败保留已画页',
  failedPages === 1 && Boolean(document.body.textContent?.includes('未完成')),
  `${failedPages} 页`,
);
check(
  '失败时计划与第 1 页已存',
  (window as any).__planCalls === 1 && (window as any).__pageCalls === 1,
  `plan ${(window as any).__planCalls} / page ${(window as any).__pageCalls}`,
);

(window as any).__failRecipePage = 0;
[...document.querySelectorAll<HTMLButtonElement>('.bba-chapter-actions button')]
  .find((button) => button.textContent?.includes('继续画'))
  ?.click();
await waitGeneration();
const resumedPages = document.querySelectorAll('.bba-page-thumb').length;
check(
  '续画补齐剩余页',
  resumedPages === 2 &&
    ![...document.querySelectorAll<HTMLButtonElement>('.bba-chapter-actions button')].some((button) =>
      button.textContent?.includes('继续画'),
    ),
  `${resumedPages} 页`,
);
const resumeRequest = (window as any).__lastRecipeRequest;
check(
  '续画跳过 LLM 并从第 2 页开始',
  resumeRequest?.plan?.pages?.length === 2 && resumeRequest?.startIndex === 1,
  `plan ${resumeRequest?.plan?.pages?.length} / start ${resumeRequest?.startIndex}`,
);
const recipeRequest = firstRequest;
check(
  '画卷请求固定 704×1408',
  recipeRequest?.width === 704 && recipeRequest?.height === 1408,
  `${recipeRequest?.width}×${recipeRequest?.height}`,
);
check(
  '逐页生成回调',
  (window as any).__planCalls === 2 && (window as any).__pageCalls === 2,
  `plan ${(window as any).__planCalls} / page ${(window as any).__pageCalls}`,
);
check(
  '逐页回调无异常',
  !(window as any).__callbackError,
  String((window as any).__callbackError || '').split('\n').slice(0, 2).join(' '),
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
const regenRequest = (window as any).__lastRegenerateRequest;
check(
  '重画沿用 704×1408',
  regenRequest?.width === 704 && regenRequest?.height === 1408,
  `${regenRequest?.width}×${regenRequest?.height}`,
);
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
  check('书架显示新章节角标', Boolean(document.querySelector('.bba-work-new')));
} else if (stage !== 'detail') {
  (document.querySelector<HTMLButtonElement>('.bba-detail-actions .bba-scroll-chip.is-danger'))?.click();
  check('删除画卷有范围选择', Boolean(await waitFor('.bba-work-del')));
  check(
    '可只删目录或连图删除',
    document.querySelectorAll('.bba-work-del-choice').length === 2,
  );
  (document.querySelector<HTMLButtonElement>('.bba-work-del-x'))?.click();
  await wait(150);

  // 阅读方式会存进设置，先按翻页起步，后面的条漫用例再自己切。
  api.setReaderMode?.('flip');
  (await waitFor<HTMLButtonElement>('.bba-page-thumb'))?.click();
  check('阅读器打开并有图', Boolean(await waitFor('.bba-reader-page.is-top')));
  check(
    '阅读器有保存这一页',
    Boolean(document.querySelector('.bba-reader-actions [aria-label="保存这一页"]')),
  );
  const readerImg = document.querySelector<HTMLElement>('.bba-reader-page.is-top');
  const readerRect = readerImg?.getBoundingClientRect();
  check(
    '阅读器图片铺满高度',
    Boolean(readerRect && readerRect.height >= window.innerHeight - 8),
    `${Math.round(readerRect?.height || 0)} / ${window.innerHeight}`,
  );
  const readerStage = document.querySelector<HTMLElement>('.bba-reader-stage');
  const stageRect = readerStage?.getBoundingClientRect();
  const counterText = document.querySelector('.bba-reader-title small')?.textContent || '';
  const readerTotal = Number(/(\d+)\s*\/\s*(\d+)/.exec(counterText)?.[2] || '0');
  if (readerStage && stageRect && readerTotal > 1) {
    const beforeCounter = counterText;
    const tapAt = (ratio: number) => {
      const options = {
        bubbles: true,
        pointerId: 1,
        button: 0,
        clientX: stageRect.left + stageRect.width * ratio,
        clientY: stageRect.top + stageRect.height / 2,
      } as PointerEventInit;
      readerStage.dispatchEvent(new PointerEvent('pointerdown', options));
      readerStage.dispatchEvent(new PointerEvent('pointerup', options));
    };
    tapAt(0.85);
    await wait(400);
    const afterCounter = document.querySelector('.bba-reader-title small')?.textContent || '';
    check('点左右两侧可翻页', afterCounter !== beforeCounter, `${beforeCounter} → ${afterCounter}`);
    tapAt(0.15);
    await wait(300);
    check(
      '点左侧可翻回上一页',
      (document.querySelector('.bba-reader-title small')?.textContent || '') === beforeCounter,
    );
    tapAt(0.5);
    await wait(200);
    check('点中间隐藏工具栏', Boolean(document.querySelector('.bba-reader-head.is-hidden')));
    tapAt(0.5);
    await wait(200);
    tapAt(0.85);
    await wait(350);
  }
  (document.querySelector<HTMLButtonElement>('.bba-reader-actions .bba-reader-btn:last-child'))?.click();
  await wait(250);
  (await waitFor<HTMLButtonElement>('.bba-page-more'))?.click();
  check(
    '阅读记忆回到上次页码',
    Boolean(await waitFor('.bba-reader')) &&
      Boolean(document.querySelector('.bba-reader-title small')?.textContent?.includes('2 / 2')),
    document.querySelector('.bba-reader-title small')?.textContent || '',
  );
  // 条漫：同一批页铺成一列上下滑动，不再一次一页
  const modeBtn = document.querySelector<HTMLButtonElement>('.bba-reader-actions .bba-reader-btn');
  modeBtn?.click();
  await wait(320);
  const stripItems = document.querySelectorAll('.bba-strip-item');
  check(
    '条漫模式渲染为上下长条',
    Boolean(document.querySelector('.bba-reader-strip')) &&
      stripItems.length === readerTotal &&
      !document.querySelector('.bba-reader-nav'),
    `${stripItems.length} / ${readerTotal} 页`,
  );
  const stripBox = document.querySelector<HTMLElement>('.bba-reader-strip');
  if (stripBox) {
    check(
      '条漫留白按设置注入',
      /^\d+px$/.test(stripBox.style.getPropertyValue('--bba-strip-gap')),
      stripBox.style.getPropertyValue('--bba-strip-gap') || '（空）',
    );
    stripBox.scrollTop = stripBox.scrollHeight;
    stripBox.dispatchEvent(new Event('scroll'));
    await wait(320);
    const stripCounter = document.querySelector('.bba-reader-title small')?.textContent || '';
    check(
      '条漫滚到底页码跟着走',
      stripCounter.startsWith(`${stripItems.length} /`),
      stripCounter,
    );
    const firstPage = document.querySelector<HTMLElement>('.bba-strip-item');
    const doubleTap = () => {
      firstPage?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      firstPage?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    doubleTap();
    await wait(120);
    check('双击放大一页', Boolean(document.querySelector('.bba-strip-item.is-zoomed')));
    doubleTap();
    await wait(120);
    check('再双击还原', !document.querySelector('.bba-strip-item.is-zoomed'));
  }
  modeBtn?.click();
  await wait(260);
  check(
    '可切回单页翻页',
    Boolean(document.querySelector('.bba-reader-stage')) && !document.querySelector('.bba-reader-strip'),
  );
  (document.querySelector<HTMLButtonElement>('.bba-reader-actions .bba-reader-btn:last-child'))?.click();
  await wait(250);
}

(document.querySelector<HTMLButtonElement>('.bba-head-actions [aria-label="备份与恢复"]'))?.click();
check('备份与恢复面板打开', Boolean(await waitFor('.bba-backup')));
check(
  '备份面板提供导出与导入',
  Boolean(document.querySelector('.bba-backup-block .bba-backup-btn')) &&
    document.querySelectorAll('.bba-backup-block').length === 2,
);
// 用当前真实目录造一份备份，再走一遍“选文件 → 解析 → 覆盖导入”，不依赖下载落盘。
// （导出按钮只验证存在；headless 里真正点下载会卡住浏览器，所以不点。）
const backupPayload = {
  app: 'ST-BaiBai-Album',
  kind: 'album-backup',
  version: 1,
  exportedAt: new Date().toISOString(),
  appVersion: '0.8.0',
  works: api.scrollWorks?.() || [],
  favorites: [],
};
const backupFile = new File([JSON.stringify(backupPayload)], 'mock-backup.json', {
  type: 'application/json',
});
const transfer = new DataTransfer();
transfer.items.add(backupFile);
const fileInput = document.querySelector<HTMLInputElement>('.bba-backup-file');
if (fileInput) {
  fileInput.files = transfer.files;
  fileInput.dispatchEvent(new Event('change', { bubbles: true }));
}
check('备份文件可解析', Boolean(await waitFor('.bba-backup-preview')));
(document.querySelector<HTMLButtonElement>('.bba-backup-mode.is-danger'))?.click();
await wait(80);
(document.querySelector<HTMLButtonElement>('.bba-backup-preview .bba-backup-btn.is-primary'))?.click();
await wait(900);
check(
  '覆盖导入后画卷仍在',
  (api.scrollWorks?.()?.length || 0) > 0 &&
    Boolean(await waitFor('.bba-work-grid, .bba-detail-hero')),
);
(document.querySelector<HTMLButtonElement>('.bba-backup-x'))?.click();
await wait(200);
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
