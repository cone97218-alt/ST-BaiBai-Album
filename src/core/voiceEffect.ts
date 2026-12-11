/**
 * 电话 / 心声的音效。
 *
 * 小手机的公开接口 `synthesize()` 只负责「生成」，注释里写得很清楚：never starts playback，
 * 返回的是引擎原始音频；电话的窄带、心声的回响都是它自己播放器里的 `effectChain` 处理的。
 * 相册用 Web Audio 自己播，所以要在相册这边把同一条链补上。
 *
 * 规则和词表照搬 ST-iPhonie 的 core/voice-fx.js，保证两边听起来一样。
 */
export type VoiceEffect = 'phone' | 'inner' | '';

const WORDS: Array<[Exclude<VoiceEffect, ''>, RegExp]> = [
  ['inner', /心声|内心独白|内心|心里话|独白|inner ?voice|inner ?thoughts?/gi],
  ['phone', /电话里|电话|通话|听筒|对讲机|over the phone|on the phone|phone call|telephone|phone/gi],
];
const EDGES = /^[\s·・|,，、:：/\\\-—_()（）]+|[\s·・|,，、:：/\\\-—_()（）]+$/g;

export function voiceEffect(emotion: string | undefined): VoiceEffect {
  const raw = String(emotion ?? '');
  let effect: VoiceEffect = '';
  let rest = raw;
  for (const [name, re] of WORDS) {
    re.lastIndex = 0;
    if (re.test(rest)) {
      effect ||= name;
      rest = rest.replace(re, ' ');
    }
  }
  return effect;
}

export interface EffectChain {
  input: AudioNode;
  dispose(): void;
}

const rooms = new WeakMap<AudioContext, AudioBuffer>();

function room(ctx: AudioContext, seconds = 2.4): AudioBuffer {
  const cached = rooms.get(ctx);
  if (cached) return cached;
  const length = Math.max(1, Math.round(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3.2);
    }
  }
  rooms.set(ctx, buffer);
  return buffer;
}

function crunch(amount: number): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i += 1) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  return curve;
}

const filter = (ctx: AudioContext, type: BiquadFilterType, frequency: number, Q = 0.7, gain = 0) => {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = Q;
  f.gain.value = gain;
  return f;
};
const level = (ctx: AudioContext, value: number) => {
  const g = ctx.createGain();
  g.gain.value = value;
  return g;
};

/** 电话：听筒的窄带 + 一点颗粒；心声：贴近、压低高频，加一层不真实的房间回响。 */
export function effectChain(ctx: AudioContext, effect: VoiceEffect, out: AudioNode): EffectChain | null {
  const nodes: AudioNode[] = [];
  const add = <T extends AudioNode>(node: T): T => {
    nodes.push(node);
    return node;
  };
  const chain = (...list: AudioNode[]): AudioNode => {
    for (let i = 0; i < list.length - 1; i += 1) list[i].connect(list[i + 1]);
    return list[0];
  };

  let input: AudioNode;
  if (effect === 'phone') {
    const shaper = add(ctx.createWaveShaper());
    shaper.curve = crunch(4);
    shaper.oversample = '2x';
    input = chain(
      add(filter(ctx, 'highpass', 380, 0.9)),
      add(filter(ctx, 'highpass', 380, 0.9)),
      add(filter(ctx, 'peaking', 1700, 1.1, 6)),
      shaper,
      add(filter(ctx, 'lowpass', 3300, 1)),
      add(filter(ctx, 'lowpass', 3300, 1)),
      add(level(ctx, 0.8)),
      out,
    );
  } else if (effect === 'inner') {
    input = add(level(ctx, 1));
    const dry = add(level(ctx, 0.72));
    const delay = add(ctx.createDelay(0.2));
    const verb = add(ctx.createConvolver());
    const wet = add(level(ctx, 0.55));
    delay.delayTime.value = 0.035;
    verb.buffer = room(ctx);
    chain(input, add(filter(ctx, 'lowpass', 7000, 0.6)), dry, out);
    chain(
      input,
      delay,
      verb,
      add(filter(ctx, 'highpass', 250, 0.7)),
      add(filter(ctx, 'lowpass', 4200, 0.7)),
      wet,
      out,
    );
  } else {
    return null;
  }

  let gone = false;
  return {
    input,
    dispose(): void {
      if (gone) return;
      gone = true;
      for (const node of nodes) {
        try {
          node.disconnect();
        } catch {
          /* 已经断开就算了 */
        }
      }
    },
  };
}
