/**
 * 本地预览：不依赖酒馆，只喂假数据，用来调 UI 和截图。
 * 运行 `pnpm dev` 后打开 http://localhost:5173
 * 可选参数：?lightbox=3 直接开灯箱；?view=settings 打开设置。
 */
import { createApp } from 'vue';
import App from '@/ui/App.vue';
import '@/styles/main.css';
import { loadSettings, settings } from '@/core/settings';
import { album, refreshAlbum, type AlbumItem } from '@/state/album';
import { setView, ui } from '@/ui/uiState';
import { voice, type VoiceWork } from '@/state/voice';

/** 留声页的假数据：不依赖柏宝绘/小手机，只用来调 UI。 */
const SAMPLE_WORK: VoiceWork = {
  id: 'vw_preview',
  title: '雨夜来电',
  presetId: 'builtin_text_radio',
  presetName: '深夜电台',
  brief: '雨夜，便利店，两个人，十分钟',
  seed: 4821,
  createdAt: Date.now() - 3600_000,
  script: {
    title: '雨夜来电',
    summary: '雨夜便利店里，一个迟到很久的电话',
    layout: 'right-third',
    speakers: [
      { name: '旁白', voiceRole: '旁白' },
      { name: '林夏', voiceRole: '林夏' },
    ],
    lines: [
      { speaker: '旁白', text: '雨敲在便利店的玻璃上，像有人用指甲轻轻叩门。', emotion: '平静', pauseAfter: 500 },
      { speaker: '林夏', text: '你终于接了。', emotion: '低语', pauseAfter: 700 },
      { speaker: '旁白', text: '她把伞收起来，水顺着伞骨滴在门口的塑料垫上。', emotion: '平静', pauseAfter: 450 },
      { speaker: '林夏', text: '我在这儿等了四十分钟。不是怪你，就是……想让你知道。', emotion: '温柔', pauseAfter: 800 },
      { speaker: '旁白', text: '冰柜发出低低的嗡鸣，收银台的灯管闪了一下。', emotion: '平静', pauseAfter: 500 },
    ],
  },
  backgrounds: [
    { path: '/mock/03.jpg', seed: 1, width: 1216, height: 832, position: 'P1' },
  ],
  style: 'wipe',
  progress: { line: 0, playedAt: 0 },
};

(window as any).STBaiBaiImage = {
  capabilities: { textGen: true },
  listTextPresets: () => [
    { id: 'builtin_text_radio', name: '深夜电台', builtin: true, output: 'json', active: true },
    { id: 'builtin_text_bedtime', name: '睡前故事', builtin: true, output: 'json' },
    { id: 'builtin_text_dialogue', name: '双人对话', builtin: true, output: 'json' },
    { id: 'builtin_text_monologue', name: '第一人称独白', builtin: true, output: 'json' },
  ],
  getTextPreset: (id: string) =>
    id === 'builtin_text_radio'
      ? {
          id: 'builtin_text_radio',
          name: '深夜电台',
          builtin: true,
          output: 'json',
          active: true,
          entries: [
            {
              id: 'rule',
              name: '写作规则',
              enabled: true,
              role: 'system',
              kind: 'text',
              builtin: true,
              content: '你是深夜电台的编剧兼主播，语气温柔、克制、带一点疲惫。',
            },
            {
              id: 'contract',
              name: '输出契约',
              enabled: true,
              role: 'system',
              kind: 'text',
              builtin: true,
              content: '只输出一个 JSON 对象，结构：{ title, speakers, lines }。',
            },
            {
              id: 'charCard',
              name: '角色卡设定',
              enabled: true,
              role: 'system',
              kind: 'marker',
              builtin: true,
              markerKey: 'charCard',
            },
            {
              id: 'target',
              name: '目标正文',
              enabled: true,
              role: 'system',
              kind: 'marker',
              builtin: true,
              markerKey: 'target',
            },
          ],
        }
      : null,
  saveTextPreset: (preset: unknown) => preset,
  createTextPreset: (name?: string) => ({
    id: `text_preset_${Date.now()}`,
    name: name || '新的文字预设',
    builtin: false,
    output: 'json',
    active: true,
    entries: [
      { id: 'rule', name: '写作规则', enabled: true, role: 'system', kind: 'text', content: '' },
    ],
  }),
  deleteTextPreset: () => false,
  resetTextPreset: () => null,
  listPromptPresets: () => [{ id: 'builtin_nai_single', name: 'NAI 单图标准预设', backend: 'nai', mode: 'single' }],
  listArtists: () => [],
  generateText: async () => ({
    text: JSON.stringify({
      title: '雨夜来电',
      summary: '雨夜便利店里，一个迟到很久的电话',
      layout: 'right-third',
      speakers: [
        { name: '旁白', voiceRole: '旁白' },
        { name: '林夏', voiceRole: '林夏' },
      ],
      lines: [
        { speaker: '旁白', text: '雨敲在便利店的玻璃上。', emotion: '平静', pauseAfter: 500 },
        { speaker: '林夏', text: '你终于接了。', emotion: '低语', pauseAfter: 700 },
      ],
    }),
    channel: 'sub',
    model: 'mock-model',
  }),
  generateFromRecipe: async () => ({
    pages: [
      { path: '/mock/03.jpg', seed: 1, width: 1216, height: 832, charactersApplied: false, position: 'P1' },
      { path: '/mock/05.jpg', seed: 2, width: 1216, height: 832, charactersApplied: false, position: 'P2' },
    ],
    plan: { pages: [{ position: 'P1' }, { position: 'P2' }] },
  }),
};
(window as any).stIphonie = {
  apiVersion: 4,
  voiceStatus: () => ({ ready: true, missing: '', role: '', engine: 'mock' }),
  synthesize: async () => ({ blob: new Blob(), role: '', engine: 'mock', fromCache: false }),
};

