<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { VoiceHotspot } from '@/core/voiceApi';

/**
 * 局部动效舞台：只有一张清晰图，没有毛玻璃。
 *
 * 做法不是 WebGL 网格，而是「同一张图的软边局部副本」：
 * - 每个选区是一块和底图完全对齐的方形贴片，用径向遮罩把边缘羽化；
 * - 静止时它和底图逐像素重合，看不出来；
 * - 摇动时贴片绕选区中心轻微缩放 + 位移，边界被羽化藏住，看起来就是那块肉在动；
 * - 抽插时贴片沿轴线来回平移，按住可以拖着走，松手弹回去。
 *
 * 这样不用重写整套渲染，也不会有网格接缝。
 */
const props = defineProps<{
  src: string;
  hotspots: VoiceHotspot[];
  editable: boolean;
  selected: string | null;
  playing: boolean;
  strength: number;
  interval: number;
}>();

const emit = defineEmits<{
  (e: 'update:selected', value: string | null): void;
  (e: 'place', x: number, y: number): void;
  (e: 'move', id: string, x: number, y: number): void;
}>();

const box = ref<HTMLElement>();
const W = ref(0);
const H = ref(0);
const natural = ref({ w: 0, h: 0 });
const layers = new Map<string, HTMLElement>();

const cover = computed(() => {
  const nw = natural.value.w || 1;
  const nh = natural.value.h || 1;
  const scale = Math.max(W.value / nw, H.value / nh);
  const dw = nw * scale;
  const dh = nh * scale;
  return { dw, dh, ox: (dw - W.value) / 2, oy: (dh - H.value) / 2 };
});

function setLayer(id: string, el: unknown): void {
  if (el instanceof HTMLElement) layers.set(id, el);
  else layers.delete(id);
}

function patchStyle(h: VoiceHotspot): Record<string, string> {
  const size = Math.max(48, h.r * 2 * W.value);
  const left = h.x * W.value - size / 2;
  const top = h.y * H.value - size / 2;
  const c = cover.value;
  return {
    left: `${left.toFixed(1)}px`,
    top: `${top.toFixed(1)}px`,
    width: `${size.toFixed(1)}px`,
    height: `${size.toFixed(1)}px`,
    backgroundImage: `url("${props.src}")`,
    backgroundSize: `${c.dw.toFixed(1)}px ${c.dh.toFixed(1)}px`,
    backgroundPosition: `${(-(left + c.ox)).toFixed(1)}px ${(-(top + c.oy)).toFixed(1)}px`,
    WebkitMaskImage: 'radial-gradient(circle closest-side, #000 0 58%, transparent 82%)',
    maskImage: 'radial-gradient(circle closest-side, #000 0 58%, transparent 82%)',
  };
}

function markerStyle(h: VoiceHotspot): Record<string, string> {
  const size = Math.max(48, h.r * 2 * W.value);
  return {
    left: `${(h.x * W.value).toFixed(1)}px`,
    top: `${(h.y * H.value).toFixed(1)}px`,
    width: `${size.toFixed(1)}px`,
    height: `${size.toFixed(1)}px`,
    marginLeft: `${(-size / 2).toFixed(1)}px`,
    marginTop: `${(-size / 2).toFixed(1)}px`,
  };
}

/* ---------- 弹簧 ---------- */

interface Spring {
  a: number;
  va: number;
  phase: number;
  manual: number;
  vmanual: number;
  dragging: boolean;
}

const springs = new Map<string, Spring>();
let raf = 0;
let last = 0;
let autoTimer = 0;
let reduced = false;

function springOf(id: string): Spring {
  let s = springs.get(id);
  if (!s) {
    s = { a: 0, va: 0, phase: Math.random() * Math.PI * 2, manual: 0, vmanual: 0, dragging: false };
    springs.set(id, s);
  }
  return s;
}

function kick(id: string, power = 1): void {
  const s = springOf(id);
  s.va += 2.2 * Math.max(0.2, power) * props.strength;
  wake();
}

