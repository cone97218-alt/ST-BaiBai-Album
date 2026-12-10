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
import { ui } from '@/ui/uiState';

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

void loadSettings().then(() => {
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
  const app = createApp(App);
  app.mount('#preview');
  ui.open = true;

  const box = Number(params.get('lightbox') || 0);
  if (box > 0) setTimeout(() => (ui.lightboxId = album.items[box - 1]?.id || ''), 300);
  if (params.get('refresh') === '1') void refreshAlbum();
});

// 让预览环境可调
(window as any).album = album;
