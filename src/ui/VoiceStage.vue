<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

/**
 * 毛玻璃擦拭：上层是一张模糊+压暗的 canvas，下层是清晰原图。
 * 手指/鼠标擦过的地方把 canvas 擦成透明，就露出清晰图。
 * 轨迹按归一化坐标保存，尺寸变化后重放，不会因为转屏/窗口变化丢掉已擦区域。
 */
const props = defineProps<{
  src: string;
  /** 没有背景图时也保持舞台比例，避免布局跳动。 */
  active?: boolean;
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

  // 等比铺满
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  const dx = (w - dw) / 2;
  const dy = (h - dh) / 2;

  const supportsCanvasFilter = 'filter' in (ctx as unknown as Record<string, unknown>);
  if (supportsCanvasFilter) {
    (ctx as unknown as { filter: string }).filter = 'blur(16px) brightness(0.68) saturate(0.92)';
    ctx.drawImage(img, dx, dy, dw, dh);
    (ctx as unknown as { filter: string }).filter = 'none';
    el.style.filter = 'none';
  } else {
    // 少数浏览器没有 CanvasRenderingContext2D.filter：退回 CSS 滤镜。
    ctx.drawImage(img, dx, dy, dw, dh);
    el.style.filter = 'blur(16px) brightness(0.68) saturate(0.92)';
  }

  // 重放已擦轨迹
  for (const stroke of strokes) eraseAt(stroke.x * w, stroke.y * h, stroke.r * Math.min(w, h), false);
  ready.value = true;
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
  gradient.addColorStop(0.65, 'rgba(0,0,0,0.92)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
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
