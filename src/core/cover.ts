import { getSTContext, hostWindow } from './env';

/**
 * 封面只是“画卷的一张小图”，不是画卷正文：选已有图时只存路径，不复制；
 * 自己上传时走 ST 现有 /api/images/upload，落到专用封面目录，和百宝汇的图片管理同一套。
 */

export const COVER_FOLDER = '柏宝绘_画卷_封面';
const MAX_BYTES = 12 * 1024 * 1024;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result ?? '');
      const comma = data.indexOf(',');
      if (comma < 0) reject(new Error('读取图片失败'));
      else resolve(data.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function formatOf(file: File): string {
  const name = file.name.toLowerCase();
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'jpg';
  if (name.endsWith('.webp')) return 'webp';
  if (name.endsWith('.gif')) return 'gif';
  return 'png';
}

function encodePath(path: string): string {
  return String(path)
    .split('/')
    .map((segment, index) => (index === 0 ? segment : encodeURIComponent(segment)))
    .join('/');
}

export async function uploadScrollCover(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error('封面图片不能超过 12MB');
  const ctx = getSTContext();
  if (!ctx?.getRequestHeaders) throw new Error('SillyTavern 还没就绪');

  const format = formatOf(file);
  const image = await fileToBase64(file);
  const filename = `cover_${Date.now()}.${format}`;
  // 脚本可能跑在酒馆助手的 iframe 里，相对路径不一定落在 ST 的源上；显式拼宿主地址。
  const endpoint = new URL('/api/images/upload', hostWindow.location.href).href;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: ctx.getRequestHeaders() as Record<string, string>,
    body: JSON.stringify({
      image,
      format,
      ch_name: COVER_FOLDER,
      filename,
    }),
  });
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(`封面上传失败 (${response.status})${text ? `：${text.slice(0, 160)}` : ''}`);
  }
  let path = '';
  try {
    const parsed = JSON.parse(text) as { path?: unknown };
    if (typeof parsed.path === 'string') path = parsed.path;
  } catch {
    /* 落到下方统一报错 */
  }
  if (!path) throw new Error('封面上传失败：服务端没有返回路径');
  return encodePath(path);
}

/** 把百宝汇/ST 的未编码路径变成可放进 <img src> 的地址。 */
export function imageSrc(path: string): string {
  return encodePath(path);
}

/** 从 <img src> 形式的地址还原成 `/user/images/...` 路径（删除文件时要用未编码路径）。 */
export function coverPathFromSrc(src: string): string {
  return String(src || '')
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join('/');
}

/** 只认“上传到封面文件夹”的图；正文页不能因为被拿来当封面就在换封面时删掉。 */
export function isUploadedCover(src: string): boolean {
  return coverPathFromSrc(src).includes(`${COVER_FOLDER}/`);
}
