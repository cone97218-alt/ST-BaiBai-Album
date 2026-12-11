<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

/**
 * 毛玻璃擦拭 + 凝结水珠 + 会滑落的雨珠。
 *
 * 层级和参考脚本一致：
 * - 底下是清晰原图（.bba-voice-stage-img）；
 * - 上面一张 canvas 是「雾面」：模糊图 + 乳白薄雾 + 密密麻麻的冷凝水珠；
 * - 手指擦、雨珠滑过，都是在这张 canvas 上擦掉，露出清晰原图；
 * - 雾会慢慢重新凝回来，但手指擦过的地方记在 mask 里，一直保持清楚；
 * - 水珠滑过留下的水路会自己淡掉，不会越玩越透明。
 *
 * 坐标统一用 CSS 像素，canvas 内部按 dpr 放大，所以转屏/缩放都不会错位。
 */
const props = withDefaults(
  defineProps<{
    src: string;
    /** 没有背景图时也保持舞台比例，避免布局跳动。 */
    active?: boolean;
    /** 毛玻璃：关掉就直接看清晰图（仍可点一下触发果冻）。 */
    glass?: boolean;
    /** 会滑落的雨珠，默认开；用户可在控制栏关掉。 */
    rain?: boolean;
    /** 水珠大小倍率。 */
    bead?: number;
  }>(),
  { active: true, glass: true, rain: true, bead: 1 },
);

const emit = defineEmits<{ (event: 'tap'): void }>();

const wrap = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const rainCanvas = ref<HTMLCanvasElement>();
const image = ref<HTMLImageElement>();
const ready = ref(false);
const failed = ref(false);

interface Stroke {
  x: number;
  y: number;
  r: number;
}

interface Drop {
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
  drift: number;
  stall: number;
  alpha: number;
}

interface Dot {
  x: number;
  y: number;
  r: number;
}

let ctx: CanvasRenderingContext2D | null = null;
let rainCtx: CanvasRenderingContext2D | null = null;
let W = 0;
let H = 0;
let DPR = 1;
let observer: ResizeObserver | null = null;
let strokes: Stroke[] = [];
let edgeDots: Dot[] = [];
let drawing = false;
let lastPoint: { x: number; y: number } | null = null;
let downPoint: { x: number; y: number } | null = null;
let downAt = 0;
let drops: Drop[] = [];
let raf = 0;
let lastTick = 0;
let frameCount = 0;
/** 雾面底图（已含薄雾和水珠），每帧按很低的比例盖回去，雾就慢慢回来了。 */
let fogCv: HTMLCanvasElement | null = null;
/** 用户擦过的地方，归一化坐标烘到一张小图上，每帧重新挖掉。 */
let maskCv: HTMLCanvasElement | null = null;
let maskCtx: CanvasRenderingContext2D | null = null;
let condensation: HTMLCanvasElement | null = null;
let eraser: HTMLCanvasElement | null = null;
let edgeDot: HTMLCanvasElement | null = null;

function begin(): CanvasRenderingContext2D | null {
  if (!ctx) return null;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  return ctx;
}

function sizeCanvas(): void {
  const el = canvas.value;
  const box = wrap.value;
  if (!el || !box) return;
  const rect = box.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  W = rect.width;
  H = rect.height;
  DPR = Math.min(2, window.devicePixelRatio || 1);
  el.width = Math.round(W * DPR);
  el.height = Math.round(H * DPR);
  el.style.width = `${W}px`;
  el.style.height = `${H}px`;
  ctx = el.getContext('2d');

  const rc = rainCanvas.value;
  if (rc) {
    rc.width = Math.round(W * DPR);
    rc.height = Math.round(H * DPR);
    rc.style.width = `${W}px`;
    rc.style.height = `${H}px`;
    rainCtx = rc.getContext('2d');
  }

  const mw = Math.max(1, Math.ceil(W / 2));
  const mh = Math.max(1, Math.ceil(H / 2));
  maskCv = document.createElement('canvas');
  maskCv.width = mw;
  maskCv.height = mh;
  maskCtx = maskCv.getContext('2d');
  repaintMask();
}

/* ---------- 贴图 ---------- */

