/** 运行在酒馆助手 iframe 里时，真正的宿主是 window.parent。 */
export const hostWindow: Window & typeof globalThis =
  (window.parent && window.parent !== window ? (window.parent as Window & typeof globalThis) : (window as Window & typeof globalThis));

export const hostDocument: Document = hostWindow.document;

export interface STContextLike {
  chat?: any[];
  chatId?: string;
  name2?: string;
  characters?: any[];
  characterId?: number;
  getRequestHeaders?: () => Record<string, string>;
  eventSource?: any;
  eventTypes?: any;
  [key: string]: any;
}

export function getSTContext(): STContextLike | null {
  try {
    const st = (hostWindow as any).SillyTavern;
    if (st && typeof st.getContext === 'function') return st.getContext() as STContextLike;
  } catch {
    /* ignore */
  }
  return null;
}

export function requestHeaders(): Record<string, string> {
  const ctx = getSTContext();
  try {
    if (ctx?.getRequestHeaders) return ctx.getRequestHeaders();
  } catch {
    /* ignore */
  }
  return { 'Content-Type': 'application/json' };
}

export function notify(kind: 'info' | 'success' | 'warning' | 'error', message: string): void {
  try {
    const t = (hostWindow as any).toastr;
    if (t && typeof t[kind] === 'function') {
      t[kind](message);
      return;
    }
  } catch {
    /* ignore */
  }
  const fn = kind === 'error' ? console.error : console.log;
  fn('[柏宝绘相册]', message);
}

/** 当前角色/群聊名，用于把「当前聊天」的图排在最前。 */
export function currentCharacterName(): string {
  const ctx = getSTContext();
  try {
    const ch = ctx?.characters?.[ctx.characterId ?? -1];
    return String(ch?.name || ctx?.name2 || '').trim();
  } catch {
    return '';
  }
}

export function currentChatId(): string {
  try {
    return String(getSTContext()?.chatId || '');
  } catch {
    return '';
  }
}

/** 当前角色的头像文件名（`characters[]` 的稳定标识，排序变了也不会错位）。 */
export function currentCharacterAvatar(): string {
  const ctx = getSTContext();
  try {
    const ch = ctx?.characters?.[ctx.characterId ?? -1];
    return String(ch?.avatar || '').trim();
  } catch {
    return '';
  }
}

/** 当前是不是群聊（群聊没有角色头像，聊天档按 groupId 归属）。 */
export function currentIsGroup(): boolean {
  const ctx = getSTContext();
  return Boolean((ctx as any)?.groupId);
}

export function copyText(text: string): Promise<void> {
  const doc = hostDocument;
  const nav = hostWindow.navigator;
  if (nav?.clipboard?.writeText) return nav.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    try {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      ta.select();
      doc.execCommand('copy');
      ta.remove();
      resolve();
    } catch (e) {
      reject(e);
    }
  });
}

export function prefersReducedMotion(): boolean {
  try {
    return hostWindow.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}
