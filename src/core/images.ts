import { hostWindow } from './env';

/**
 * 数据全部走柏宝绘的公开接口。
 * 相册不再自己拼 /api/images 的路径、不再自己猜 sidecar 文件名——
 * 这两件事柏宝绘最清楚，改存储时也只改它一处。
 */

export const FOLDER_PREFIX = '柏宝绘_';
export const ARTIST_FOLDER = '画师串预览';
/** 画卷生成的图也放在柏宝绘图库，但不混进普通相册流。 */
export const SCROLL_FOLDER_PREFIX = '柏宝绘_画卷_';
/**
 * 留声的背景图同理：每个作品一个目录（`柏宝绘_留声_<标题>`）。
 * 不排除的话，每个音声都会在相册里变成一个独立「角色」，把角色栏撑满。
 * 这些图在留声作品页里看，相册只负责角色图。
 */
export const VOICE_FOLDER_PREFIX = '柏宝绘_留声_';

export interface GalleryImage {
  file: string;
  path: string;
  src: string;
}

export interface GalleryFolder {
  name: string;
  images: GalleryImage[];
}

export interface ImageMeta {
  prompt: string | null;
  seed: number | null;
  createdAt: number | null;
  meta: any | null;
}

interface BbiPublicApi {
  listGallery?: () => Promise<GalleryFolder[]>;
  getImageMeta?: (path: string) => Promise<ImageMeta | null>;
  deleteImage?: (path: string) => Promise<boolean>;
}

function api(): BbiPublicApi {
  const found = (hostWindow as any).STBaiBaiImage as BbiPublicApi | undefined;
  if (!found?.listGallery) {
    throw new Error('请先把柏宝绘更新到带图库接口的版本');
  }
  return found;
}

export async function listGallery(): Promise<GalleryFolder[]> {
  return api().listGallery!();
}

export async function getImageMeta(path: string): Promise<ImageMeta | null> {
  const fn = api().getImageMeta;
  if (!fn) return null;
  try {
    return await fn(path);
  } catch {
    return null;
  }
}

export async function deleteImage(path: string): Promise<boolean> {
  const fn = api().deleteImage;
  if (!fn) throw new Error('当前柏宝绘版本不支持删除接口');
  return fn(path);
}
