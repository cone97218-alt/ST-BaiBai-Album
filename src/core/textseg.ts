import { hostDocument, hostWindow } from './env';
import { getLetteringModel, loadOrt } from './lettering';

/**
 * TextSeg：MobileNetV3 + FPN 的文字概率图。
 * 输入 1280×1280（灰底 letterbox），输出 320×320 概率图；
 * 这里把概率图解码成原图坐标里的文字框（DBNet 式）。
 */

const INPUT_SIZE = 1280;
const STRIDE = 4;
const SHRINK_RATIO = 0.4;
const MIN_CELLS = 3;

export interface TextBox {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

let sessionPromise: Promise<any> | null = null;

function unshrinkOffset(width: number, height: number): number {
  const k = 1 - SHRINK_RATIO ** 2;
  let d = 0;
  for (let i = 0; i < 30; i += 1) {
    d = ((width + 2 * d) * (height + 2 * d) * k) / (2 * (width + height + 4 * d));
  }
  return d;
}

async function createSession(): Promise<any> {
  const model = await getLetteringModel();
  if (!model) throw new Error('嵌字模型还没下载');
  const ort = await loadOrt();
  return ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
}

async function getSession(): Promise<any> {
  if (!sessionPromise) {
    sessionPromise = createSession().catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}

function letterboxedPixels(image: HTMLImageElement): {
  chw: Float32Array;
  scale: number;
  padX: number;
  padY: number;
} {
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  const scale = Math.min(INPUT_SIZE / width, INPUT_SIZE / height);
  const drawW = Math.max(1, Math.round(width * scale));
  const drawH = Math.max(1, Math.round(height * scale));
  const padX = (INPUT_SIZE - drawW) / 2;
  const padY = (INPUT_SIZE - drawH) / 2;

  const canvas = hostDocument.createElement('canvas');
  canvas.width = INPUT_SIZE;
  canvas.height = INPUT_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('浏览器不能创建画布');
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  ctx.drawImage(image, padX, padY, drawW, drawH);

  const rgba = ctx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const pixels = INPUT_SIZE * INPUT_SIZE;
  const chw = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i += 1) {
    chw[i] = rgba[i * 4] / 255;
    chw[pixels + i] = rgba[i * 4 + 1] / 255;
    chw[pixels * 2 + i] = rgba[i * 4 + 2] / 255;
  }
  return { chw, scale, padX, padY };
}

function decode(
  prob: Float32Array,
  mapSize: number,
  sourceWidth: number,
  sourceHeight: number,
  scale: number,
  padX: number,
  padY: number,
  threshold: number,
): TextBox[] {
  const cells = mapSize * mapSize;
  const seen = new Uint8Array(cells);
  const stack = new Int32Array(cells);
  const boxes: TextBox[] = [];

  for (let start = 0; start < cells; start += 1) {
    if (seen[start] || !(prob[start] > 0.3)) continue;
    let depth = 0;
    stack[depth++] = start;
    seen[start] = 1;
    let area = 0;
    let scoreSum = 0;
    let minX = mapSize;
    let minY = mapSize;
    let maxX = -1;
    let maxY = -1;

    while (depth > 0) {
      const cell = stack[--depth];
      const x = cell % mapSize;
      const y = (cell - x) / mapSize;
      area += 1;
      scoreSum += prob[cell];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      const neighbors = [
        x > 0 ? cell - 1 : -1,
        x < mapSize - 1 ? cell + 1 : -1,
        y > 0 ? cell - mapSize : -1,
        y < mapSize - 1 ? cell + mapSize : -1,
      ];
      for (const next of neighbors) {
        if (next < 0 || seen[next] || !(prob[next] > 0.3)) continue;
        seen[next] = 1;
        stack[depth++] = next;
      }
    }

    if (area < MIN_CELLS) continue;
    const score = scoreSum / area;
    if (score < threshold) continue;

    let left = minX * STRIDE;
    let top = minY * STRIDE;
    let right = (maxX + 1) * STRIDE;
    let bottom = (maxY + 1) * STRIDE;
    const grow = unshrinkOffset(right - left, bottom - top);
    left -= grow;
    top -= grow;
    right += grow;
    bottom += grow;

    const x = (left - padX) / scale;
    const y = (top - padY) / scale;
    const w = (right - left) / scale;
    const h = (bottom - top) / scale;
    const clampX = Math.max(0, Math.min(sourceWidth, x));
    const clampY = Math.max(0, Math.min(sourceHeight, y));
    const clampW = Math.max(0, Math.min(sourceWidth - clampX, w));
    const clampH = Math.max(0, Math.min(sourceHeight - clampY, h));
    if (clampW < 8 || clampH < 8) continue;
    if (clampW > sourceWidth * 0.7 || clampH > sourceHeight * 0.4) continue;
    boxes.push({ x: clampX, y: clampY, width: clampW, height: clampH, score });
  }

  // 阅读顺序：先按行（8% 页高为一档），行内从左到右。
  boxes.sort((a, b) => {
    const rowA = Math.round(a.y / (sourceHeight * 0.08));
    const rowB = Math.round(b.y / (sourceHeight * 0.08));
    return rowA - rowB || a.x - b.x;
  });
  return boxes;
}

/** 在整页图上找文字框；失败会抛错，由调用方退回原图。 */
export async function detectTextRegions(
  image: HTMLImageElement,
  threshold = 0.55,
): Promise<TextBox[]> {
  const session = await getSession();
  const ort = await loadOrt();
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  const { chw, scale, padX, padY } = letterboxedPixels(image);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const outputs = await session.run({
    [inputName]: new ort.Tensor('float32', chw, [1, 3, INPUT_SIZE, INPUT_SIZE]),
  });
  const output = outputs[outputName];
  if (!output) throw new Error('检测模型没有输出');
  const dims: number[] = output.dims;
  const mapSize = dims[dims.length - 1];
  if (mapSize * STRIDE !== INPUT_SIZE) throw new Error('检测模型输出尺寸不对');
  return decode(
    output.data as Float32Array,
    mapSize,
    sourceWidth,
    sourceHeight,
    scale,
    padX,
    padY,
    threshold,
  );
}

export function resetTextSegSession(): void {
  sessionPromise = null;
  void hostWindow;
}