const CHARACTERS: Array<{ name: string; files: string[] }> = [
  { name: '公路求生', files: ['01.jpg', '02.jpg', '03.jpg', '04.jpg', '05.jpg', '06.jpg'] },
  { name: '城堡', files: ['07.jpg', '08.jpg'] },
  { name: '伊尔泽·黑曜', files: ['09.jpg'] },
  { name: '明明明月', files: ['10.jpg'] },
];

const PROMPTS = [
  '<bbi_image>masterpiece, best quality, highly detailed, post-apocalyptic road trip, a young man resting inside a converted van, metal cot, white flowers, dim fluorescent light, muted blue palette, soft watercolor shading<nl>末世公路旅行，改装房车内部，金属床架上铺着白床单，角落里插着白色绣球花，冷白色的灯管，安静而疲惫。</nl><size>portrait</size></bbi_image>',
  '<bbi_image>masterpiece, best quality, anime comic page, cozy van interior at dusk, toolbox, wooden planks, flower bouquet, warm sunset light through the door, soft focus<nl>黄昏的房车车厢，工具箱与木板散落，门口透进暖橙色夕光，分镜式构图。</nl><size>landscape</size></bbi_image>',
  '<bbi_image>best quality, 1girl, three friends shopping in a bright clothing store, holding sundresses, sunlight, pastel tones, lively expressions<nl>三个女孩在明亮的服装店里挑裙子，阳光落在货架上，气氛轻快。</nl><size>landscape</size></bbi_image>',
];

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.now();
let seed = 0;
const items: AlbumItem[] = [];

/** 手动错开时间：本月 4 张、上月 3 张、更早 3 张，用来检查时间轴分组。 */
const AGES = [0.2, 1, 2, 4, 6, 9, 26, 28, 35, 70];
CHARACTERS.forEach((char, ci) => {
  char.files.forEach((file, fi) => {
    const ageDays = AGES[(ci * 3 + fi) % AGES.length];
    const created = NOW - ageDays * DAY - fi * HOUR * 2;
    seed++;
    items.push({
      id: `user/images/柏宝绘_${char.name}/${file}`,
      folder: `柏宝绘_${char.name}`,
      character: char.name,
      file,
      src: `/mock/${file}`,
      download: `柏宝绘_${char.name}_${file.replace(/\.jpg$/, '')}`,
      prompt: PROMPTS[(ci + fi) % PROMPTS.length],
      seed: 3847562910 - seed * 991,
      createdAt: created,
      floor: 12 + fi * 7,
      chatId: 'preview',
      order: items.length,
      meta: {
        backend: 'nai',
        model: 'nai-diffusion-4-5-full',
        width: fi % 3 === 1 ? 1216 : 832,
        height: fi % 3 === 1 ? 832 : 1216,
        artist: { name: '水彩·薄雾', prompt: 'watercolor, soft edges, pastel' },
        negative: 'lowres, bad anatomy, extra fingers',
        params: { sampler: 'k_euler_ancestral', steps: 28, cfg: 5.5 },
      },
    });
  });
});

album.items = items;
album.favorites = [items[1]?.id, items[4]?.id].filter(Boolean);
(window as any).__ALBUM_NO_REFRESH__ = true;

