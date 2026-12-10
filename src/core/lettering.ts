import { reactive } from 'vue';
import { kvDel, kvGetStrict, kvSetStrict } from './db';
import { hostDocument, hostWindow } from './env';

/**
 * 画卷自动嵌字用的本地文字检测模型（TextSeg，约 12.8 MB）。
 * 只做“找文字区域”；擦字和排版都在本地 Canvas 完成，不上传图片。
 *
 * 模型来自 vermilion10/manga-textseg（MIT 仓库的浏览器检测模型），
 * 这里固定 URL + 大小 + SHA-256，下载后校验再落 IndexedDB。
 */

const MODEL_KEY = 'lettering:textseg:v1';
export const LETTERING_MODEL_BYTES = 12_825_403;
export const LETTERING_MODEL_SHA =
  '7591878efe3e1167c1cc8ba4b619a78deb41c6ed7cd91adce3b4ca2f970a1915';
export const LETTERING_MODEL_URL =
  'https://huggingface.co/vermilion10/manga-textseg/resolve/main/textseg.onnx';

export type LetteringState = 'unknown' | 'missing' | 'downloading' | 'ready' | 'error';

export const lettering = reactive({
  state: 'unknown' as LetteringState,
  progress: 0,
  received: 0,
  error: '',
});

export function letteringSupported(): { ok: boolean; reason: string } {
  try {
    if (typeof WebAssembly !== 'object') return { ok: false, reason: '这个浏览器不支持 WebAssembly' };
    if (typeof fetch !== 'function') return { ok: false, reason: '这个环境不能下载模型' };
    if (typeof indexedDB === 'undefined') return { ok: false, reason: '这个环境不能缓存模型' };
    return { ok: true, reason: '' };
  } catch {
    return { ok: false, reason: '这个环境不支持本地模型' };
  }
}

export function modelSizeLabel(): string {
  return `${(LETTERING_MODEL_BYTES / 1024 / 1024).toFixed(1)} MB`;
}

async function readProgress(response: Response, onChunk: (received: number) => void): Promise<ArrayBuffer> {
  const reader = response.body?.getReader();
  if (!reader) return response.arrayBuffer();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onChunk(received);
    }
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return '';
  const digest = await subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** 只查本地有没有完整模型；不联网。 */
export async function refreshLetteringState(): Promise<void> {
  const stored = await kvGetStrict<ArrayBuffer>(MODEL_KEY);
  if (stored.ok && stored.value && stored.value.byteLength === LETTERING_MODEL_BYTES) {
    lettering.state = 'ready';
    lettering.progress = 100;
    lettering.received = stored.value.byteLength;
    lettering.error = '';
  } else if (stored.ok) {
    lettering.state = 'missing';
    lettering.progress = 0;
    lettering.received = 0;
  } else {
    lettering.state = 'error';
    lettering.error = '读取本地模型失败';
  }
}

export async function downloadLetteringModel(
  source = LETTERING_MODEL_URL,
): Promise<boolean> {
  if (lettering.state === 'downloading') return false;
  const support = letteringSupported();
  if (!support.ok) {
    lettering.state = 'error';
    lettering.error = support.reason;
    return false;
  }
  lettering.state = 'downloading';
  lettering.progress = 0;
  lettering.received = 0;
  lettering.error = '';
  try {
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok) throw new Error(`下载失败 (${response.status})`);
    const buffer = await readProgress(response, (received) => {
      lettering.received = received;
      lettering.progress = Math.min(99, Math.round((received / LETTERING_MODEL_BYTES) * 100));
    });
    if (buffer.byteLength !== LETTERING_MODEL_BYTES) {
      throw new Error(`模型大小不对：${buffer.byteLength} 字节`);
    }
    const hash = await sha256Hex(buffer);
    if (hash && hash !== LETTERING_MODEL_SHA) {
      throw new Error('模型校验失败，文件可能下载不完整');
    }
    await kvSetStrict(MODEL_KEY, buffer);
    lettering.state = 'ready';
    lettering.progress = 100;
    lettering.received = buffer.byteLength;
    return true;
  } catch (error) {
    lettering.state = 'error';
    lettering.error = error instanceof Error ? error.message : String(error);
    return false;
  }
}

let memoryModel: ArrayBuffer | null = null;

/** 自检/开发用：直接把模型放内存，绕过 IndexedDB。 */
export function primeLetteringModel(buffer: ArrayBuffer): void {
  if (buffer.byteLength === LETTERING_MODEL_BYTES) {
    memoryModel = buffer;
    lettering.state = 'ready';
    lettering.progress = 100;
  }
}

export async function getLetteringModel(): Promise<ArrayBuffer | null> {
  if (memoryModel) return memoryModel;
  const stored = await kvGetStrict<ArrayBuffer>(MODEL_KEY);
  if (!stored.ok || !stored.value) return null;
  return stored.value.byteLength === LETTERING_MODEL_BYTES ? stored.value : null;
}

export async function deleteLetteringModel(): Promise<void> {
  await kvDel(MODEL_KEY);
  lettering.state = 'missing';
  lettering.progress = 0;
  lettering.received = 0;
  lettering.error = '';
}

/* ───────────── onnxruntime-web：运行时从 CDN 取，不塞进脚本包 ───────────── */

const ORT_VERSION = '1.29.0';
const ORT_JS = [
  `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/ort.min.js`,
  `https://unpkg.com/onnxruntime-web@${ORT_VERSION}/dist/ort.min.js`,
];
const ORT_WASM_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;

let ortPromise: Promise<any> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = hostDocument.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`运行时加载失败：${src}`));
    (hostDocument.head || hostDocument.documentElement).appendChild(script);
  });
}

/** 加载 onnxruntime-web（WASM，单线程；安卓 WebView 也能跑）。 */
export function loadOrt(): Promise<any> {
  const existing = (hostWindow as any).ort;
  if (existing?.InferenceSession) return Promise.resolve(existing);
  if (ortPromise) return ortPromise;
  ortPromise = (async () => {
    let lastError: unknown = null;
    for (const src of ORT_JS) {
      try {
        await loadScript(src);
        const ort = (hostWindow as any).ort;
        if (!ort?.InferenceSession) throw new Error('运行时没有初始化');
        // 不依赖 COOP/COEP，单线程最稳；wasm 文件同样从 CDN 取。
        try {
          ort.env.wasm.wasmPaths = ORT_WASM_BASE;
          ort.env.wasm.numThreads = 1;
          ort.env.wasm.proxy = false;
        } catch {
          /* 不同版本字段可能不同 */
        }
        return ort;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('onnxruntime 加载失败');
  })();
  return ortPromise;
}
