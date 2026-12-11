<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { VoiceHotspot } from '@/core/voiceApi';

/**
 * 局部动效舞台，按参考扩展（duang 果冻）的 ddAttachJelly 思路重写：
 *
 * - 不是贴片，是 WebGL 网格：整张图切成 32×N 的顶点网格，按顶点位移重画；
 * - 每个选区给顶点一个高斯权重 w，三根弹簧都乘这个权重，所以只影响那一块；
 * - 按下：把选区往中心「捏」一下（dep），松手弹回；
 * - 拖动：整块沿手指平移（ox / oy），松手回弹；
 * - 自动：随机给一个横向速度（shk），顶点被推一下再自己荡回来。
 *
 * 边缘是连续位移，不会有贴片接缝。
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
const canvas = ref<HTMLCanvasElement>();
const W = ref(0);
const H = ref(0);

interface Spring {
  dep: number;
  depV: number;
  depT: number;
  ox: number;
  oxV: number;
  oxT: number;
  oy: number;
  oyV: number;
  oyT: number;
  shx: number;
  shxV: number;
  shy: number;
  shyV: number;
  phase: number;
  dragging: boolean;
  manual: number;
}

const springs = new Map<string, Spring>();
let raf = 0;
let last = 0;
let autoTimer = 0;
let reduced = false;

function springOf(id: string): Spring {
  let s = springs.get(id);
  if (!s) {
    s = {
      dep: 0,
      depV: 0,
      depT: 0,
      ox: 0,
      oxV: 0,
      oxT: 0,
      oy: 0,
      oyV: 0,
      oyT: 0,
      shx: 0,
      shxV: 0,
      shy: 0,
      shyV: 0,
      phase: Math.random() * Math.PI * 2,
      dragging: false,
      manual: 0,
    };
    springs.set(id, s);
  }
  return s;
}

/* ---------- WebGL ---------- */

let gl: WebGLRenderingContext | null = null;
let prog: WebGLProgram | null = null;
let uSize: WebGLUniformLocation | null = null;
let posBuf: WebGLBuffer | null = null;
let uvBuf: WebGLBuffer | null = null;
let idxBuf: WebGLBuffer | null = null;
let tex: WebGLTexture | null = null;
let texReady = false;
let texSrc = '';
let indexCount = 0;
let cols = 0;
let rows = 0;
let basePos: Float32Array | null = null;
let uvs: Float32Array | null = null;
let positions: Float32Array | null = null;
let img: HTMLImageElement | null = null;
let failed = false;
let locPos = -1;
let locUv = -1;

function compile(type: number, src: string): WebGLShader | null {
  if (!gl) return null;
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) return null;
  return sh;
}

function setupGL(): boolean {
  const el = canvas.value;
  if (!el) return false;
  gl = (el.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true }) ||
    el.getContext('experimental-webgl')) as WebGLRenderingContext | null;
  if (!gl) return false;
  const vs = compile(
    gl.VERTEX_SHADER,
    'attribute vec2 aPos;attribute vec2 aUv;uniform vec2 uSize;varying vec2 vUv;' +
      'void main(){vUv=aUv;gl_Position=vec4(aPos.x/uSize.x*2.0-1.0,1.0-aPos.y/uSize.y*2.0,0.0,1.0);}',
  );
  const fs = compile(
    gl.FRAGMENT_SHADER,
    'precision mediump float;uniform sampler2D uTex;varying vec2 vUv;void main(){gl_FragColor=texture2D(uTex,vUv);}',
  );
  if (!vs || !fs) return false;
  prog = gl.createProgram();
  if (!prog) return false;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
  gl.useProgram(prog);
  uSize = gl.getUniformLocation(prog, 'uSize');

  tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  posBuf = gl.createBuffer();
  uvBuf = gl.createBuffer();
  idxBuf = gl.createBuffer();
  locPos = gl.getAttribLocation(prog, 'aPos');
  locUv = gl.getAttribLocation(prog, 'aUv');
  gl.enableVertexAttribArray(locPos);
  return true;
}

/** 网格：位置按舞台像素，UV 按 object-fit: cover 的裁切关系算，静止时和 <img> 完全重合。 */
function buildMesh(): void {
  if (!gl || !W.value || !H.value) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const el = canvas.value;
  if (!el) return;
  el.width = Math.round(W.value * dpr);
  el.height = Math.round(H.value * dpr);
  el.style.width = `${W.value}px`;
  el.style.height = `${H.value}px`;

  cols = 32;
  rows = Math.max(16, Math.min(56, Math.round((cols * H.value) / Math.max(1, W.value))));
  const n = (cols + 1) * (rows + 1);
  basePos = new Float32Array(n * 2);
  positions = new Float32Array(n * 2);
  uvs = new Float32Array(n * 2);

  const nw = img?.naturalWidth || W.value;
  const nh = img?.naturalHeight || H.value;
  const scale = Math.max(W.value / nw, H.value / nh);
  const dw = nw * scale;
  const dh = nh * scale;
  const ox = (W.value - dw) / 2;
  const oy = (H.value - dh) / 2;

  const idx: number[] = [];
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const k = j * (cols + 1) + i;
      const px = (i / cols) * W.value;
      const py = (j / rows) * H.value;
      basePos[k * 2] = px;
      basePos[k * 2 + 1] = py;
      uvs[k * 2] = (px - ox) / dw;
      uvs[k * 2 + 1] = (py - oy) / dh;
    }
  }
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const a = j * (cols + 1) + i;
      idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
    }
  }
  indexCount = idx.length;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
  gl.viewport(0, 0, el.width, el.height);
}