void Promise.race([
  loadSettings(),
  new Promise<void>(resolve => setTimeout(resolve, 800)),
]).then(() => {
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode');
  if (mode === 'light' || mode === 'dark') settings.appearance = mode;
  const skin = params.get('skin');
  const skinMap: Record<string, string> = { warm: 'gallery', daylight: 'magazine', noir: 'sheet' };
  if (skin) settings.skin = skinMap[skin] || skin;
  const lb = params.get('lb');
  if (lb === 'hidden' || lb === 'compact' || lb === 'panel') settings.lightboxMeta = lb;
  if (params.get('hidebar') === '1') settings.hideScrollbar = true;

  if (params.get('view') === 'settings') {
    ui.settingsOpen = true;
  }
  if (params.get('view') === 'voice') {
    voice.works = [SAMPLE_WORK];
    voice.loaded = true;
    voice.currentId = params.get('reader') === '1' ? '' : SAMPLE_WORK.id;
    setView('voice');
  }
  if (params.get('menu') === '1') ui.viewMenuOpen = true;
  if (params.get('autogen') === '1') {
    setTimeout(() => {
      const button = document.querySelector<HTMLButtonElement>('.bba-voice-primary');
      button?.click();
    }, 1200);
  }
  if (params.get('editor') === '1') {
    setTimeout(() => {
      document.querySelector<HTMLButtonElement>('.bba-voice-edit-presets')?.click();
      if (params.get('expand') === '1') {
        setTimeout(() => {
          document.querySelector<HTMLElement>('.bba-tpe-entry-head')?.click();
        }, 400);
      }
      if (params.get('expand') === 'last') {
        setTimeout(() => {
          const heads = document.querySelectorAll<HTMLElement>('.bba-tpe-entry-head');
          heads[heads.length - 1]?.click();
        }, 400);
      }
    }, 1200);
  }
  if (params.get('chrome') === '1') {
    setTimeout(() => {
      document.querySelector<HTMLButtonElement>('.bba-voice-fab')?.click();
    }, 1200);
  }
  if (params.get('bg') === '1') {
    setTimeout(() => {
      const chips = document.querySelectorAll<HTMLButtonElement>('.bba-voice-chip');
      chips[1]?.click();
    }, 1200);
  }
  if (params.get('genbg') === '1') {
    setTimeout(() => {
      const chips = document.querySelectorAll<HTMLButtonElement>('.bba-voice-chip');
      chips[1]?.click();
      setTimeout(() => {
        document.querySelector<HTMLButtonElement>('.bba-voice-confirm-actions .bba-voice-primary')?.click();
      }, 500);
    }, 1200);
  }
  if (params.get('wipe') === '1') {
    setTimeout(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.bba-voice-stage-canvas');
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const fire = (type: string, x: number, y: number) => {
        canvas.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerId: 1,
            pointerType: 'mouse',
            clientX: rect.left + x,
            clientY: rect.top + y,
          }),
        );
      };
      fire('pointerdown', rect.width * 0.25, rect.height * 0.5);
      for (let i = 1; i <= 12; i += 1) {
        fire('pointermove', rect.width * (0.25 + i * 0.04), rect.height * (0.5 + Math.sin(i / 2) * 0.08));
      }
      fire('pointerup', rect.width * 0.73, rect.height * 0.5);
    }, 1400);
  }
  const app = createApp(App);
  app.mount('#preview');
  ui.open = true;

  const box = Number(params.get('lightbox') || 0);
  if (box > 0) setTimeout(() => (ui.lightboxId = album.items[box - 1]?.id || ''), 300);
  if (params.get('refresh') === '1') void refreshAlbum();

  if (params.get('debug') === '1') {
    setTimeout(() => {
      const rect = (selector: string) => {
        const el = document.querySelector(selector) as HTMLElement | null;
        return el ? el.getBoundingClientRect().toJSON() : null;
      };
      const out = document.createElement('pre');
      out.id = 'debug-box';
      out.textContent = JSON.stringify(
        {
          win: window.innerWidth,
          panel: rect('.bba-panel'),
          head: rect('.bba-head'),
          brand: rect('.bba-brand'),
          actions: rect('.bba-head-actions'),
          buttons: [...document.querySelectorAll('.bba-head-actions button')].map(b =>
            (b as HTMLElement).getBoundingClientRect().toJSON(),
          ),
        },
        null,
        2,
      );
      document.body.appendChild(out);
    }, 1500);
  }
});

// 让预览环境可调
(window as any).album = album;