function condensationSprite(): HTMLCanvasElement {
  if (condensation) return condensation;
  const size = 64;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const g = cv.getContext('2d');
  if (!g) return cv;
  const c = size / 2;
  const r = size / 2 - 2;

  const lg = g.createLinearGradient(0, c - r, 0, c + r);
  lg.addColorStop(0, 'rgba(8,14,26,.3)');
  lg.addColorStop(0.34, 'rgba(20,30,48,.18)');
  lg.addColorStop(0.62, 'rgba(255,255,255,.07)');
  lg.addColorStop(0.86, 'rgba(255,255,255,.45)');
  lg.addColorStop(1, 'rgba(255,255,255,.1)');
  g.fillStyle = lg;
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fill();

  let rg = g.createRadialGradient(c, c + r * 0.42, 0, c, c + r * 0.42, r * 0.62);
  rg.addColorStop(0, 'rgba(255,255,255,.45)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg;
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fill();

  g.globalCompositeOperation = 'destination-in';
  const mg = g.createRadialGradient(c, c + r * 0.18, r * 0.72, c, c + r * 0.18, r * 1.16);
  mg.addColorStop(0, 'rgba(0,0,0,1)');
  mg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = mg;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'source-over';

  const cg = g.createLinearGradient(c - r, 0, c + r, 0);
  cg.addColorStop(0, 'rgba(255,255,255,0)');
  cg.addColorStop(0.45, 'rgba(255,255,255,.62)');
  cg.addColorStop(1, 'rgba(255,255,255,0)');
  g.strokeStyle = cg;
  g.lineWidth = r * 0.11;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(c, c, r * 0.84, Math.PI * 0.12, Math.PI * 0.88);
  g.stroke();

  rg = g.createRadialGradient(c - r * 0.3, c - r * 0.36, 0, c - r * 0.3, c - r * 0.36, r * 0.26);
  rg.addColorStop(0, 'rgba(255,255,255,.8)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, size, size);
  condensation = cv;
  return cv;
}

/** 软边橡皮，destination-out 用；比每步新建渐变便宜得多。 */
function eraserSprite(): HTMLCanvasElement {
  if (eraser) return eraser;
  const size = 128;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const g = cv.getContext('2d');
  if (!g) return cv;
  const c = size / 2;
  const rg = g.createRadialGradient(c, c, 0, c, c, c);
  rg.addColorStop(0, 'rgba(0,0,0,1)');
  rg.addColorStop(0.52, 'rgba(0,0,0,1)');
  rg.addColorStop(0.78, 'rgba(0,0,0,.72)');
  rg.addColorStop(0.93, 'rgba(0,0,0,.2)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg;
  g.beginPath();
  g.arc(c, c, c, 0, Math.PI * 2);
  g.fill();
  eraser = cv;
  return cv;
}

/* ---------- 雾面 ---------- */

function buildFogLayer(): HTMLCanvasElement | null {
  const img = image.value;
  if (!img || !img.complete || !img.naturalWidth || !W || !H) return null;
  const shrink = 1;
  const fw = Math.max(1, Math.round(W * shrink));
  const fh = Math.max(1, Math.round(H * shrink));
  const cv = document.createElement('canvas');
  cv.width = fw;
  cv.height = fh;
  const g = cv.getContext('2d');
  if (!g) return null;

  const cover = Math.max(fw / img.naturalWidth, fh / img.naturalHeight) * 1.12;
  const dw = img.naturalWidth * cover;
  const dh = img.naturalHeight * cover;
  const dx = (fw - dw) / 2;
  const dy = (fh - dh) / 2;

  const blur = Math.max(7, 30 * shrink);
  if ('filter' in (g as unknown as Record<string, unknown>)) {
    (g as unknown as { filter: string }).filter =
      `blur(${blur}px) saturate(1.2) brightness(0.84) contrast(1.03)`;
    g.drawImage(img, dx, dy, dw, dh);
    (g as unknown as { filter: string }).filter = 'none';
  } else {
    g.drawImage(img, dx, dy, dw, dh);
  }

  const veil = g.createLinearGradient(0, 0, fw, fh);
  veil.addColorStop(0, 'rgba(255,255,255,.31)');
  veil.addColorStop(0.45, 'rgba(252,253,255,.275)');
  veil.addColorStop(1, 'rgba(238,244,255,.315)');
  g.fillStyle = veil;
  g.fillRect(0, 0, fw, fh);

  const sheen = g.createLinearGradient(0, 0, 0, fh * 0.55);
  sheen.addColorStop(0, 'rgba(214,228,255,.13)');
  sheen.addColorStop(1, 'rgba(214,228,255,0)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, fw, fh * 0.55);

  drawCondensation(g, fw, fh, shrink);
  return cv;
}

function drawCondensation(g: CanvasRenderingContext2D, fw: number, fh: number, shrink: number): void {
  const sprite = condensationSprite();
  // 参考脚本的水珠是按侧边栏宽度调的；搬到大画面上要跟着放大，不然全是看不见的小点。
  const unit = Math.min(3, Math.max(1, Math.min(W, H) / 350)) * shrink * props.bead;
  const count = Math.min(4200, Math.max(320, Math.round((fw * fh) / 52)));
  g.save();
  for (let i = 0; i < count; i += 1) {
    const x = Math.random() * fw;
    const y = Math.random() * fh;
    const roll = Math.random();
    const r =
      (roll < 0.72 ? 0.4 + Math.random() * 0.85 : roll < 0.94 ? 1.1 + Math.random() * 1.5 : 2.4 + Math.random() * 2.2) *
      unit;
    if (r < 1.6) {
      g.fillStyle = `rgba(255,255,255,${(0.16 + Math.random() * 0.28).toFixed(3)})`;
      g.beginPath();
      g.arc(x, y, Math.max(0.5, r * 0.7), 0, Math.PI * 2);
      g.fill();
    } else {
      g.globalAlpha = 0.22 + Math.random() * 0.36;
      g.drawImage(sprite, x - r, y - r, r * 2, r * 2.15);
    }
  }
  g.restore();
}

function buildFog(): void {
  fogCv = buildFogLayer();
  const g = begin();
  if (!g || !fogCv) return;
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  g.drawImage(fogCv, 0, 0, W, H);
}

/** 换图时把当前画面（底图 + 雾面）拍一张盖在上面淡出，避免雾面硬切。 */
function captureSwitch(): void {
  const stage = wrap.value;
  const glass = canvas.value;
  const img = image.value;
  if (!stage || !W || !H || !img || !img.complete || !img.naturalWidth) return;
  try {
    const cv = document.createElement('canvas');
    cv.width = Math.round(W);
    cv.height = Math.round(H);
    const g = cv.getContext('2d');
    if (!g) return;
    const cover = Math.max(W / img.naturalWidth, H / img.naturalHeight);
    const dw = img.naturalWidth * cover;
    const dh = img.naturalHeight * cover;
    g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    if (glass) g.drawImage(glass, 0, 0, W, H);
    cv.className = 'bba-voice-stage-snap';
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
    stage.appendChild(cv);
    void cv.offsetWidth;
    requestAnimationFrame(() => {
      cv.style.opacity = '0';
    });
    window.setTimeout(() => cv.remove(), 620);
  } catch {
    /* 快照失败不影响换图 */
  }
}

function drawBase(): void {
  const g = begin();
  if (!g) return;
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  if (!props.src) {
    edgeDots = [];
    clearRain();
    ready.value = true;
    stopRain();
    return;
  }
  if (props.glass === false) {
    edgeDots = [];
    clearRain();
    ready.value = true;
    stopRain();
    return;
  }
  buildFog();
  edgeDots = [];
  for (const stroke of strokes) {
    softErase(stroke.x * W, stroke.y * H, stroke.r * Math.min(W, H));
    paintEdgeDots(stroke.x * W, stroke.y * H, stroke.r * Math.min(W, H));
  }
  clearRain();
  drawEdgeDots();
  ready.value = true;
  resetDrops();
  startRain();
}

/* ---------- 擦拭 ---------- */

function softErase(x: number, y: number, radius: number): void {
  const g = begin();
  if (!g) return;
  g.save();
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(eraserSprite(), x - radius, y - radius, radius * 2, radius * 2);
  g.restore();
}

function repaintMask(): void {
  if (!maskCtx || !maskCv) return;
  const mw = maskCv.width;
  const mh = maskCv.height;
  maskCtx.setTransform(1, 0, 0, 1, 0, 0);
  maskCtx.clearRect(0, 0, mw, mh);
  for (const stroke of strokes) {
    const x = stroke.x * mw;
    const y = stroke.y * mh;
    const r = stroke.r * Math.min(mw, mh);
    const rg = maskCtx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(0,0,0,1)');
    rg.addColorStop(0.75, 'rgba(0,0,0,1)');
    rg.addColorStop(0.93, 'rgba(0,0,0,.55)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    maskCtx.fillStyle = rg;
    maskCtx.beginPath();
    maskCtx.arc(x, y, r, 0, Math.PI * 2);
    maskCtx.fill();
  }
}

function paintMaskDot(x: number, y: number, radius: number): void {
  if (!maskCtx || !maskCv) return;
  const x0 = (x / W) * maskCv.width;
  const y0 = (y / H) * maskCv.height;
  const r0 = (radius / Math.min(W, H)) * Math.min(maskCv.width, maskCv.height);
  const rg = maskCtx.createRadialGradient(x0, y0, 0, x0, y0, r0);
  rg.addColorStop(0, 'rgba(0,0,0,1)');
  rg.addColorStop(0.75, 'rgba(0,0,0,1)');
  rg.addColorStop(0.93, 'rgba(0,0,0,.55)');
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  maskCtx.fillStyle = rg;
  maskCtx.beginPath();
  maskCtx.arc(x0, y0, r0, 0, Math.PI * 2);
  maskCtx.fill();
}

function paintEdgeDots(x: number, y: number, radius: number): void {
  for (let i = 0; i < 3; i += 1) {
    const side = i % 2 === 0 ? -1 : 1;
    const angle = Math.random() * Math.PI * 2;
    edgeDots.push({
      x: x + side * radius * (0.98 + Math.random() * 0.06),
      y: y + Math.sin(angle) * radius * 0.55,
      r: Math.max(0.7, 0.8 + Math.random() * 1.6),
    });
  }
  if (edgeDots.length > 260) edgeDots = edgeDots.slice(-260);
}

function edgeDotSprite(): HTMLCanvasElement {
  if (edgeDot) return edgeDot;
  const size = 32;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const g = cv.getContext('2d');
  if (!g) return cv;
  const c = size / 2;
  const rg = g.createRadialGradient(c - 2, c - 2, 0, c, c, c);
  rg.addColorStop(0, 'rgba(255,255,255,.95)');
  rg.addColorStop(0.45, 'rgba(232,244,255,.5)');
  rg.addColorStop(0.8, 'rgba(214,234,255,.16)');
  rg.addColorStop(1, 'rgba(20,30,45,0)');
  g.fillStyle = rg;
  g.beginPath();
  g.arc(c, c, c, 0, Math.PI * 2);
  g.fill();
  edgeDot = cv;
  return cv;
}

function drawEdgeDots(): void {
  if (!rainCtx || !edgeDots.length) return;
  rainCtx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const sprite = edgeDotSprite();
  rainCtx.save();
  rainCtx.globalAlpha = 0.42;
  for (const dot of edgeDots) {
    const r = dot.r;
    rainCtx.drawImage(sprite, dot.x - r, dot.y - r, r * 2, r * 2);
  }
  rainCtx.restore();
}

function eraseAt(x: number, y: number, radius: number, record = true): void {
  if (!ctx) return;
  softErase(x, y, radius);
  if (!record) return;
  strokes.push({ x: x / W, y: y / H, r: radius / Math.min(W, H) });
  if (strokes.length > 600) strokes = strokes.slice(-600);
  paintMaskDot(x, y, radius);
  paintEdgeDots(x, y, radius);
}

function pointFrom(event: PointerEvent): { x: number; y: number } {
  const el = canvas.value;
  if (!el) return { x: 0, y: 0 };
  const rect = el.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function brushRadius(): number {
  return Math.max(18, Math.min(W, H) * 0.045);
}

function eraseAtPoint(point: { x: number; y: number }): void {
  eraseAt(point.x, point.y, brushRadius());
}

function onPointerDown(event: PointerEvent): void {
  if (!ready.value) return;
  drawing = true;
  lastPoint = pointFrom(event);
  downPoint = lastPoint;
  downAt = performance.now();
  try {
    canvas.value?.setPointerCapture?.(event.pointerId);
  } catch {
    /* 合成事件/部分浏览器没有捕获能力，不影响擦除 */
  }
  eraseAtPoint(lastPoint);
}

function onPointerMove(event: PointerEvent): void {
  if (!drawing || !ready.value) return;
  const point = pointFrom(event);
  if (!lastPoint) {
    lastPoint = point;
    eraseAtPoint(point);
    return;
  }
  const dx = point.x - lastPoint.x;
  const dy = point.y - lastPoint.y;
  const distance = Math.hypot(dx, dy);
  const step = Math.max(5, 10);
  const count = Math.min(48, Math.ceil(distance / step));
  for (let i = 1; i <= count; i += 1) {
    eraseAtPoint({ x: lastPoint.x + (dx * i) / count, y: lastPoint.y + (dy * i) / count });
  }
  lastPoint = point;
}

function onPointerUp(event: PointerEvent): void {
  const wasDrawing = drawing;
  drawing = false;
  lastPoint = null;
  if (!wasDrawing || !downPoint) return;
  const point = pointFrom(event);
  const moved = Math.hypot(point.x - downPoint.x, point.y - downPoint.y);
  const quick = performance.now() - downAt < 420;
  downPoint = null;
  drawEdgeDots();
  // 轻点一下：擦一小块，同时让背景 duang 一下。
  if (moved < 8 && quick) emit('tap');
}

/* ---------- 雨珠：在雾面上滑，滑过的路会变清楚 ---------- */

function unitSize(): number {
  return Math.min(3, Math.max(1, Math.min(W, H) / 350)) * props.bead;
}

function newDrop(initial: boolean): Drop {
  const u = unitSize();
  const big = Math.random() < 0.4;
  const r = (big ? 2.6 + Math.random() * 3.1 : 1.5 + Math.random() * 1.7) * u;
  return {
    x: Math.random() * W,
    y: initial ? Math.random() * H : -r * 6,
    r,
    vy: 0,
    phase: Math.random() * Math.PI * 2,
    drift: (Math.random() - 0.5) * 9,
    stall: Math.random() * 2.4,
    alpha: 0.62 + Math.random() * 0.32,
  };
}

function resetDrops(): void {
  drops = [];
  if (!W || !H) return;
  const count = Math.max(9, Math.min(20, Math.round((W * H) / 64000)));
  for (let i = 0; i < count; i += 1) drops.push(newDrop(true));
}

function drawBead(x: number, y: number, r: number, alpha: number): void {
  if (!rainCtx) return;
  rainCtx.setTransform(DPR, 0, 0, DPR, 0, 0);
  rainCtx.save();
  rainCtx.globalAlpha = alpha;
  rainCtx.drawImage(condensationSprite(), x - r, y - r * 1.04, r * 2, r * 2.12);
  rainCtx.restore();
}

function eraseTrail(x0: number, y0: number, x1: number, y1: number, r: number): void {
  const distance = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(distance / Math.max(1.4, r * 0.7)));
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    softErase(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r * 1.22);
  }
}

function stepRain(dt: number): void {
  for (const drop of drops) {
    if (drop.stall > 0) {
      drop.stall -= dt;
      continue;
    }
    drop.vy = Math.min(drop.vy + 30 * dt, 11 + drop.r * 4);
    if (Math.random() < 0.32 * dt) {
      drop.stall = 0.35 + Math.random() * 2.4;
      drop.vy = 0;
      continue;
    }
    const nx = drop.x + Math.sin(drop.y / 22 + drop.phase) * 6 * dt + drop.drift * dt;
    const ny = drop.y + drop.vy * dt;
    if (ny - drop.y > 0.15) {
      eraseTrail(drop.x, drop.y, nx, ny, drop.r);
      drawBead(nx, ny, drop.r, drop.alpha);
    }
    drop.x = nx;
    drop.y = ny;
    if (drop.y - drop.r * 6 > H || drop.x < -30 || drop.x > W + 30) Object.assign(drop, newDrop(false));
  }
}

/** 雾慢慢凝回来；擦过的地方用 mask 重新挖空，所以一直保持清楚。 */
function restoreFog(dt: number): void {
  const g = begin();
  if (!g || !fogCv) return;
  g.save();
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = Math.min(0.05, dt * 0.11);
  g.drawImage(fogCv, 0, 0, W, H);
  g.globalAlpha = 1;
  if (maskCv) {
    g.globalCompositeOperation = 'destination-out';
    g.drawImage(maskCv, 0, 0, W, H);
  }
  g.restore();
}

function clearRain(): void {
  if (!rainCtx) return;
  rainCtx.setTransform(1, 0, 0, 1, 0, 0);
  rainCtx.clearRect(0, 0, rainCtx.canvas.width, rainCtx.canvas.height);
}

function loop(now: number): void {
  raf = 0;
  if (!ready.value || failed.value) return;
  const dt = lastTick ? Math.min(0.08, Math.max(0, (now - lastTick) / 1000)) : 0.033;
  lastTick = now;
  clearRain();
  // 起雾很慢，没必要每帧都整张盖一遍；两帧一次省一半填充率。
  frameCount += 1;
  if (frameCount % 2 === 0) restoreFog(dt * 2);
  drawEdgeDots();
  stepRain(dt);
  raf = requestAnimationFrame(loop);
}

function startRain(): void {
  if (props.rain === false || props.glass === false) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  if (rainCanvas.value && !rainCtx) sizeCanvas();
  if (raf) return;
  lastTick = performance.now();
  raf = requestAnimationFrame(loop);
}

function stopRain(): void {
  cancelAnimationFrame(raf);
  raf = 0;
}

function reset(): void {
  strokes = [];
  edgeDots = [];
  repaintMask();
  drawBase();
}

function onImageLoad(): void {
  failed.value = false;
  sizeCanvas();
  drawBase();
}

function onImageError(): void {
  failed.value = true;
}

watch(
  () => props.src,
  src => {
    if (src) captureSwitch();
    strokes = [];
    edgeDots = [];
    ready.value = false;
    failed.value = false;
    stopRain();
    if (!src) drawBase();
  },
);

watch(
  () => props.rain,
  enabled => {
    if (enabled === false) stopRain();
    else startRain();
  },
);

watch(
  () => props.glass,
  () => {
    sizeCanvas();
    drawBase();
  },
);

watch(
  () => props.bead,
  () => {
    sizeCanvas();
    drawBase();
  },
);

onMounted(() => {
  sizeCanvas();
  // 图片进过缓存时 load 可能早于挂载，这里补画一次，避免雾面空着。
  drawBase();
  if (typeof ResizeObserver !== 'undefined' && wrap.value) {
    observer = new ResizeObserver(() => {
      sizeCanvas();
      drawBase();
    });
    observer.observe(wrap.value);
  }
  window.addEventListener('resize', onResize);
});

function onResize(): void {
  sizeCanvas();
  drawBase();
}

onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
  stopRain();
  window.removeEventListener('resize', onResize);
});

defineExpose({ reset });
</script>

<template>
  <div ref="wrap" class="bba-voice-stage" :class="{ 'is-empty': !src || failed }">
    <img
      v-if="src"
      :key="src"
      ref="image"
      class="bba-voice-stage-img"
      :src="src"
      alt=""
      decoding="async"
      @load="onImageLoad"
      @error="onImageError"
    />
    <canvas
      v-if="!failed"
      ref="canvas"
      class="bba-voice-stage-canvas"
      @pointerdown.prevent="onPointerDown"
      @pointermove.prevent="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onPointerUp"
    />
    <canvas
      v-if="!failed"
      ref="rainCanvas"
      class="bba-voice-rain"
      aria-hidden="true"
    />
    <div v-if="!src" class="bba-voice-stage-empty">
      <span>还没有背景图</span>
      <small>生成背景后，可以在这里擦开毛玻璃</small>
    </div>
  </div>
</template>

<style scoped>
.bba-voice-stage {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: radial-gradient(120% 90% at 50% 10%, #2a2433 0%, #0f0d14 70%);
  touch-action: none;
  user-select: none;
  isolation: isolate;
}
.bba-voice-stage::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  box-shadow:
    inset 0 0 90px rgba(0, 0, 0, 0.34),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
}
.bba-voice-stage-img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  z-index: 0;
}
.bba-voice-stage-snap {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.46s ease;
}
.bba-voice-stage-canvas {
  position: absolute;
  inset: 0;
  display: block;
  cursor: grab;
  touch-action: none;
  z-index: 1;
}
.bba-voice-stage-canvas:active {
  cursor: grabbing;
}
.bba-voice-rain {
  position: absolute;
  inset: 0;
  display: block;
  z-index: 2;
  pointer-events: none;
}
.bba-voice-stage-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: rgba(255, 255, 255, 0.55);
  font-size: 13px;
  text-align: center;
  padding: 20px;
}
.bba-voice-stage-empty small {
  font-size: 11px;
  color: rgba(255, 255, 255, 0.34);
}
</style>