function uploadTexture(): void {
  if (!gl || !img || !img.naturalWidth) return;
  if (texSrc === img.src && texReady) return;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  texSrc = img.src;
  texReady = true;
}

/** 一帧：按选区权重算顶点位移，上传，画。 */
function draw(): void {
  if (!gl || !prog || !basePos || !positions || !uvs) return;
  const size = Math.min(W.value, H.value);
  const amp = props.strength;

  for (let k = 0; k < basePos.length / 2; k += 1) {
    const px = basePos[k * 2];
    const py = basePos[k * 2 + 1];
    let x = px;
    let y = py;

    for (const h of props.hotspots) {
      const s = springOf(h.id);
      if (
        Math.abs(s.dep) < 0.0005 &&
        Math.abs(s.ox) < 0.05 &&
        Math.abs(s.oy) < 0.05 &&
        Math.abs(s.shx) < 0.002 &&
        Math.abs(s.shy) < 0.002
      ) {
        continue;
      }
      const cx = h.x * W.value;
      const cy = h.y * H.value;
      const R = Math.max(24, h.r * W.value * 0.6);
      const dx = x - cx;
      const dy = y - cy;
      const w = Math.exp(-(dx * dx + dy * dy) / (R * R));
      if (w < 0.002) continue;
      // 捏：把顶点往选区中心拉；平移；随机推
      const f = 1 - s.dep * w;
      x = cx + dx * f + s.ox * w;
      y = cy + dy * f + s.oy * w;
      x += s.shx * R * 0.34 * w;
      y += s.shy * R * 0.34 * w;
    }

    positions[k * 2] = Math.max(0, Math.min(W.value, x));
    positions[k * 2 + 1] = Math.max(0, Math.min(H.value, y));
  }

  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(locPos);
  gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
  gl.enableVertexAttribArray(locUv);
  gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, 0, 0);
  gl.uniform2f(uSize, W.value, H.value);
  gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
}

/* ---------- 弹簧 ---------- */

function stepSpring(value: number, vel: number, target: number, k: number, d: number): [number, number] {
  const v = vel + (target - value) * k;
  const nv = v * d;
  return [value + nv, nv];
}

function frame(now: number): void {
  raf = 0;
  if (!gl || !texReady) return;
  const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0.016;
  last = now;
  const steps = Math.max(1, Math.min(3, Math.round(dt / (1 / 60))));
  let alive = false;

  for (const h of props.hotspots) {
    const s = springOf(h.id);
    for (let i = 0; i < steps; i += 1) {
      if (h.type === 'thrust') {
        if (props.playing && !s.dragging) s.phase += (1 / 60) * Math.PI * 2 * 1.1;
        const R = Math.max(24, h.r * W.value * 0.6);
        const auto = props.playing && !s.dragging ? Math.sin(s.phase) * R * 0.55 : 0;
        const total = auto + s.manual;
        s.oxT = (h.ax ?? 0) * total;
        s.oyT = (h.ay ?? -1) * total;
        s.manual *= 0.9;
      } else {
        s.oxT = 0;
        s.oyT = 0;
      }

      [s.dep, s.depV] = stepSpring(s.dep, s.depV, s.depT, 0.16, 0.8);
      [s.ox, s.oxV] = stepSpring(s.ox, s.oxV, s.oxT, 0.16, 0.8);
      [s.oy, s.oyV] = stepSpring(s.oy, s.oyV, s.oyT, 0.16, 0.8);
      s.shxV += -s.shx * 0.1;
      s.shxV *= 0.9;
      s.shx += s.shxV;
      s.shyV += -s.shy * 0.1;
      s.shyV *= 0.9;
      s.shy += s.shyV;
    }
    if (
      Math.abs(s.dep) > 0.0006 ||
      Math.abs(s.ox) > 0.05 ||
      Math.abs(s.oy) > 0.05 ||
      Math.abs(s.shx) > 0.002 ||
      Math.abs(s.shy) > 0.002 ||
      (h.type === 'thrust' && props.playing)
    ) {
      alive = true;
    }
  }

  draw();
  if (alive) raf = requestAnimationFrame(frame);
  else {
    last = 0;
    draw();
  }
}

