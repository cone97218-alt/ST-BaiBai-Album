<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { MASK_H, MASK_W } from '@/core/jellyMask';

/**
 * 局部果冻，照参考扩展（duang 果冻）的 ddAttachJelly 复刻：
 *
 * - 选区是「涂」出来的 48×48 灰度遮罩，不是圆圈；
 * - 图被切成 32×N 顶点网格，顶点位移 = 按下处的高斯 × 选区权重；
 * - 三组弹簧：dep 往中心捏、ox/oy 拖动平移、shk 随机推一把；
 * - 没有选区时整张图参与；涂过之后只有涂到的地方动。
 */
const props = defineProps<{
  src: string;
  mask: Uint8Array;
  editable: boolean;
  tool: 'brush' | 'erase';
  /** 笔刷半径，占短边的比例。 */
  brush: number;
  playing: boolean;
  strength: number;
  interval: number;
  drag: 'shift' | 'smudge';
  shake: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:mask', value: Uint8Array): void;
}>();

const box = ref<HTMLElement>();
const canvas = ref<HTMLCanvasElement>();
const selCanvas = ref<HTMLCanvasElement>();
const W = ref(0);
const H = ref(0);

const mask = new Float32Array(MASK_W * MASK_H);
let has = false;
let dirty = false;

/* ---------- 弹簧（参考：dep / ox / oy / shk） ---------- */

const dep = { x: 0, v: 0, t: 0, k: 0.16, d: 0.8 };
const ox = { x: 0, v: 0, t: 0, k: 0.16, d: 0.8 };
const oy = { x: 0, v: 0, t: 0, k: 0.16, d: 0.8 };
const shk = { x: 0, y: 0, vx: 0, vy: 0 };
let cx = 0;
let cy = 0;

function step(s: { x: number; v: number; t: number; k: number; d: number }): boolean {
  s.v += (s.t - s.x) * s.k;
  s.v *= s.d;
  s.x += s.v;
  return Math.abs(s.v) > 0.002 || Math.abs(s.t - s.x) > 0.002;
}

