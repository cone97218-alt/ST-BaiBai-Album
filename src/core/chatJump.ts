import { currentChatId, getSTContext, hostDocument, hostWindow, notify } from './env';
import { jumpToFloor } from '@/state/album';
import { closeAlbum } from '@/ui/uiState';

/**
 * 跨聊天档跳转。
 *
 * 为什么自己做、不去接 LogManager：LogManager 是「聊天档管理界面」，它的价值在 UI，
 * 不在能力——它打开聊天用的也是酒馆自己的 `selectCharacterById` + `char.chat`，
 * 而且没有对外暴露 API。所以这里直接调同一套酒馆接口，不引第三方依赖。
 */

interface CharLike {
  avatar?: string;
  name?: string;
  chat?: string;
}

function ctxAny(): any {
  return getSTContext() as any;
}

/**
 * 有别人的轮子就用别人的——都装了才用，没装就自己来。
 * - `STLogManager.openChat`：把 char.chat 指过去再选角色，一次加载到位（最省一次请求）。
 * - `STCatalog.jumpTo`：会先把没加载的楼层取出来，还能被阅读器（ST-PageRed）接管。
 */
function logManagerApi(): {
  jumpToChat?: (chatId: string, opts?: any) => Promise<boolean>;
  openChat?: (chatId: string, opts?: any) => Promise<boolean>;
} | null {
  const api = (hostWindow as any).STLogManager;
  return api && (typeof api.jumpToChat === 'function' || typeof api.openChat === 'function') ? api : null;
}

function catalogApi(): { jumpTo?: (mesId: number, opts?: any) => Promise<boolean> | boolean } | null {
  const api = (hostWindow as any).STCatalog;
  return api && typeof api.jumpTo === 'function' ? api : null;
}

function findCharacter(avatar?: string): { index: number; char: CharLike } | null {
  const ctx = ctxAny();
  const list = ctx?.characters;
  if (!Array.isArray(list) || !list.length) return null;
  if (avatar) {
    const index = list.findIndex((item: CharLike) => item?.avatar === avatar);
    if (index >= 0) return { index, char: list[index] };
  }
  const index = Number(ctx?.characterId ?? -1);
  return Number.isInteger(index) && list[index] ? { index, char: list[index] } : null;
}

/** 等酒馆把聊天真正切完（CHAT_CHANGED）；拿不到事件源就按超时兜底。 */
function waitForChatChange(timeout = 12000): Promise<void> {
  const ctx = ctxAny();
  const source = ctx?.eventSource;
  const types = ctx?.eventTypes;
  const eventName = types?.CHAT_CHANGED;
  if (!source?.once || !eventName) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    try {
      source.once(eventName, finish);
    } catch {
      finish();
      return;
    }
    hostWindow.setTimeout(finish, timeout);
  });
}

/** 轮询等某一楼渲染出来（切档之后 DOM 不是立刻就有）。 */
function waitForFloor(floor: number, timeout = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = (): void => {
      const el = hostDocument.querySelector(`#chat .mes[mesid="${floor}"]`);
      if (el) {
        resolve(true);
        return;
      }
      if (Date.now() - started > timeout) {
        resolve(false);
        return;
      }
      hostWindow.setTimeout(tick, 120);
    };
    tick();
  });
}

/**
 * 切到指定聊天档。返回是否切成功（已经是当前档也算成功）。
 * `avatar` 是角色头像文件名；群聊走 groupId 分支，暂不支持自动切换。
 */
export async function openChatById(chatId: string, avatar?: string, isGroup = false): Promise<boolean> {
  if (!chatId) return false;
  if (chatId === currentChatId()) return true;

  if (isGroup) {
    notify('warning', '群聊档案暂时只能手动切换：请在聊天列表里打开它');
    return false;
  }

  const ctx = ctxAny();
  // 1) 整条跳转流程交给 LogManager：它的切档遮罩动画、20s 看门狗和落地校验
  //    都比相册自己写可靠。相册这边只发一个请求，不再自己调 ST 的切档接口。
  const lm = logManagerApi();
  if (lm?.jumpToChat) {
    try {
      if (await lm.jumpToChat(chatId, { avatar, isGroup })) return true;
    } catch {
      /* 落到它的轻量接口 */
    }
  }
  if (lm?.openChat) {
    try {
      if (await lm.openChat(chatId, { avatar })) return true;
    } catch {
      /* 落到酒馆自己的入口 */
    }
  }

  // 2) 酒馆自己就有的公开入口，最稳。
  if (typeof ctx?.openCharacterChat === 'function') {
    try {
      await ctx.openCharacterChat(chatId);
      return true;
    } catch {
      /* 落到下一种方式 */
    }
  }

  // 3) 和 LogManager 同一套做法：把角色的当前 chat 指过去，再选一次这个角色。
  const found = findCharacter(avatar);
  if (!found) {
    notify('warning', '找不到这个聊天档对应的角色，可能角色卡被删了');
    return false;
  }
  try {
    found.char.chat = chatId;
  } catch {
    /* 只读对象的话下面还有兜底 */
  }
  const select =
    (typeof ctx?.selectCharacterById === 'function' && ctx.selectCharacterById.bind(ctx)) ||
    (typeof (hostWindow as any)?.selectCharacterById === 'function' &&
      (hostWindow as any).selectCharacterById.bind(hostWindow)) ||
    null;
  if (select) {
    try {
      await select(found.index, { switchMenu: false });
      return true;
    } catch {
      try {
        await select(found.index);
        return true;
      } catch {
        /* 落到提示 */
      }
    }
  }

  notify('warning', '当前酒馆版本不支持自动切档，请在聊天列表里手动打开这个档');
  return false;
}

/**
 * 打开某个聊天档并滚到指定楼层。
 * 同档直接滚；跨档先切、等切完、等楼层渲染出来，再滚。
 */
export async function openChatAtFloor(
  chatId: string,
  floor: number | null | undefined,
  avatar?: string,
  isGroup = false,
): Promise<boolean> {
  const same = !chatId || chatId === currentChatId();
  if (!same) {
    const opened = await openChatById(chatId, avatar, isGroup);
    if (!opened) return false;
    // LogManager 的 jumpToChat 已经等落地了；再等一次 CHAT_CHANGED 会白等 12 秒。
    if (currentChatId() !== chatId) await waitForChatChange();
  }
  // 相册是全屏浮层（fixed inset:0 z-index:100000）。不收起来的话，
  // 滚动的是它背后的聊天，用户看到的就是「点了没反应」。
  // 放在切档成功之后：切失败时面板留着，用户还能继续看画卷。
  closeAlbum();
  if (floor == null) return true;
  if (!same) await waitForFloor(floor);

  // 先用自己的实现：三行 scrollIntoView，确定、无依赖，正常情况下一步到位。
  if (jumpToFloor(floor)) return true;

  // 自己的没找到（楼层还没渲染出来 / 被阅读器接管），再问 ST-Catalog：
  // 它会先把没加载的楼层取出来。反过来做的话，它返回 true 但其实没滚，就没救了。
  const catalog = catalogApi();
  if (catalog?.jumpTo) {
    try {
      const handled = await catalog.jumpTo(floor);
      if (handled !== false) return true;
    } catch {
      /* 落回提示 */
    }
  }

  notify('info', `切过去了，但没找到第 ${floor + 1} 楼（可能被删了或在别的 swipe 里）`);
  return false;
}
