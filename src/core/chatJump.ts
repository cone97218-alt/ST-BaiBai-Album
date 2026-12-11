import { currentChatId, hostWindow, notify } from './env';
import { closeAlbum } from '@/ui/uiState';

/**
 * 相册在这里**不实现任何跳转**，只发送请求。
 *
 * - 跨聊天档 → `ST LogManager`（和用户在其面板里点卡片完全同一条流程）
 * - 跳楼层   → `ST-Catalog`（和用户点目录里的楼层完全同一条流程）
 *
 * 两个脚本都是显式依赖：没装就明确提示，不在相册里另造一套降级实现。
 * 这样跳转行为只有一份，出问题也只需要看一个地方。
 */

interface LogManagerApi {
  jumpToChat: (chatId: string, opts?: Record<string, unknown>) => Promise<boolean>;
}

interface CatalogApi {
  jumpTo: (mesId: number, opts?: Record<string, unknown>) => boolean | Promise<boolean>;
}

function logManager(): LogManagerApi | null {
  const api = (hostWindow as any).STLogManager;
  return api && typeof api.jumpToChat === 'function' ? api : null;
}

function catalog(): CatalogApi | null {
  const api = (hostWindow as any).STCatalog;
  return api && typeof api.jumpTo === 'function' ? api : null;
}

function missing(): void {
  const lm = logManager();
  const stc = catalog();
  if (!lm) notify('warning', '需要先启用 ST LogManager（它负责切换聊天档）');
  else if (!stc) notify('warning', '需要先启用 ST-Catalog（它负责跳楼层）');
}

/** 跳到某楼层：相册先收起来，再把请求发给 ST-Catalog。 */
export async function jumpToFloor(floor: number | null | undefined): Promise<boolean> {
  const stc = catalog();
  if (!stc || floor == null) {
    missing();
    return false;
  }
  closeAlbum();
  const handled = await stc.jumpTo(floor);
  return handled !== false;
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
  const stc = catalog();
  if (!lm || !stc) {
    missing();
    return false;
  }

  const same = !chatId || chatId === currentChatId();
  if (!same) {
    // 独立切档卡片是挂在宿主 body 最高层的，盖得住相册，所以不用提前关面板。
    // 万一 LM 切失败，相册还留着，用户不会莫名其妙被踢回聊天。
    const opened = await lm.jumpToChat(chatId, opts);
    if (!opened) return false;
  }
  closeAlbum();
  if (floor == null) return true;
  const handled = await stc.jumpTo(floor);
  return handled !== false;
}