function amp(): number {
  return props.strength <= 0.6 ? 0.35 : props.strength >= 1.5 ? 0.65 : 0.5;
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
let ofx: Float32Array | null = null;
let ofy: Float32Array | null = null;
let ovx: Float32Array | null = null;
let ovy: Float32Array | null = null;
let smudging = false;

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
  ofx = new Float32Array(n);
  ofy = new Float32Array(n);
  ovx = new Float32Array(n);
  ovy = new Float32Array(n);

  const nw = img?.naturalWidth || W.value;
  const nh = img?.naturalHeight || H.value;
  const scale = Math.max(W.value / nw, H.value / nh);
  const dw = nw * scale;
  const dh = nh * scale;
  const oxp = (W.value - dw) / 2;
  const oyp = (H.value - dh) / 2;

  const idx: number[] = [];
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const k = j * (cols + 1) + i;
      const px = (i / cols) * W.value;
      const py = (j / rows) * H.value;
      basePos[k * 2] = px;
      basePos[k * 2 + 1] = py;
      uvs[k * 2] = (px - oxp) / dw;
      uvs[k * 2 + 1] = (py - oyp) / dh;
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

/** 双线性取选区权重，参考里的 maskAt。 */
function maskAt(u: number, v: number): number {
  const gx = Math.max(0, Math.min(MASK_W - 1, u * (MASK_W - 1)));
  const gy = Math.max(0, Math.min(MASK_H - 1, v * (MASK_H - 1)));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(MASK_W - 1, x0 + 1);
  const y1 = Math.min(MASK_H - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const a = mask[y0 * MASK_W + x0] * (1 - fx) + mask[y0 * MASK_W + x1] * fx;
  const b = mask[y1 * MASK_W + x0] * (1 - fx) + mask[y1 * MASK_W + x1] * fx;
  return a * (1 - fy) + b * fy;
}

function draw(): void {
  if (!gl || !prog || !basePos || !positions || !uvs) return;
  const m = Math.min(W.value, H.value);
  const R = 0.17 * m;
  const R2 = 0.22 * m;
  const RR = R * R;
  const RR2 = R2 * R2;
  const a = amp();
  const shAmp = 0.05 * m * a;

  for (let k = 0; k < basePos.length / 2; k += 1) {
    const px = basePos[k * 2];
    const py = basePos[k * 2 + 1];
    const u = px / Math.max(1, W.value);
    const v = py / Math.max(1, H.value);
    const wgt = has ? maskAt(u, v) : 1;
    const shw = has ? wgt : Math.pow(Math.sin(Math.PI * u), 0.6) * Math.pow(Math.sin(Math.PI * v), 0.6);
    let x = px;
    let y = py;

    if (wgt > 0.002) {
      const dx = px - cx;
      const dy = py - cy;
      const d2 = dx * dx + dy * dy;
      const g1 = Math.exp(-d2 / RR) * wgt;
      const g2 = Math.exp(-d2 / RR2) * wgt;
      const f = 1 - dep.x * g1;
      x = cx + dx * f + ox.x * g2;
      y = cy + dy * f + oy.x * g2;
    }

    if (ofx && ofy) {
      x += ofx[k];
      y += ofy[k];
    }
    x += shk.x * shAmp * shw;
    y += shk.y * shAmp * shw;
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

/* ---------- 循环 ---------- */

let raf = 0;
let last = 0;
let autoTimer = 0;
let reduced = false;

function frame(now: number): void {
  raf = 0;
  if (!gl || !texReady) return;
  const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0.016;
  last = now;
  const steps = Math.max(1, Math.min(3, Math.round(dt / (1 / 60))));
  let alive = false;
  for (let i = 0; i < steps; i += 1) {
    alive = step(dep) || alive;
    alive = step(ox) || alive;
    alive = step(oy) || alive;
    shk.vx += -shk.x * 0.1;
    shk.vx *= 0.9;
    shk.x += shk.vx;
    shk.vy += -shk.y * 0.1;
    shk.vy *= 0.9;
    shk.y += shk.vy;
  }
  if (ofx && ofy && ovx && ovy) {
    for (let k = 0; k < ofx.length; k += 1) {
      if (!smudging) {
        ovx[k] += -ofx[k] * 0.12;
        ovy[k] += -ofy[k] * 0.12;
        ovx[k] *= 0.8;
        ovy[k] *= 0.8;
        ofx[k] += ovx[k];
        ofy[k] += ovy[k];
      }
      if (Math.abs(ofx[k]) > 0.02 || Math.abs(ofy[k]) > 0.02 || Math.abs(ovx[k]) > 0.01 || Math.abs(ovy[k]) > 0.01) {
        alive = true;
      }
    }
  }
  if (Math.abs(shk.x) > 0.002 || Math.abs(shk.vx) > 0.002 || Math.abs(shk.y) > 0.002 || Math.abs(shk.vy) > 0.002) {
    alive = true;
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

/** 自动：随机推一把（参考 _ddKick）。 */
function kick(power = 1): void {
  if (reduced) return;
  const s = Math.max(0.15, power) * (amp() / 0.5);
  const r = () => (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.45);
  shk.vx += Math.max(-1.2, Math.min(1.2, r() * 0.5 * s));
  shk.vy += Math.max(-1.2, Math.min(1.2, r() * 0.5 * s));
  shk.x = Math.max(-1.6, Math.min(1.6, shk.x));
  shk.y = Math.max(-1.6, Math.min(1.6, shk.y));
  wake();
}

function schedule(): void {
  clearTimeout(autoTimer);
  autoTimer = 0;
  // 没涂选区时不自动摇：局部摇默认就是「点一下摇一下」，自动摇留给涂过选区的。
  if (reduced || props.editable || !has) return;
  const sec = Math.max(2, props.interval || 9);
  if (props.interval <= 0) return;
  autoTimer = window.setTimeout(() => {
    if (!document.hidden && !props.editable) kick(1);
    schedule();
  }, sec * 1000 * (0.75 + Math.random() * 0.5));
}

/* ---------- 选区绘制 ---------- */

function paintSel(): void {
  const el = selCanvas.value;
  if (!el) return;
  el.width = MASK_W;
  el.height = MASK_H;
  const g = el.getContext('2d');
  if (!g) return;
  const data = g.createImageData(MASK_W, MASK_H);
  for (let i = 0; i < mask.length; i += 1) {
    data.data[i * 4] = 255;
    data.data[i * 4 + 1] = 64;
    data.data[i * 4 + 2] = 129;
    data.data[i * 4 + 3] = Math.round(Math.min(1, mask[i]) * 175);
  }
  g.putImageData(data, 0, 0);
}

function paintAt(x: number, y: number): void {
  const erase = props.tool === 'erase';
  const m = Math.min(W.value, H.value);
  const u = x / Math.max(1, W.value);
  const v = y / Math.max(1, H.value);
  const rad = Math.max(0.02, Math.min(0.2, props.brush)) * m;
  const rr = rad * rad * 1.3;
  for (let j = 0; j < MASK_H; j += 1) {
    const dy = (j / (MASK_H - 1) - v) * H.value;
    if (Math.abs(dy) > rad * 2.2) continue;
    for (let i = 0; i < MASK_W; i += 1) {
      const dx = (i / (MASK_W - 1) - u) * W.value;
      if (Math.abs(dx) > rad * 2.2) continue;
      const w = Math.exp(-(dx * dx + dy * dy) / rr);
      const q = j * MASK_W + i;
      if (erase) mask[q] = Math.max(0, mask[q] - w * 1.3);
      else if (w > mask[q]) mask[q] = Math.min(1, w * 1.15);
    }
  }
  has = false;
  for (let q = 0; q < mask.length; q += 1) {
    if (erase && mask[q] < 0.04) mask[q] = 0;
    else if (mask[q] > 0.04) has = true;
  }
  dirty = true;
  paintSel();
  wake();
  schedule();
}

function clearMask(): void {
  mask.fill(0);
  has = false;
  dirty = true;
  paintSel();
  wake();
  schedule();
}

function applyMask(bytes: Uint8Array): void {
  has = false;
  for (let i = 0; i < mask.length; i += 1) {
    const v = (bytes[i] ?? 0) / 255;
    mask[i] = v;
    if (v > 0.04) has = true;
  }
  paintSel();
  wake();
  schedule();
}

/* ---------- 指针 ---------- */

function pointOf(event: PointerEvent): { x: number; y: number } {
  const rect = box.value?.getBoundingClientRect();
  if (!rect) return { x: 0, y: 0 };
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

let drag: { x: number; y: number; moved: boolean; t: number } | null = null;
let lx = 0;
let ly = 0;

/** 抹开：手指划过的顶点被带着走，松手按参考的 0.12 / 0.8 弹簧收回。 */
function smear(x0: number, y0: number, x1: number, y1: number): void {
  if (!basePos || !ofx || !ofy || !ovx || !ovy) return;
  const m = Math.min(W.value, H.value);
  const Rb = 0.12 * m;
  const RRb = Rb * Rb;
  const lim = 0.12 * m * amp();
  const mx = x1 - x0;
  const my = y1 - y0;
  for (let k = 0; k < ofx.length; k += 1) {
    const px = basePos[k * 2];
    const py = basePos[k * 2 + 1];
    const ddx = px - x1;
    const ddy = py - y1;
    const wgt = Math.exp(-(ddx * ddx + ddy * ddy) / RRb) * (has ? maskAt(px / W.value, py / H.value) : 1);
    if (wgt < 0.02) continue;
    ofx[k] = Math.max(-lim, Math.min(lim, ofx[k] + mx * wgt * 0.9));
    ofy[k] = Math.max(-lim, Math.min(lim, ofy[k] + my * wgt * 0.9));
    ovx[k] = 0;
    ovy[k] = 0;
  }
  wake();
}

/* ---------- 摇手机 ---------- */

let motionHandler: ((event: DeviceMotionEvent) => void) | null = null;
let gx = 0;
let gy = 0;
let primed = false;

function attachMotion(): void {
  if (motionHandler || !props.shake) return;
  motionHandler = (event: DeviceMotionEvent) => {
    let ax = 0;
    let ay = 0;
    const acc = event.acceleration;
    if (acc && (acc.x != null || acc.y != null)) {
      ax = acc.x || 0;
      ay = acc.y || 0;
    } else {
      const g = event.accelerationIncludingGravity;
      if (!g) return;
      const vx = g.x || 0;
      const vy = g.y || 0;
      if (!primed) {
        gx = vx;
        gy = vy;
        primed = true;
      }
      gx = gx * 0.9 + vx * 0.1;
      gy = gy * 0.9 + vy * 0.1;
      ax = vx - gx;
      ay = vy - gy;
    }
    if (Math.abs(ax) + Math.abs(ay) < 1.2) return;
    shk.vx += Math.max(-1.2, Math.min(1.2, -ax * 0.025 * amp()));
    shk.vy += Math.max(-1.2, Math.min(1.2, ay * 0.025 * amp()));
    shk.x = Math.max(-1.6, Math.min(1.6, shk.x));
    shk.y = Math.max(-1.6, Math.min(1.6, shk.y));
    wake();
  };
  window.addEventListener('devicemotion', motionHandler);
}

function detachMotion(): void {
  if (!motionHandler) return;
  window.removeEventListener('devicemotion', motionHandler);
  motionHandler = null;
}

function onCanvasDown(event: PointerEvent): void {
  const p = pointOf(event);
  try {
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  } catch {
    /* 合成事件没有捕获能力，不影响主体 */
  }
  if (props.editable) {
    paintAt(p.x, p.y);
    return;
  }
  cx = p.x;
  cy = p.y;
  lx = p.x;
  ly = p.y;
  smudging = props.drag === 'smudge';
  drag = { x: p.x, y: p.y, moved: false, t: Date.now() };
  dep.k = 0.3;
  dep.d = 0.6;
  dep.t = Math.min(0.6, 0.7 * amp());
  wake();
}

function onCanvasMove(event: PointerEvent): void {
  const p = pointOf(event);
  if (props.editable) {
    paintAt(p.x, p.y);
    return;
  }
  if (!drag) return;
  const dx = p.x - drag.x;
  const dy = p.y - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  drag.moved = true;
  if (props.drag === 'smudge') {
    smear(lx, ly, p.x, p.y);
    lx = p.x;
    ly = p.y;
    cx = p.x;
    cy = p.y;
    dep.t = 0;
    return;
  }
  const damp = (value: number) => Math.sign(value) * Math.pow(Math.abs(value), 0.8) * 0.7;
  ox.t = damp(dx);
  oy.t = damp(dy);
  wake();
}

function onCanvasUp(): void {
  if (props.editable) {
    if (dirty) {
      const bytes = new Uint8Array(mask.length);
      for (let i = 0; i < mask.length; i += 1) bytes[i] = Math.round(Math.min(1, mask[i]) * 255);
      dirty = false;
      emit('update:mask', bytes);
    }
    return;
  }
  if (!drag) return;
  drag = null;
  smudging = false;
  dep.k = 0.15;
  dep.d = 0.78;
  dep.t = 0;
  ox.k = 0.13;
  ox.d = 0.8;
  oy.k = 0.13;
  oy.d = 0.8;
  ox.t = 0;
  oy.t = 0;
  wake();
}

/* ---------- 生命周期 ---------- */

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

/** 换背景时把当前 GL 画面拍一张盖住，淡出，别让图硬切。 */
function captureSwitch(): void {
  const stage = box.value;
  const glCanvas = canvas.value;
  if (!stage || !glCanvas || !glCanvas.width) return;
  try {
    const snap = document.createElement('canvas');
    snap.width = glCanvas.width;
    snap.height = glCanvas.height;
    const g = snap.getContext('2d');
    if (!g) return;
    g.drawImage(glCanvas, 0, 0);
    snap.className = 'bba-local-snap';
    snap.style.width = `${W.value}px`;
    snap.style.height = `${H.value}px`;
    stage.appendChild(snap);
    void snap.offsetWidth;
    requestAnimationFrame(() => {
      snap.style.opacity = '0';
    });
    window.setTimeout(() => snap.remove(), 620);
  } catch {
    /* 快照失败不影响换图 */
  }
}

function loadImage(): void {
  if (!props.src) return;
  if (texReady) captureSwitch();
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
  applyMask(props.mask);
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
  attachMotion();
});

onBeforeUnmount(() => {
  clearTimeout(autoTimer);
  cancelAnimationFrame(raf);
  raf = 0;
  observer?.disconnect();
  detachMotion();
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
});

watch(
  () => props.src,
  () => loadImage(),
);

watch(
  () => props.mask,
  value => applyMask(value),
);

watch(
  () => [props.interval, props.editable],
  () => {
    schedule();
    if (props.editable) paintSel();
  },
);

watch(
  () => props.shake,
  value => {
    if (value) attachMotion();
    else detachMotion();
  },
);

watch(
  () => props.playing,
  playing => {
    if (playing) wake();
  },
);

defineExpose({ kick, clearMask });
</script>

<template>
  <div ref="box" class="bba-local">
    <img v-if="src" class="bba-local-img" :src="src" alt="" decoding="async" />
    <canvas ref="canvas" class="bba-local-canvas" />
    <canvas v-if="editable" ref="selCanvas" class="bba-local-sel" aria-hidden="true" />
    <div
      class="bba-local-surface"
      :class="{ 'is-edit': editable }"
      @pointerdown="onCanvasDown"
      @pointermove="onCanvasMove"
      @pointerup="onCanvasUp"
      @pointercancel="onCanvasUp"
    />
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
.bba-local-sel {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.bba-local-snap {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  opacity: 1;
  transition: opacity 0.46s ease;
}
.bba-local-surface {
  position: absolute;
  inset: 0;
  z-index: 3;
  cursor: grab;
}
.bba-local-surface.is-edit {
  cursor: crosshair;
}
</style>
