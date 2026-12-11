/** 局部动效的选区遮罩：48×48 的灰度，base64 存进作品里。 */
export const MASK_W = 48;
export const MASK_H = 48;

export function emptyMask(): Uint8Array {
  return new Uint8Array(MASK_W * MASK_H);
}

export function encodeMask(bytes: Uint8Array): string {
  let text = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    text += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  try {
    return btoa(text);
  } catch {
    return '';
  }
}

export function decodeMask(value: string | undefined): Uint8Array | null {
  if (!value) return null;
  try {
    const text = atob(value);
    if (text.length !== MASK_W * MASK_H) return null;
    const out = new Uint8Array(MASK_W * MASK_H);
    for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
    return out;
  } catch {
    return null;
  }
}
