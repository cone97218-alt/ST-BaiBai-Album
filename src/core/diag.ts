import { hostDocument, hostWindow } from './env';

/**
 * 手机上开不了控制台，所以把关键信息攒在内存里，由设置页的「诊断」一键复制出来。
 *
 * 只做两件事：拦一份 console 输出、收集存储状态。不写盘、不上报、不碰用户数据。
 */

const MAX_LINES = 120;
const lines: string[] = [];

function stamp(): string {
  const d = new Date();
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function pushDiag(text: string): void {
  lines.push(`${stamp()} ${text}`);
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
}

let installed = false;

/** 把 console 的四个方法各包一层，顺手留一份。重复调用只装一次。 */
export function installDiagCapture(): void {
  if (installed) return;
  installed = true;
  const target = console as unknown as Record<string, (...args: any[]) => void>;
  (['log', 'info', 'warn', 'error'] as const).forEach((level) => {
    const original = target[level];
    if (typeof original !== 'function') return;
    target[level] = function patched(...args: any[]) {
      try {
        const text = args
          .map((arg) => {
            if (arg instanceof Error) return `${arg.message} ${arg.stack || ''}`.trim();
            if (typeof arg === 'string') return arg;
            try {
              return JSON.stringify(arg);
            } catch {
              return String(arg);
            }
          })
          .join(' ');
        pushDiag(`[${level}] ${text}`.slice(0, 400));
      } catch {
        /* 记录失败不能影响正常日志 */
      }
      return original.apply(this, args);
    };
  });
}

function probe(name: string, run: () => void): string {
  try {
    run();
    return `${name}: 可用`;
  } catch (error) {
    return `${name}: 不可用（${error instanceof Error ? error.message : String(error)}）`;
  }
}

export interface DiagContext {
  version: string;
  build: string;
  settingsSource: string;
  counts: { album: number; scroll: number; voice: number };
  settings: Record<string, unknown>;
}

/** 生成一段纯文本，直接贴给人看。 */
export function buildDiagnostics(ctx: DiagContext): string {
  const rows: string[] = [];
  rows.push(`柏宝绘相册 v${ctx.version} · build ${ctx.build}`);
  rows.push(`时间 ${new Date().toISOString()}`);
  rows.push(`UA ${String(hostWindow.navigator?.userAgent || '').slice(0, 120)}`);
  rows.push('');
  rows.push('== 存储 ==');
  rows.push(probe('宿主 localStorage', () => hostWindow.localStorage.getItem('__bba_probe__')));
  rows.push(
    probe('脚本 localStorage', () => {
      if (window.localStorage === hostWindow.localStorage) throw new Error('与宿主同一个');
      window.localStorage.getItem('__bba_probe__');
    }),
  );
  rows.push(probe('indexedDB', () => {
    if (!hostWindow.indexedDB && !indexedDB) throw new Error('没有这个对象');
  }));
  rows.push(`设置来源：${ctx.settingsSource}`);
  rows.push('');
  rows.push('== 数量 ==');
  rows.push(`相册图 ${ctx.counts.album} · 画卷作品 ${ctx.counts.scroll} · 留声作品 ${ctx.counts.voice}`);
  rows.push('');
  rows.push('== 设置快照 ==');
  rows.push(JSON.stringify(ctx.settings, null, 1));
  rows.push('');
  rows.push('== 最近日志 ==');
  rows.push(lines.length ? lines.join('\n') : '（空）');
  return rows.join('\n');
}

/** 复制到剪贴板；宿主没给 navigator.clipboard 时退回 execCommand。 */
export async function copyDiagnostics(text: string): Promise<boolean> {
  const nav = hostWindow.navigator as any;
  try {
    if (nav?.clipboard?.writeText) {
      await nav.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 落到 execCommand */
  }
  try {
    const area = hostDocument.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    hostDocument.body.appendChild(area);
    area.select();
    const ok = hostDocument.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
