<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

/**
 * 「果冻」动效：整张背景（雾面、水珠、清晰的底图一起）像一块果冻那样轻轻晃。
 *
 * 物理照搬 duang 果冻的整图模式：位移 / 缩放 / 旋转各自一根弹簧，
 * 到点自动踢一脚，不需要用户去拖去摇；点一下背景也会 Q 一下。
 *
 * 基准放大 1.10：晃动时缩到最小也不会在边缘露出底色。
 */
const props = defineProps<{
  enabled: boolean;
  /** 0.6 轻 / 1 中 / 1.5 重 */
  strength: number;
  /** 自动间隔（秒），<=0 表示不自动 */
  interval: number;
  /** 摇动中心，0~1 的舞台坐标，同时作为 transform-origin */
  anchorX: number;
  anchorY: number;
}>();

const root = ref<HTMLElement>();

const BASE = 1.1;
const K = 0.16;
const D = 0.8;

const state = {
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  sx: 1,
  sy: 1,
  vsx: 0,
  vsy: 0,
  rot: 0,
  vrot: 0,
};

let raf = 0;
let timer = 0;
let last = 0;
let reduced = false;

function apply(): void {
  const el = root.value;
  if (!el) return;
  el.style.transform =
    `translate3d(${state.x.toFixed(2)}px, ${state.y.toFixed(2)}px, 0) ` +
    `rotate(${state.rot.toFixed(3)}deg) ` +
    `scale(${(BASE * state.sx).toFixed(4)}, ${(BASE * state.sy).toFixed(4)})`;
}

function step(): void {
  state.vx += -state.x * K;
  state.vy += -state.y * K;
  state.vsx += (1 - state.sx) * K;
  state.vsy += (1 - state.sy) * K;
  state.vrot += -state.rot * (K * 0.72);

  state.vx *= D;
  state.vy *= D;
  state.vsx *= D;
  state.vsy *= D;
  state.vrot *= D;

  state.x += state.vx;
  state.y += state.vy;
  state.sx += state.vsx;
  state.sy += state.vsy;
  state.rot += state.vrot;
}

function alive(): boolean {
  return (
    Math.abs(state.vx) > 0.0008 ||
    Math.abs(state.vy) > 0.0008 ||
    Math.abs(state.vsx) > 0.0008 ||
    Math.abs(state.vsy) > 0.0008 ||
    Math.abs(state.vrot) > 0.0008 ||
    Math.abs(state.x) > 0.02 ||
    Math.abs(state.y) > 0.02 ||
    Math.abs(state.sx - 1) > 0.0008 ||
    Math.abs(state.sy - 1) > 0.0008 ||
    Math.abs(state.rot) > 0.008
  );
}

function frame(now: number): void {
  raf = 0;
  const dt = last ? Math.min(0.05, Math.max(0, (now - last) / 1000)) : 0.016;
  last = now;
  // 固定 60 帧步长积分，掉帧时不会一下弹飞
  const steps = Math.max(1, Math.min(4, Math.round(dt / (1 / 60))));
  for (let i = 0; i < steps; i += 1) step();
  apply();
  if (alive()) {
    raf = requestAnimationFrame(frame);
  } else {
    state.x = 0;
    state.y = 0;
    state.sx = 1;
    state.sy = 1;
    state.rot = 0;
    state.vx = 0;
    state.vy = 0;
    state.vsx = 0;
    state.vsy = 0;
    state.vrot = 0;
    apply();
    last = 0;
  }
}

function wake(): void {
  if (!raf) {
    last = 0;
    raf = requestAnimationFrame(frame);
  }
}

/** 自动踢一脚：随机方向的一下，像有人从旁边弹了果冻。 */
function kick(power = 1): void {
  if (!props.enabled || reduced) return;
  const s = Math.max(0.15, power) * props.strength;
  const sign = Math.random() < 0.5 ? -1 : 1;
  state.vrot += sign * 2.4 * s;
  state.vsx += sign * 0.03 * s;
  state.vsy -= sign * 0.04 * s;
  state.vx += -sign * 1.6 * s;
  state.vy += (Math.random() - 0.5) * 0.7 * s;
  wake();
}

/** 轻点：压扁一下再弹回来。 */
function press(power = 1): void {
  if (!props.enabled || reduced) return;
  const s = Math.max(0.15, power) * props.strength;
  state.sx = 1 + 0.1 * s;
  state.sy = 1 - 0.12 * s;
  state.vsx = 0;
  state.vsy = 0;
  state.vx = 0;
  state.vy = 0;
  wake();
}

function schedule(): void {
  clearTimeout(timer);
  timer = 0;
  if (!props.enabled || reduced || !(props.interval > 0)) return;
  const wait = props.interval * 1000 * (0.72 + Math.random() * 0.56);
  timer = window.setTimeout(() => {
    if (!document.hidden) kick(1);
    schedule();
  }, wait);
}

function reset(): void {
  clearTimeout(timer);
  timer = 0;
  cancelAnimationFrame(raf);
  raf = 0;
  last = 0;
  state.x = 0;
  state.y = 0;
  state.vx = 0;
  state.vy = 0;
  state.sx = 1;
  state.sy = 1;
  state.vsx = 0;
  state.vsy = 0;
  state.rot = 0;
  state.vrot = 0;
  const el = root.value;
  if (el) el.style.transform = '';
}

watch(
  () => [props.enabled, props.interval, props.strength],
  () => {
    if (!props.enabled) {
      reset();
      return;
    }
    schedule();
  },
);

onMounted(() => {
  reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (!props.enabled) return;
  apply();
  schedule();
  // 进场先弹一下，告诉用户「这里是会动的」
  window.setTimeout(() => kick(0.8), 900);
});

onBeforeUnmount(() => {
  reset();
});

defineExpose({ kick, press, reset });
</script>

<template>
  <div
    ref="root"
    class="bba-voice-wobble"
    :style="{
      transformOrigin: `${(anchorX * 100).toFixed(1)}% ${(anchorY * 100).toFixed(1)}%`,
    }"
  >
    <slot />
  </div>
</template>

<style scoped>
.bba-voice-wobble {
  position: absolute;
  inset: 0;
  will-change: transform;
}
</style>
