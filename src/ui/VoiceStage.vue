<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import GlassRain from './GlassRain.vue';

/**
 * 毛玻璃擦拭：上层是一张模糊+压暗的 canvas，下层是清晰原图。
 * 手指/鼠标擦过的地方把 canvas 擦成透明，就露出清晰图。
 * 轨迹按归一化坐标保存，尺寸变化后重放，不会因为转屏/窗口变化丢掉已擦区域。
 */
const props = defineProps<{
  src: string;
  /** 没有背景图时也保持舞台比例，避免布局跳动。 */
  active?: boolean;
  /** 玻璃雨滴层，默认开；用户可在控制栏关掉。 */
  rain?: boolean;
}>();

const wrap = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const image = ref<HTMLImageElement>();
const ready = ref(false);
const failed = ref(false);

interface Stroke {
  x: number;
  y: number;
  r: number;
}

let strokes: Stroke[] = [];
let drawing = false;
let lastPoint: { x: number; y: number } | null = null;
let observer: ResizeObserver | null = null;
let dpr = 1;

function sizeCanvas(): void {
  const el = canvas.value;
  const box = wrap.value;
  if (!el || !box) return;
  const rect = box.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  el.width = Math.round(rect.width * dpr);
  el.height = Math.round(rect.height * dpr);
  el.style.width = `${rect.width}px`;
  el.style.height = `${rect.height}px`;
}

function drawBase(): void {
  const el = canvas.value;
  const img = image.value;
  if (!el || !img || !img.complete || !img.naturalWidth) return;
  const ctx = el.getContext('2d');
  if (!ctx) return;
  const w = el.width;
  const h = el.height;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, w, h);

  // 等比铺满，并多画 14% 的余量：大半径模糊不会在边缘露出透明/黑边。
  const overscan = 1.14;
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight) * overscan;
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  const dx = (w - dw) / 2;
  const dy = (h - dh) / 2;

  const supportsCanvasFilter = 'filter' in (ctx as unknown as Record<string, unknown>);
  if (supportsCanvasFilter) {
    // 更接近真实毛玻璃：强模糊 + 稍微提饱和 + 压暗，再叠一层很轻的冷色/高光。
    (ctx as unknown as { filter: string }).filter =
      'blur(26px) saturate(1.24) brightness(0.68) contrast(1.05)';
    ctx.drawImage(img, dx, dy, dw, dh);
    (ctx as unknown as { filter: string }).filter = 'none';
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    const tint = ctx.createLinearGradient(0, 0, w, h);
    tint.addColorStop(0, 'rgba(226, 236, 255, 0.055)');
    tint.addColorStop(0.45, 'rgba(255, 255, 255, 0.018)');
    tint.addColorStop(1, 'rgba(32, 26, 48, 0.11)');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, w, h);
    // 一层很薄的雾，让底图从「模糊照片」变成「玻璃」。
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    el.style.filter = 'none';
  } else {
    // 少数浏览器没有 CanvasRenderingContext2D.filter：退回 CSS 滤镜。
    ctx.drawImage(img, dx, dy, dw, dh);
    el.style.filter = 'blur(26px) saturate(1.24) brightness(0.68) contrast(1.05)';
  }

  // 冷凝水：雾面不是一块纯色，上面要有一层细密的小水珠，擦掉才会露出清晰的图。
  drawCondensation(w, h);

  // 重放已擦轨迹
  for (const stroke of strokes) eraseAt(stroke.x * w, stroke.y * h, stroke.r * Math.min(w, h), false);
  for (const stroke of strokes) drawEdgeBeads(stroke.x * w, stroke.y * h, stroke.r * Math.min(w, h));
  ready.value = true;
}

