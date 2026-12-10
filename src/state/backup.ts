import { hostDocument, hostWindow } from '@/core/env';
import { VERSION } from '@/core/build';
import { album, mergeFavorites } from './album';
import { exportScrollWorks, importScrollWorks, type ImportedWorksResult } from './scroll';

/**
 * 备份只包含“画卷目录 + 收藏”这些浏览器里的轻量数据。
 * 图片本体在柏宝绘的 user/images 下，不复制、也不打包。
 */

export const BACKUP_APP = 'ST-BaiBai-Album';
export const BACKUP_KIND = 'album-backup';

export interface BackupPayload {
  app: string;
  kind: string;
  version: number;
  exportedAt: string;
  appVersion: string;
  works: unknown[];
  favorites: string[];
}

export function buildBackupPayload(): BackupPayload {
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: 1,
    exportedAt: new Date().toISOString(),
    appVersion: VERSION,
    works: exportScrollWorks(),
    favorites: [...album.favorites],
  };
}

function stamp(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

export function backupFileName(): string {
  return `柏宝绘相册备份_${stamp()}.json`;
}

/** 触发下载；返回写进文件的数据，方便界面显示数量。 */
export function downloadBackup(): BackupPayload {
  const payload = buildBackupPayload();
  const text = JSON.stringify(payload, null, 2);
  // Blob/URL 都用宿主窗口的，避免脚本在 iframe 里时 blob: 源和下载页对不上。
  const BlobCtor = hostWindow.Blob || Blob;
  const url = (hostWindow.URL || URL).createObjectURL(new BlobCtor([text], { type: 'application/json' }));
  const anchor = hostDocument.createElement('a');
  anchor.href = url;
  anchor.download = backupFileName();
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  hostDocument.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    try {
      (hostWindow.URL || URL).revokeObjectURL(url);
    } catch {
      /* ignore */
    }
  }, 5000);
  return payload;
}

export function parseBackup(text: string): BackupPayload {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('这不是有效的 JSON 文件');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('备份文件格式不对');
  if (raw.app !== BACKUP_APP || raw.kind !== BACKUP_KIND) {
    throw new Error('这不是柏宝绘相册导出的备份');
  }
  if (!Array.isArray(raw.works)) throw new Error('备份里没有画卷作品');
  if (!raw.works.length) throw new Error('备份里没有可导入的作品');
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: typeof raw.version === 'number' ? raw.version : 1,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
    appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
    works: raw.works,
    favorites: Array.isArray(raw.favorites)
      ? raw.favorites.filter((id: unknown): id is string => typeof id === 'string' && Boolean(id))
      : [],
  };
}

export interface BackupApplyResult {
  works: ImportedWorksResult;
  favorites: number;
}

export async function applyBackup(
  payload: BackupPayload,
  mode: 'merge' | 'replace',
): Promise<BackupApplyResult> {
  const works = await importScrollWorks(payload.works, mode);
  const favorites = await mergeFavorites(payload.favorites);
  return { works, favorites };
}

/** 读取用户选择的文件；老浏览器退回 FileReader。 */
export function readTextFile(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('读不出这个文件'));
    reader.readAsText(file);
  });
}