function wake(): void {
  if (reduced || raf) return;
  last = 0;
  raf = requestAnimationFrame(frame);
}

/** 自动：随机横推一把，参考里的 _ddKick。 */
function kick(id: string, power = 1): void {
  const s = springOf(id);
  const sg = () => (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.45);
  s.shxV += Math.max(-1.2, Math.min(1.2, sg() * 0.5 * Math.max(0.15, power) * props.strength));
  s.shyV += Math.max(-1.2, Math.min(1.2, sg() * 0.5 * Math.max(0.15, power) * props.strength));
  wake();
}

function schedule(): void {
  clearTimeout(autoTimer);
  autoTimer = 0;
  if (reduced || props.editable || !props.hotspots.length) return;
  const wobbles = props.hotspots.filter(h => h.type === 'wobble');
  if (!wobbles.length) return;
  const sec = Math.max(2, props.interval || 9);
  autoTimer = window.setTimeout(() => {
    if (!document.hidden && !props.editable) {
      kick(wobbles[Math.floor(Math.random() * wobbles.length)].id, 1);
    }
    schedule();
  }, sec * 1000 * (0.75 + Math.random() * 0.5));
}

/* ---------- 指针 ---------- */

let drag: { id: string; startX: number; startY: number; ox: number } | null = null;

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
  try {
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  } catch {
    /* 合成事件没有捕获能力，不影响主体 */
  }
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
  const s = springOf(hit.id);
  if (hit.type === 'thrust') {
    s.dragging = true;
    drag = { id: hit.id, startX: p.x, startY: p.y, ox: s.manual };
  } else {
    // 按下去捏一下，等 pointerup 松手弹回
    s.depT = Math.min(0.45, 0.3 * props.strength);
    s.dep = s.depT * 0.6;
  }
  wake();
}

function onSurfaceMove(event: PointerEvent): void {
  if (!drag) return;
  const p = pointOf(event);
  const h = props.hotspots.find(item => item.id === drag?.id);
  if (!h) return;
  const s = springOf(h.id);
  const ax = h.ax ?? 0;
  const ay = h.ay ?? -1;
  const R = Math.max(24, h.r * W.value * 0.6);
  const proj = (p.x - drag.startX) * ax + (p.y - drag.startY) * ay;
  s.manual = Math.max(-1.6, Math.min(1.6, drag.ox + proj / Math.max(1, R * 0.5)));
  wake();
}

function onSurfaceUp(): void {
  for (const s of springs.values()) {
    s.depT = 0;
    s.dragging = false;
  }
  drag = null;
  wake();
}

/* ---------- 编辑器拖标记 ---------- */

function onMarkerDown(event: PointerEvent, h: VoiceHotspot): void {
  if (!props.editable) return;
  emit('update:selected', h.id);
  const p = pointOf(event);
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  drag = { id: h.id, startX: p.x, startY: p.y, ox: h.x };
  event.preventDefault();
}

function onMarkerMove(event: PointerEvent): void {
  if (!drag || !props.editable) return;
  const p = pointOf(event);
  emit('move', drag.id, Math.min(1, Math.max(0, p.x / W.value)), Math.min(1, Math.max(0, p.y / H.value)));
}

function onMarkerUp(event: PointerEvent): void {
  if (!drag) return;
  (event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
  drag = null;
}

/* ---------- 生命周期 ---------- */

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

function measure(): void {
  const rect = box.value?.getBoundingClientRect();
  if (!rect || !rect.width || !rect.height) return;
  const changed = Math.abs(rect.width - W.value) > 0.5 || Math.abs(rect.height - H.value) > 0.5;
  W.value = rect.width;
  H.value = rect.height;
  if (changed) {
    buildMesh();
    wake();
  }
}

function loadImage(): void {
  if (!props.src) return;
  texReady = false;
  texSrc = '';
  if (gl) {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  const el = new Image();
  el.onload = () => {
    img = el;
    buildMesh();
    uploadTexture();
    wake();
  };
  el.src = props.src;
}

let observer: ResizeObserver | null = null;

onMounted(() => {
  reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  failed = !setupGL();
  if (failed) {
    console.warn('[留声] 局部动效不可用：这台设备没有 WebGL');
    return;
  }
  measure();
  loadImage();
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
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
});

watch(
  () => props.src,
  () => {
    loadImage();
  },
);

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
    <img v-if="src" class="bba-local-img" :src="src" alt="" decoding="async" />
    <canvas ref="canvas" class="bba-local-canvas" />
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
  position: absolute;
  inset: 0;
  z-index: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.bba-local-canvas {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: block;
  pointer-events: none;
}
.bba-local-surface {
  position: absolute;
  inset: 0;
  z-index: 2;
  cursor: crosshair;
}
.bba-local-marker {
  position: absolute;
  z-index: 3;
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
