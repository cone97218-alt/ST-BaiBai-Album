import { currentChatId, getSTContext, hostDocument, hostWindow, notify } from './env';
import { closeAlbum, setJumping } from '@/ui/uiState';

/**
 * 相册在这里**不实现任何跳转**，只发送请求。
 *
 * - 跨聊天档 → `ST LogManager`（和用户在其面板里点卡片完全同一条流程）
 * - 跳楼层   → `ST-Catalog`（和用户点目录里的楼层完全同一条流程）
 *
 * 两个脚本都是显式依赖：没装就明确提示，不在相册里另造一套降级实现。
 * 这样跳转行为只有一份，出问题也只需要看一个地方。
 *
 * 但「只发请求」不等于「闭眼信返回值」：这里额外做三件事，都是踩过的坑——
 *  1. 切档期间把相册自己藏起来。相册 z-index 100000，LogManager 的切档卡片只有 30000，
 *     面板开着的时候卡片整块被压在下面，用户看不到任何“正在切”的反馈。
 *  2. 档名统一按 LogManager 的规则归一（去 .jsonl / 去空格）再比较。相册存的是作品绑定的
 *     原始档名，带后缀时相册会以为“要跨档”而 LogManager 认为“已经在这一档”，
 *     于是它直接返回 true、不弹卡片也不切档。
 *  3. 切完档立刻跳楼层会跳到上一档还没被替换掉的 DOM 上，所以先等 #chat 稳定再发楼层请求。
 */

interface LogManagerApi {
  jumpToChat: (chatId: string, opts?: Record<string, unknown>) => Promise<boolean>;
  /** 更轻的切档入口（不带动画卡片），给 jumpToChat 没落地时兜底。 */
  openChat?: (chatId: string, opts?: Record<string, unknown>) => Promise<boolean>;
  /** 实时当前档名（LogManager 读的是酒馆活上下文，不是它自己的面板缓存）。 */
  currentChat?: () => string;
}

interface CatalogApi {
  jumpTo: (mesId: number, opts?: Record<string, unknown>) => boolean | Promise<boolean>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 和 LogManager 的 normalizeChatId 保持同一套规则，否则两边对“是不是同一个档”的判断会打架。 */
function normChat(id: unknown): string {
  return String(id ?? '').trim().replace(/\.jsonl$/i, '');
}

function logManager(): LogManagerApi | null {
  const api = (hostWindow as any).STLogManager;
  return api && typeof api.jumpToChat === 'function' ? api : null;
}

function catalog(): CatalogApi | null {
  const api = (hostWindow as any).STCatalog;
  return api && typeof api.jumpTo === 'function' ? api : null;
}

/** 当前真实档名：优先问 LogManager（活上下文），退回酒馆自己的 ctx。 */
function liveChatId(): string {
  try {
    const fromLm = (hostWindow as any).STLogManager?.currentChat?.();
    if (typeof fromLm === 'string' && fromLm) return normChat(fromLm);
  } catch {
    /* ignore */
  }
  return normChat(currentChatId());
}

function missing(): void {
  const lm = logManager();
  const stc = catalog();
  if (!lm) notify('warning', '需要先启用 ST LogManager（它负责切换聊天档）');
  else if (!stc) notify('warning', '需要先启用 ST-Catalog（它负责跳楼层）');
}

/**
 * 等这一档真的画进 #chat 再动手。
 * 只等档名是不够的：chatId 在 printMessages 之前就变了，这时候跳楼层会滚在上一档的
 * 消息上（表现为“跳了但没跳对”）。这里等消息条数连续两次采样不变才算稳定。
 */
async function waitForChatRendered(target: string, timeout = 6000): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && liveChatId() !== target) await sleep(60);
  if (liveChatId() !== target) return false;

  const ctx = getSTContext();
  const total = Array.isArray(ctx?.chat) ? ctx.chat.length : 0;
  if (total === 0) return true; // 空档没有可渲染的内容

  let last = -1;
  let stable = 0;
  while (Date.now() < deadline) {
    const count = hostDocument.querySelectorAll('#chat .mes').length;
    if (count > 0 && count === last) {
      if (++stable >= 2) return true;
    } else {
      stable = 0;
    }
    last = count;
    await sleep(90);
  }
  return false; // 超时也继续跳：让 ST-Catalog 自己去试，比直接放弃好
}

