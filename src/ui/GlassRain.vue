<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * 玻璃雨滴层。
 *
 * 参考 rainyday.js / codrops RainEffect 的水滴模型：
 * - 水滴有半径、速度、拖尾和一点点横向摆动；
 * - 大水滴有明显的高光/暗边，像透镜；
 * - 小水滴是冷凝水，慢慢往下滑；
 * - 只画在玻璃表面，pointer-events: none，不挡擦拭和按钮。
 */
const canvas = ref<HTMLCanvasElement>();
let wrap: HTMLElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let raf = 0;
let last = 0;
let w = 0;
let h = 0;
let dpr = 1;
let observer: ResizeObserver | null = null;
let reduced = false;

interface Drop {
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
  drift: number;
  trail: number;
  alpha: number;
}

const drops: Drop[] = [];
const MAX_DROPS = 64;

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function spawn(initial = false): Drop {
  const base = Math.min(w, h) || 720;
  const large = Math.random() < 0.24;
  const r = large ? rand(base * 0.008, base * 0.019) : rand(base * 0.0018, base * 0.0055);
  return {
    x: rand(0, w),
    y: initial ? rand(-h * 0.15, h) : rand(-h * 0.22, -r * 4),
    r,
    vy: rand(5, 16) * (0.6 + r / (base * 0.012)),
    phase: rand(0, Math.PI * 2),
    drift: rand(-0.16, 0.16),
    trail: large ? rand(1.8, 4.6) : rand(0.4, 1.4),
    alpha: large ? rand(0.58, 0.82) : rand(0.26, 0.55),
  };
}

function fill(count = MAX_DROPS): void {
  drops.length = 0;
  for (let i = 0; i < count; i += 1) drops.push(spawn(true));
}

function size(): void {
  const el = canvas.value;
  if (!el || !wrap) return;
  const rect = wrap.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  w = rect.width;
  h = rect.height;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  el.width = Math.round(w * dpr);
  el.height = Math.round(h * dpr);
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  ctx = el.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  fill();
  draw(0);
}

let bead: HTMLCanvasElement | null = null;

/** 参考 rainyday.js 的透镜水滴贴图：上暗下亮、底部水膜反光、左上高光。 */
function beadSprite(): HTMLCanvasElement {
  if (bead) return bead;
  const size = 64;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const g = cv.getContext('2d');
  if (!g) return cv;
  const c = size / 2;
  const r = size / 2 - 2;

  const lg = g.createLinearGradient(0, c - r, 0, c + r);
  lg.addColorStop(0, 'rgba(0,0,0,.46)');
  lg.addColorStop(0.45, 'rgba(0,0,0,.26)');
  lg.addColorStop(0.78, 'rgba(0,0,0,.05)');
  lg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = lg;
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fill();

  let rg = g.createRadialGradient(c, c + r * 0.45, 0, c, c + r * 0.45, r * 0.75);
  rg.addColorStop(0, 'rgba(255,255,255,.32)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg;
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fill();

  g.globalCompositeOperation = 'destination-in';
  const mg = g.createRadialGradient(c, c + r * 0.2, r * 0.8, c, c + r * 0.2, r * 1.2);
  mg.addColorStop(0, 'rgba(0,0,0,1)');
  mg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = mg;
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'source-over';

  const cg = g.createLinearGradient(c - r, 0, c + r, 0);
  cg.addColorStop(0, 'rgba(255,255,255,0)');
  cg.addColorStop(0.5, 'rgba(255,255,255,.9)');
  cg.addColorStop(1, 'rgba(255,255,255,0)');
  g.strokeStyle = cg;
  g.lineWidth = r * 0.15;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(c, c, r * 0.82, Math.PI * 0.14, Math.PI * 0.86);
  g.stroke();

  rg = g.createRadialGradient(c - r * 0.3, c - r * 0.36, 0, c - r * 0.3, c - r * 0.36, r * 0.22);
  rg.addColorStop(0, 'rgba(255,255,255,.65)');
  rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg;
  g.fillRect(0, 0, size, size);
  bead = cv;
  return cv;
}

function drawDrop(drop: Drop): void {
  if (!ctx) return;
  const { x, y, r, alpha } = drop;
  if (y < -r * 5 || y > h + r * 4) return;

  ctx.save();
  ctx.globalAlpha = alpha;

  // 拖尾：大水滴滑过玻璃留下的湿痕；用几段逐渐变细的线，避免一根直棍。
  if (drop.trail > 1) {
    const tail = r * drop.trail * 2.4;
    for (let i = 0; i < 3; i += 1) {
      const t = i / 3;
      const y0 = y - tail * (1 - t);
      const y1 = y - tail * (1 - t - 0.2);
      const width = r * (0.55 - t * 0.16);
      const gradient = ctx.createLinearGradient(x, y0, x, y1);
      gradient.addColorStop(0, 'rgba(235,245,255,0)');
      gradient.addColorStop(1, `rgba(235,245,255,${0.08 - t * 0.02})`);
      ctx.strokeStyle = gradient;
      ctx.lineWidth = Math.max(0.6, width);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - drop.drift * (3 + i), y0);
      ctx.quadraticCurveTo(x + drop.drift * 2, (y0 + y1) / 2, x, y1);
      ctx.stroke();
    }
  }

  const sprite = beadSprite();
  ctx.drawImage(sprite, x - r, y - r, r * 2, r * 2.1);
  ctx.restore();
}

function draw(dt: number): void {
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);

  for (const drop of drops) {
    drop.phase += dt * 0.65;
    drop.y += drop.vy * dt;
    drop.x += Math.sin(drop.phase) * drop.drift * dt * 26;
    if (drop.y > h + drop.r * 4 || drop.x < -20 || drop.x > w + 20) {
      Object.assign(drop, spawn(false));
    }
    drawDrop(drop);
  }
}

function tick(now: number): void {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  draw(dt);
  raf = requestAnimationFrame(tick);
}

function start(): void {
  if (reduced) {
    draw(0);
    return;
  }
  cancelAnimationFrame(raf);
  last = performance.now();
  raf = requestAnimationFrame(tick);
}

onMounted(() => {
  wrap = canvas.value?.parentElement ?? null;
  reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  size();
  if (typeof ResizeObserver !== 'undefined' && wrap) {
    observer = new ResizeObserver(() => size());
    observer.observe(wrap);
  }
  start();
});

onBeforeUnmount(() => {
  cancelAnimationFrame(raf);
  observer?.disconnect();
  observer = null;
});
</script>

<template>
  <canvas ref="canvas" class="bba-voice-rain" aria-hidden="true" />
</template>

<style scoped>
.bba-voice-rain {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  pointer-events: none;
  opacity: 0.9;
  mix-blend-mode: normal;
}
</style>
