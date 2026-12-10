import { hostDocument } from './env';
import type { TextBox } from './textseg';

/**
 * 擦字 + 排字：不生成新图片文件，只在 Canvas 上合成。
 * 文字框来自 TextSeg；框内原字用气泡底色盖掉，再画中文字体。
 */

const FONT_STACK =
  '"Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei","Hiragino Sans GB",sans-serif';

function luminance(r: number, g: number, b: number): number {
  return (r * 299 + g * 587 + b * 114) / 1000;
}

function fillColor(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; width: number; height: number },
  canvasWidth: number,
  canvasHeight: number,
): string {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const w = Math.max(1, Math.min(canvasWidth - x, Math.floor(box.width)));
  const h = Math.max(1, Math.min(canvasHeight - y, Math.floor(box.height)));
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(x, y, w, h).data;
  } catch {
    return '#ffffff';
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    const pr = data[i];
    const pg = data[i + 1];
    const pb = data[i + 2];
    if (luminance(pr, pg, pb) < 120) continue;
    r += pr;
    g += pg;
    b += pb;
    count += 1;
  }
  if (!count) return '#ffffff';
  return `rgb(${Math.round(r / count)},${Math.round(g / count)},${Math.round(b / count)})`;
}

function colorIsLight(color: string): boolean {
  const match = /rgb\((\d+),(\d+),(\d+)\)/.exec(color);
  if (!match) return true;
  return luminance(Number(match[1]), Number(match[2]), Number(match[3])) > 140;
}

function wrap(text: string, maxWidth: number, ctx: CanvasRenderingContext2D): string[] {
  const lines: string[] = [];
  let line = '';
  const noStart = '，。！？、；：,.!?;:…—–）)】]」』';
  for (const char of Array.from(text)) {
    const next = line + char;
    if (line && ctx.measureText(next).width > maxWidth) {
      if (noStart.includes(char) && line.length > 1) {
        // 标点不能出现在行首：把它挤回上一行。
        lines.push(line + char);
        line = '';
        continue;
      }
      lines.push(line);
      line = char;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

interface FittedText {
  lines: string[];
  fontSize: number;
  lineHeight: number;
}

function fitText(
  text: string,
  boxWidth: number,
  boxHeight: number,
  ctx: CanvasRenderingContext2D,
): FittedText {
  const maxSize = Math.max(9, Math.min(30, boxHeight * 0.42, boxWidth * 0.22));
  let best: FittedText | null = null;
  for (let size = Math.floor(maxSize); size >= 8; size -= 1) {
    ctx.font = `600 ${size}px ${FONT_STACK}`;
    const lines = wrap(text, boxWidth, ctx);
    const lineHeight = size * 1.18;
    const totalHeight = lines.length * lineHeight;
    const widest = Math.max(...lines.map((line) => ctx.measureText(line).width), 0);
    if (widest <= boxWidth && totalHeight <= boxHeight) {
      best = { lines, fontSize: size, lineHeight };
      break;
    }
  }
  if (best) return best;
  ctx.font = `600 8px ${FONT_STACK}`;
  return { lines: wrap(text, boxWidth, ctx), fontSize: 8, lineHeight: 8 * 1.18 };
}

function drawCentered(
  ctx: CanvasRenderingContext2D,
  fitted: FittedText,
  box: { x: number; y: number; width: number; height: number },
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${fitted.fontSize}px ${FONT_STACK}`;
  const total = fitted.lines.length * fitted.lineHeight;
  const centerX = box.x + box.width / 2;
  const startY = box.y + box.height / 2 - total / 2 + fitted.lineHeight / 2;
  fitted.lines.forEach((line, index) => {
    ctx.fillText(line, centerX, startY + index * fitted.lineHeight);
  });
}

/** 返回合成后的 data URL；调用方负责缓存。 */
export function renderLetteredImage(
  image: HTMLImageElement,
  boxes: TextBox[],
  texts: string[],
): string {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const canvas = hostDocument.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不能创建画布');
  ctx.drawImage(image, 0, 0, width, height);

  boxes.forEach((box, index) => {
    const pad = Math.max(2, Math.min(6, box.height * 0.06));
    const area = {
      x: Math.max(0, box.x - pad),
      y: Math.max(0, box.y - pad),
      width: Math.min(width, box.width + pad * 2),
      height: Math.min(height, box.height + pad * 2),
    };
    const color = fillColor(ctx, box, width, height);
    // 先盖掉 NAI 写的字（没分到台词的框也盖，避免残留乱码）。
    ctx.save();
    ctx.beginPath();
    const radius = Math.min(area.height / 2, 10);
    if (typeof (ctx as any).roundRect === 'function') {
      (ctx as any).roundRect(area.x, area.y, area.width, area.height, radius);
    } else {
      ctx.rect(area.x, area.y, area.width, area.height);
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();

    const text = (texts[index] || '').replace(/^[“「"]+|[”」"]+$/g, '').trim();
    if (!text) return;
    const inner = {
      x: area.x + 3,
      y: area.y + 3,
      width: Math.max(4, area.width - 6),
      height: Math.max(4, area.height - 6),
    };
    const fitted = fitText(text, inner.width, inner.height, ctx);
    drawCentered(ctx, fitted, inner, colorIsLight(color) ? '#171717' : '#f7f7f7');
  });

  return canvas.toDataURL('image/png');
}