/**
 * 把楼层请求发出去。ST-Catalog 的 jumpTo 只在「#chat 里一个楼层都没渲染出来」时才返回 false，
 * 而那正是切档后还没画完的瞬间 —— 所以值得再试，但只在画面还在变的时候试：
 * 它每次失败都会自己弹一条「无法定位目标楼层」，页面没变化还硬重试只会刷屏。
 */
async function jumpFloor(stc: CatalogApi, floor: number): Promise<boolean> {
  let prevCount = -1;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const count = hostDocument.querySelectorAll('#chat .mes').length;
    if (attempt > 0 && count === prevCount) break;
    prevCount = count;
    try {
      const handled = await stc.jumpTo(floor);
      if (handled !== false) return true;
    } catch (error) {
      console.warn('[柏宝绘相册] 跳楼层失败', error);
      break;
    }
    if (attempt < 2) await sleep(180 + attempt * 220);
  }
  return false;
}

/** 跳到某楼层：相册先收起来，再把请求发给 ST-Catalog。 */
export async function jumpToFloor(floor: number | null | undefined): Promise<boolean> {
  const stc = catalog();
  if (!stc || floor == null) {
    missing();
    return false;
  }
  closeAlbum();
  // 失败提示交给调用方（大图那边有自己的「这张图不在当前聊天里」），不重复弹
  return jumpFloor(stc, floor);
}

/**
 * 打开某聊天档并跳到指定楼层。两次请求：先 LogManager 切档，再 ST-Catalog 跳楼层。
 * 两者都走各自的完整流程（遮罩动画、落地校验、未加载楼层的预取），相册不插手。
 */
export async function openChatAtFloor(
  chatId: string,
  floor: number | null | undefined,
  opts: Record<string, unknown> = {},
): Promise<boolean> {
  const lm = logManager();
  const target = normChat(chatId);
  // 'local' / 空串 = 这本作品没绑聊天档（早期作品或本地档）。它没有可切的档，
  // 就当成“在当前档里跳楼层”，不要拿去问 LogManager 要一个叫 local 的聊天。
  const bound = Boolean(target) && target !== 'local';
  const needSwitch = bound && liveChatId() !== target;
  const stc = catalog();

  // 只有真的要换档才需要 LogManager；只在当前档里跳楼层时它缺席不影响。
  if (needSwitch && !lm) {
    notify('warning', '需要先启用 ST LogManager（它负责切换聊天档）');
    return false;
  }
  if (floor != null && !stc) {
    notify('warning', '需要先启用 ST-Catalog（它负责跳楼层）');
    return false;
  }

  if (needSwitch && lm) {
    // 相册先让开：不关面板（切失败还能原地回来），只把它从视觉上收掉，
    // 否则 LogManager 那张 30000 的卡片会被 100000 的相册面板整块盖住。
    setJumping(true);
    const landed = (): boolean => liveChatId() === target;
    // LogManager 的返回值只当“它自己觉得成没成”，最终以酒馆的实时档名为准：
    // 它判断“是不是已经在目标档”时读的是面板缓存（sessionCtx），用户手动切过档之后
    // 那份缓存是旧的，它会直接返回 true 却什么都没做；反过来它也可能在真跳成功之后
    // 因为看门狗/接口缺失返回 undefined。所以这里不看返回值的真假，只看落在哪儿。
    let accepted = false;
    try {
      accepted = Boolean(await lm.jumpToChat(chatId, opts));
    } catch (error) {
      console.warn('[柏宝绘相册] LogManager 切档报错', error);
    }
    if (!landed() && typeof lm.openChat === 'function') {
      try {
        await lm.openChat(chatId, opts);
      } catch (error) {
        console.warn('[柏宝绘相册] LogManager openChat 兜底失败', error);
      }
    }

    if (!landed()) {
      setJumping(false);
      notify('error', accepted
        ? `没能切到「${target}」：酒馆还停在上一个聊天档`
        : `没能打开「${target}」：找不到它属于哪个角色/群聊`);
      return false;
    }
    // 成功就彻底收起（jumping 保持到下次 openAlbum，避免面板退场动画又闪回来）
    closeAlbum();
    if (floor != null && stc) await waitForChatRendered(target);
  } else {
    closeAlbum();
  }

  if (floor == null || !stc) return true;
  const ok = await jumpFloor(stc, floor);
  // ST-Catalog 自己会弹「无法定位目标楼层」。只有跨档时补一句，说清档已经切过去了，
  // 免得用户以为整个跳转都失败；同档内再弹一条就是重复噪音。
  if (!ok && needSwitch) notify('warning', `已经切到聊天档，但没能跳到 #${floor}`);
  return ok;
}
