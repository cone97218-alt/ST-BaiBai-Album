/** 假酒馆数据 + /api/images 服务，供 st-mock 与 iframe 集成测试共用。 */

export const FOLDERS: Record<string, string[]> = {
  柏宝绘_公路求生: ['01.jpg', '02.jpg', '03.jpg', '04.jpg', '05.jpg', '06.jpg'],
  柏宝绘_城堡: ['07.jpg', '08.jpg'],
  柏宝绘_银河_伊尔泽·黑曜: ['09.jpg'],
  柏宝绘_明明明月: ['10.jpg'],
};

/** 画卷目录丢失时用来验证「找回图片」：按当前作品真实的固定目录名生成。 */
function scrollFolders(target: Window): Array<{ name: string; files: string[] }> {
  const api = (target as any).STBaiBaiAlbum;
  const works = typeof api?.scrollWorks === 'function' ? api.scrollWorks() : [];
  return (Array.isArray(works) ? works : [])
    .filter((work: any) => typeof work?.folder === 'string' && work.folder)
    .map((work: any) => ({ name: work.folder, files: ['09.jpg', '10.jpg'] }));
}

export const PROMPT =
  '<bbi_image>masterpiece, watercolor, empty van interior at dusk, metal cot, white sheets, toolbox, soft light<nl>黄昏里空荡的房车车厢，金属床架与白色床单，工具箱靠在门边。</nl><size>landscape</size></bbi_image>';

export const NOW = Date.now();

export function buildChat(stripTimes = false): any[] {
  return Object.entries(FOLDERS).flatMap(([folder, list], fi) =>
    list.map((file, i) => {
      const character = folder.replace('柏宝绘_', '');
      return {
        name: character,
        is_user: false,
        mes: `第 ${i + 1} 条消息：窗外的光落在桌面上，角色抬头看向门口。`,
        message: `第 ${i + 1} 条消息`,
        message_id: fi * 10 + i,
        extra: {
          bbiImage: {
            '0': {
              [character]: [
                {
                  generationId: `g-${fi}-${i}`,
                  path: `/user/images/${folder}/${file}`,
                  prompt: PROMPT,
                  seed: 1000 + i,
                  status: 'ready',
                  // 用来模拟「首次打开、元数据还没补全」的场景
                  createdAt: stripTimes ? undefined : NOW - i * 86400000,
                  slotSeq: 0,
                  meta: stripTimes
                    ? undefined
                    : {
                        backend: 'nai',
                        model: 'nai-diffusion-4-5-full',
                        width: 1216,
                        height: 832,
                        params: { steps: 28 },
                      },
                },
              ],
            },
          },
        },
      };
    }),
  );
}

export function installFetch(target: Window): void {
  (target as any).STBaiBaiImage = {
    apiVersion: 1,
    listGallery: async () =>
      [
        ...Object.entries(FOLDERS),
        ...scrollFolders(target).map((folder) => [folder.name, folder.files] as const),
      ].map(([name, files]) => ({
        name,
        images: files.map((file) => ({
          file,
          path: `/user/images/${name}/${file}`,
          src: `/mock/${file}`,
        })),
      })),
    getImageMeta: async () => ({
      prompt: PROMPT,
      seed: 42,
      createdAt: NOW - 3600000,
      meta: { backend: 'nai', model: 'nai-diffusion-4-5-full', width: 1216, height: 832 },
    }),
    deleteImage: async () => true,
    getBackendStatus: () => ({
      backend: 'nai',
      configured: true,
      model: 'nai-diffusion-4-5-full',
      supportsCharacters: true,
      reason: '',
    }),
    listPromptPresets: () => [
      { id: 'mock_single', name: '模拟单图预设', backend: 'nai', mode: 'single' },
      { id: 'mock_comic', name: '模拟漫画导演预设', backend: 'nai', mode: 'comic' },
    ],
    listArtists: () => [
      { id: 'mock_artist', name: '模拟画师串', prompt: 'artist:test' },
    ],
    generateFromRecipe: async (request: any, options: any = {}) => {
      (target as any).__lastRecipeRequest = request;
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      options.onProgress?.({ phase: 'tagging' });
      await wait(500);
      const width = Number(request.width) || 832;
      const height = Number(request.height) || 1216;
      const plan =
        request.plan?.pages?.length
          ? request.plan
          : {
              pages: ['p1', 'p2'].map((tag) => ({
                tag,
                nl: PROMPT,
                negative: '',
                characters: [],
                size: 'portrait',
              })),
            };
      (target as any).__planCalls = ((target as any).__planCalls || 0) + 1;
      try {
        await options.onPlan?.(plan);
      } catch (error) {
        (target as any).__callbackError = (error as Error)?.stack || String(error);
        throw error;
      }
      const start = Math.max(0, Math.min(plan.pages.length, Number(request.startIndex) || 0));
      const files = ['01.jpg', '02.jpg', '03.jpg'];
      const pages: any[] = [];
      for (let index = start; index < plan.pages.length; index += 1) {
        if ((target as any).__failRecipePage === index + 1) {
          throw new Error(`模拟第 ${index + 1} 页失败`);
        }
        options.onProgress?.({ phase: 'generating', page: index + 1, pages: plan.pages.length });
        await wait(450);
        const page = {
          path: `/mock/${files[index % files.length]}`,
          prompt: PROMPT,
          seed: 100 + index,
          width,
          height,
          charactersApplied: true,
        };
        pages.push(page);
        (target as any).__pageCalls = ((target as any).__pageCalls || 0) + 1;
        try {
          await options.onPage?.(page, index, plan.pages.length);
        } catch (error) {
          (target as any).__callbackError = (error as Error)?.stack || String(error);
          throw error;
        }
      }
      options.onProgress?.({ phase: 'saving', page: plan.pages.length, pages: plan.pages.length });
      await wait(200);
      return {
        pages,
        backend: 'nai',
        presetId: request.presetId,
        artistId: request.artistId ?? '',
        plan,
      };
    },
    regeneratePage: async (request: any, options: any = {}) => {
      (target as any).__lastRegenerateRequest = request;
      options.onProgress?.({ phase: 'generating', page: 1, pages: 1 });
      await new Promise((resolve) => setTimeout(resolve, 300));
      return {
        path: '/mock/03.jpg',
        prompt: PROMPT,
        seed: request.seed ?? 303,
        width: Number(request.width) || 832,
        height: Number(request.height) || 1216,
        charactersApplied: true,
      };
    },
  };

  const originalFetch = target.fetch.bind(target);
  target.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(location.origin, '');

    const json = (data: unknown): Response =>
      new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

    if (path === '/api/images/folders') return json(Object.keys(FOLDERS));
    if (path === '/api/images/list') {
      const body = JSON.parse(String(init?.body || '{}'));
      return json(FOLDERS[body.folder] || []);
    }
    if (path.startsWith('/user/files/')) {
      if (location.search.includes('slow=1')) await new Promise((r) => setTimeout(r, 160));
      return json({ v: 2, character: '公路求生', prompt: PROMPT, seed: 42, createdAt: NOW - 3600000 });
    }
    return originalFetch(input as any, init);
  };
}
