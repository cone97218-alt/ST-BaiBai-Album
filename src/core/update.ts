import { hostWindow } from './env';

/**
 * 热更新入口：真正的下载/校验/换载在 loader 里（它必须在 bundle 之外，
 * 否则 bundle 自己坏了就没人能救）。bundle 内只负责把它暴露给设置面板。
 */
export interface UpdateResult {
  checked: boolean;
  updated: boolean;
  message: string;
  build?: string;
}

interface LoaderBridge {
  check: (manual?: boolean) => Promise<UpdateResult | boolean | void>;
  current?: string;
}

export function loaderBridge(): LoaderBridge | null {
  const bridge = (hostWindow as any).STBaiBaiAlbumLoader as LoaderBridge | undefined;
  return bridge && typeof bridge.check === 'function' ? bridge : null;
}

export async function checkForUpdate(): Promise<UpdateResult> {
  const bridge = loaderBridge();
  if (!bridge) {
    return { checked: false, updated: false, message: '未通过 loader 加载，无法热更新' };
  }
  try {
    const result = await bridge.check(true);
    if (result && typeof result === 'object') return result as UpdateResult;
    return { checked: true, updated: Boolean(result), message: result ? '已更新' : '已是最新' };
  } catch (e) {
    return { checked: true, updated: false, message: e instanceof Error ? e.message : '检查更新失败' };
  }
}