function drawCondensation(w: number, h: number): void {
  const el = canvas.value;
  const ctx = el?.getContext('2d');
  if (!ctx) return;
  const count = Math.min(900, Math.max(120, Math.round((w * h) / 2800)));
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = Math.random() < 0.82 ? 0.4 + Math.random() * 1.1 : 1.4 + Math.random() * 1.9;
    ctx.fillStyle = `rgba(255,255,255,${(0.08 + Math.random() * 0.16).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    if (r > 1.3) {
      ctx.fillStyle = 'rgba(18, 28, 42, 0.08)';
      ctx.beginPath();
      ctx.arc(x + r * 0.2, y + r * 0.3, r * 0.75, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawEdgeBeads(x: number, y: number, radius: number): void {
  const el = canvas.value;
  const ctx = el?.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.globalAlpha = 0.5;
  for (const side of [-1, 1]) {
    const bx = x + side * radius * 1.02;
    const by = y + (Math.random() - 0.5) * radius * 0.4;
    const r = Math.max(0.7, dpr * (0.9 + Math.random() * 1.2));
    const gradient = ctx.createRadialGradient(bx - r * 0.25, by - r * 0.3, 0, bx, by, r);
    gradient.addColorStop(0, 'rgba(255,255,255,.8)');
    gradient.addColorStop(0.6, 'rgba(220,238,255,.28)');
    gradient.addColorStop(1, 'rgba(20,30,45,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function eraseAt(x: number, y: number, radius: number, record = true): void {
  const el = canvas.value;
  if (!el) return;
  const ctx = el.getContext('2d');
  if (!ctx) return;
  const w = el.width;
  const h = el.height;
  if (record) strokes.push({ x: x / w, y: y / h, r: radius / Math.min(w, h) });
  if (strokes.length > 600) strokes = strokes.slice(-600);

  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, 'rgba(0,0,0,1)');
  gradient.addColorStop(0.52, 'rgba(0,0,0,0.98)');
  gradient.addColorStop(0.76, 'rgba(0,0,0,0.72)');
  gradient.addColorStop(0.92, 'rgba(0,0,0,0.22)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  if (record) drawEdgeBeads(x, y, radius);
}

function pointFrom(event: PointerEvent): { x: number; y: number } {
  const el = canvas.value;
  if (!el) return { x: 0, y: 0 };
  const rect = el.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function eraseAtPoint(point: { x: number; y: number }): void {
  const el = canvas.value;
  if (!el) return;
  const radius = Math.max(28 * dpr, Math.min(el.width, el.height) * 0.09);
  eraseAt(point.x * (el.width / (el.getBoundingClientRect().width || 1)), point.y * (el.height / (el.getBoundingClientRect().height || 1)), radius);
}

function onPointerDown(event: PointerEvent): void {
  if (!ready.value) return;
  drawing = true;
  lastPoint = pointFrom(event);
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
  // 两点之间补点，快速划动也不会断成一串圆
  const dx = point.x - lastPoint.x;
  const dy = point.y - lastPoint.y;
  const distance = Math.hypot(dx, dy);
  const step = Math.max(6, 12 * dpr);
  const count = Math.min(40, Math.ceil(distance / step));
  for (let i = 1; i <= count; i += 1) {
    eraseAtPoint({ x: lastPoint.x + (dx * i) / count, y: lastPoint.y + (dy * i) / count });
  }
  lastPoint = point;
}

function onPointerUp(): void {
  drawing = false;
  lastPoint = null;
}

function reset(): void {
  strokes = [];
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
  () => {
    strokes = [];
    ready.value = false;
    failed.value = false;
  },
);

onMounted(() => {
  sizeCanvas();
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
  window.removeEventListener('resize', onResize);
});

defineExpose({ reset });
</script>

<template>
  <div ref="wrap" class="bba-voice-stage" :class="{ 'is-empty': !src || failed }">
    <Transition name="bba-voice-bg">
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
    </Transition>
    <canvas
      v-if="src && !failed"
      ref="canvas"
      class="bba-voice-stage-canvas"
      @pointerdown.prevent="onPointerDown"
      @pointermove.prevent="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onPointerUp"
    />
    <div v-if="src && !failed" class="bba-voice-stage-glass" aria-hidden="true" />
    <GlassRain v-if="src && !failed && rain !== false" />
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
/* 毛玻璃的质感层：细颗粒 + 斜向高光 + 非常慢的扫光；不参与擦拭，只做表面质感。 */
.bba-voice-stage-glass {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background-image:
    radial-gradient(120% 90% at 16% 0%, rgba(255, 255, 255, 0.08), transparent 48%),
    linear-gradient(135deg, rgba(255, 255, 255, 0.04), transparent 34%, rgba(255, 255, 255, 0.015) 62%, transparent),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.86' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='.62'/%3E%3C/svg%3E");
  background-size: auto, auto, 180px 180px;
  mix-blend-mode: soft-light;
  opacity: 0.42;
}
.bba-voice-stage-glass::after {
  content: '';
  position: absolute;
  inset: -30% -45%;
  background: linear-gradient(
    112deg,
    transparent 36%,
    rgba(255, 255, 255, 0.1) 47%,
    rgba(255, 255, 255, 0.035) 53%,
    transparent 64%
  );
  mix-blend-mode: screen;
  opacity: 0.55;
  transform: translateX(-32%);
  animation: bba-glass-sheen 11s ease-in-out infinite;
}
@keyframes bba-glass-sheen {
  0%,
  100% {
    transform: translateX(-32%);
  }
  50% {
    transform: translateX(32%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .bba-voice-stage-glass::after {
    animation: none;
    opacity: 0.25;
  }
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
.bba-voice-bg-enter-active,
.bba-voice-bg-leave-active {
  transition: opacity 0.38s ease;
}
.bba-voice-bg-enter-from,
.bba-voice-bg-leave-to {
  opacity: 0;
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
