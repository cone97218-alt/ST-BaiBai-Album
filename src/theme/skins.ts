import { reactive } from 'vue';
import { hostDocument } from '@/core/env';
import { settings } from '@/core/settings';

/**
 * 皮肤系统：
 * - 颜色/圆角/密度/字体等「外观旋钮」全部走 CSS 变量（见 styles/main.css 的 .bba-root）。
 * - 结构性版式差异（不只是换色）由皮肤自己的 CSS 覆盖，作用域统一是 `.bba-root[data-skin="<id>"]`。
 * - 第三方脚本可调 registerSkin() 注入新皮肤，不用改相册本体、也不用重新构建。
 * - 画卷不再单独维护自定义 CSS：同一份皮肤 CSS 里用 `.bba-root[data-skin="<id>"] .bba-scroll-view` 覆盖即可。
 */
export interface AlbumSkin {
  id: string;
  name: string;
  /** 设置面板里的一句说明 */
  hint?: string;
  /** 追加 CSS，自行以 .bba-root[data-skin="id"] 开头 */
  css?: string;
  builtin?: boolean;
}

export const builtinSkins: AlbumSkin[] = [
  { id: 'gallery', name: '画廊', hint: 'Hero + 角色圆环 + 方形网格', builtin: true },
  { id: 'magazine', name: '杂志', hint: '大标题 + 大图头条 + 双栏错落', builtin: true },
  { id: 'sheet', name: '印样', hint: '无 Hero、无角色栏，密铺接触印样', builtin: true },
];

export const customSkins = reactive<AlbumSkin[]>([]);

function injectSkinCss(skin: AlbumSkin): void {
  if (!skin.css) return;
  const id = `bba-skin-${skin.id}`;
  let el = hostDocument.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = hostDocument.createElement('style');
    el.id = id;
    hostDocument.head.appendChild(el);
  }
  el.textContent = skin.css;
}

export function registerSkin(skin: AlbumSkin): boolean {
  if (!skin || typeof skin.id !== 'string' || !/^[a-zA-Z0-9_-]{2,40}$/.test(skin.id)) return false;
  if (builtinSkins.some((s) => s.id === skin.id)) return false;
  const existing = customSkins.find((s) => s.id === skin.id);
  if (existing) {
    existing.name = skin.name;
    existing.hint = skin.hint;
    existing.css = skin.css;
    injectSkinCss(existing);
    return true;
  }
  const entry: AlbumSkin = { ...skin, builtin: false };
  customSkins.push(entry);
  injectSkinCss(entry);
  return true;
}

export function unregisterSkin(id: string): boolean {
  if (!id || builtinSkins.some((s) => s.id === id)) return false;
  const idx = customSkins.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  customSkins.splice(idx, 1);
  const el = hostDocument.getElementById(`bba-skin-${id}`);
  if (el) el.remove();
  if (settings.skin === id) settings.skin = 'gallery';
  return true;
}

export function allSkins(): AlbumSkin[] {
  return [...builtinSkins, ...customSkins];
}

export function ensureSkin(id: string): string {
  return allSkins().some((s) => s.id === id) ? id : 'gallery';
}