function applyTransform(h: VoiceHotspot, s: Spring): void {
  const el = layers.get(h.id);
  if (!el) return;
  const size = Math.max(48, h.r * 2 * W.value);
  if (h.type === 'wobble') {
    const a = s.a;
    const dx = 0;
    const dy = -a * size * 0.03;
    const sc = 1 + a * 0.22;
    el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sc.toFixed(4)}, ${sc.toFixed(4)})`;
  } else {
    const ax = h.ax ?? 0;
    const ay = h.ay ?? -1;
    const travel = s.manual * size * 0.2;
    el.style.transform = `translate3d(${(ax * travel).toFixed(2)}px, ${(ay * travel).toFixed(2)}px, 0)`;
  }
}

function frame(now: number): void {
  raf = 0;
  const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0.016;
  last = now;
  let alive = false;

  for (const h of props.hotspots) {
    const s = springOf(h.id);
    if (h.type === 'wobble') {
      s.va += -s.a * 62 * dt;
      s.va *= Math.exp(-dt * 4.2);
      s.a += s.va * dt;
      if (Math.abs(s.a) > 0.0008 || Math.abs(s.va) > 0.0008) alive = true;
      else {
        s.a = 0;
        s.va = 0;
      }
      applyTransform(h, s);
    } else {
      if (props.playing && !s.dragging) s.phase += dt * Math.PI * 2 * 1.15;
      const oscillate = props.playing && !s.dragging ? Math.sin(s.phase) * 0.5 : 0;
      const target = s.dragging ? s.manual : s.manual * 0.9;
      s.manual = target;
      const total = s.manual + oscillate;
      const el = layers.get(h.id);
      if (el) {
        const ax = h.ax ?? 0;
        const ay = h.ay ?? -1;
        const size = Math.max(48, h.r * 2 * W.value);
        const travel = total * size * 0.2;
        el.style.transform = `translate3d(${(ax * travel).toFixed(2)}px, ${(ay * travel).toFixed(2)}px, 0)`;
      }
      if (props.playing || Math.abs(s.manual) > 0.001) alive = true;
    }
  }

  if (alive) raf = requestAnimationFrame(frame);
  else last = 0;
}

function wake(): void {
  if (reduced || raf) return;
  last = 0;
  raf = requestAnimationFrame(frame);
}

/* ---------- 自动触发 ---------- */

function schedule(): void {
  clearTimeout(autoTimer);
  autoTimer = 0;
  if (reduced || props.editable || !props.hotspots.length) return;
  const wobbles = props.hotspots.filter(h => h.type === 'wobble');
  if (!wobbles.length) return;
  const sec = Math.max(2, props.interval || 9);
  autoTimer = window.setTimeout(() => {
    if (!document.hidden && !props.editable) {
      const target = wobbles[Math.floor(Math.random() * wobbles.length)];
      kick(target.id, 1);
    }
    schedule();
  }, sec * 1000 * (0.75 + Math.random() * 0.5));
}

/* ---------- 指针 ---------- */

let drag: { id: string; startX: number; startY: number; moved: boolean; ox: number; oy: number } | null = null;

function pointOf(event: PointerEvent): { x: number; y: number } {
  const rect = box.value?.getBoundingClientRect();
  if (!rect) return { x: 0, y: 0 };
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function hitTest(px: number, py: number): VoiceHotspot | null {
  for (let i = props.hotspots.length - 1; i >= 0; i -= 1) {
    const h = props.hotspots[i];
    const dx = px - h.x * W.value;
    const dy = py - h.y * H.value;
    if (Math.hypot(dx, dy) <= h.r * W.value) return h;
  }
  return null;
}

function onSurfaceDown(event: PointerEvent): void {
  const p = pointOf(event);
  if (props.editable) {
    const hit = hitTest(p.x, p.y);
    if (hit) {
      emit('update:selected', hit.id);
      return;
    }
    emit('place', p.x / W.value, p.y / H.value);
    return;
  }
  const hit = hitTest(p.x, p.y);
  if (!hit) return;
  if (hit.type === 'thrust') {
    const s = springOf(hit.id);
    s.dragging = true;
    drag = { id: hit.id, startX: p.x, startY: p.y, moved: false, ox: s.manual, oy: 0 };
    wake();
  } else {
    kick(hit.id, 0.9);
  }
}

function onSurfaceMove(event: PointerEvent): void {
  if (!drag) return;
  const p = pointOf(event);
  const h = props.hotspots.find(item => item.id === drag?.id);
  if (!h) return;
  const s = springOf(h.id);
  const ax = h.ax ?? 0;
  const ay = h.ay ?? -1;
  const size = Math.max(48, h.r * 2 * W.value);
  const proj = (p.x - drag.startX) * ax + (p.y - drag.startY) * ay;
  s.manual = Math.max(-1.6, Math.min(1.6, drag.ox + proj / (size * 0.2)));
  drag.moved = true;
  wake();
}

function onSurfaceUp(): void {
  if (drag) {
    const s = springOf(drag.id);
    s.dragging = false;
    const id = drag.id;
    drag = null;
    // 松手回弹：手动位移快速收回到 0，自动往复接手。
    const spring = springOf(id);
    const start = spring.manual;
    const t0 = performance.now();
    const ease = () => {
      const t = Math.min(1, (performance.now() - t0) / 260);
      spring.manual = start * (1 - t) * (1 - t);
      if (t < 1) requestAnimationFrame(ease);
    };
    ease();
    wake();
  }
}

/* ---------- 编辑器：拖标记 ---------- */

function onMarkerDown(event: PointerEvent, h: VoiceHotspot): void {
  if (!props.editable) return;
  emit('update:selected', h.id);
  const p = pointOf(event);
  const marker = event.currentTarget as HTMLElement;
  marker.setPointerCapture?.(event.pointerId);
  drag = { id: h.id, startX: p.x, startY: p.y, moved: false, ox: h.x, oy: h.y };
  event.preventDefault();
}

function onMarkerMove(event: PointerEvent): void {
  if (!drag || !props.editable) return;
  const p = pointOf(event);
  emit('move', drag.id, Math.min(1, Math.max(0, p.x / W.value)), Math.min(1, Math.max(0, p.y / H.value)));
  if (Math.abs(p.x - drag.startX) + Math.abs(p.y - drag.startY) > 3) drag.moved = true;
}

function onMarkerUp(event: PointerEvent): void {
  if (!drag) return;
  const marker = event.currentTarget as HTMLElement;
  marker.releasePointerCapture?.(event.pointerId);
  drag = null;
}

/* ---------- 尺寸 ---------- */

function measure(): void {
  const rect = box.value?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return;
  W.value = rect.width;
  H.value = rect.height;
}

function onLoad(event: Event): void {
  const img = event.target as HTMLImageElement;
  natural.value = { w: img.naturalWidth, h: img.naturalHeight };
  measure();
}

let observer: ResizeObserver | null = null;

onMounted(() => {
  reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  measure();
  if (typeof ResizeObserver !== 'undefined' && box.value) {
    observer = new ResizeObserver(() => measure());
    observer.observe(box.value);
  }
  schedule();
});

onBeforeUnmount(() => {
  clearTimeout(autoTimer);
  cancelAnimationFrame(raf);
  raf = 0;
  observer?.disconnect();
});

watch(
  () => [props.interval, props.editable, props.hotspots.length],
  () => schedule(),
);

watch(
  () => props.playing,
  playing => {
    if (playing) wake();
  },
);

defineExpose({ kick, wake });
</script>

<template>
  <div ref="box" class="bba-local">
    <img v-if="src" class="bba-local-img" :src="src" alt="" decoding="async" @load="onLoad" />
    <div
      v-for="h in hotspots"
      :key="h.id"
      :ref="el => setLayer(h.id, el)"
      class="bba-local-patch"
      :style="patchStyle(h)"
    />
    <div
      class="bba-local-surface"
      @pointerdown="onSurfaceDown"
      @pointermove="onSurfaceMove"
      @pointerup="onSurfaceUp"
      @pointercancel="onSurfaceUp"
    />
    <template v-if="editable">
      <div
        v-for="h in hotspots"
        :key="`m-${h.id}`"
        class="bba-local-marker"
        :class="{ 'is-on': selected === h.id, 'is-thrust': h.type === 'thrust' }"
        :style="markerStyle(h)"
        @pointerdown.stop="onMarkerDown($event, h)"
        @pointermove.stop="onMarkerMove"
        @pointerup.stop="onMarkerUp"
        @pointercancel.stop="onMarkerUp"
      >
        <span class="bba-local-marker-label">{{ h.type === 'thrust' ? '抽插' : '摇动' }}</span>
      </div>
    </template>
  </div>
</template>

<style scoped>
.bba-local {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #0f0d14;
  touch-action: none;
  user-select: none;
  isolation: isolate;
}
.bba-local-img {
  z-index: 0;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bba-local-patch {
  z-index: 1;
  position: absolute;
  pointer-events: none;
  will-change: transform;
  transform-origin: 50% 50%;
  background-repeat: no-repeat;
}
.bba-local-surface {
  z-index: 2;
  position: absolute;
  inset: 0;
  cursor: crosshair;
}
.bba-local-marker {
  z-index: 3;
  position: absolute;
  border-radius: 50%;
  border: 1.5px dashed rgba(255, 255, 255, 0.75);
  background: radial-gradient(circle at 50% 40%, rgba(255, 255, 255, 0.16), rgba(255, 255, 255, 0.02));
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25), inset 0 0 18px rgba(255, 255, 255, 0.12);
  cursor: grab;
  touch-action: none;
  display: flex;
  align-items: flex-start;
  justify-content: center;
}
.bba-local-marker:active {
  cursor: grabbing;
}
.bba-local-marker.is-thrust {
  border-style: solid;
  border-color: rgba(255, 186, 120, 0.85);
}
.bba-local-marker.is-on {
  border-color: var(--bba-accent);
  border-style: solid;
  box-shadow:
    0 0 0 2px rgba(var(--bba-accent-rgb), 0.45),
    0 0 24px rgba(var(--bba-accent-rgb), 0.5),
    inset 0 0 22px rgba(var(--bba-accent-rgb), 0.22);
}
.bba-local-marker-label {
  transform: translateY(-130%);
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 10px;
  line-height: 1.4;
  color: #fff;
  background: rgba(12, 12, 16, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.18);
  white-space: nowrap;
  pointer-events: none;
}
.bba-local-marker.is-on .bba-local-marker-label {
  background: var(--bba-accent);
  border-color: transparent;
}
</style>
