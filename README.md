# 柏宝绘相册 · ST-BaiBai-Album

> 给 [柏宝绘（ST-BaiBai-Image）](https://github.com/cone97218-alt/ST-BaiBai-Image) 配一个**独立的相册 App**。
> 不修改插件本体、不加重它的体积；只读取它已经写在 `message.extra.bbiImage` 与 `/user/images/柏宝绘_*` 里的图，
> 用一套自己的索引、缩略图缓存和灯箱把它展示出来。

SillyTavern 酒馆助手（TavernHelper / JS-Slash-Runner）全局脚本，支持 **0ms 本地缓存启动 + GitHub Commit SHA 精确热更新**。

![相册主界面](shots/desktop.png)

## 它解决什么

柏宝绘的图其实一直都在：每张图都会写进楼层 `extra.bbiImage`，同时落到 `user/images/柏宝绘_<角色>/`，旁边还有一份
`user/files/bbi_*.json` 侧写（提示词 / 种子 / 配方）。但插件本身是一个**出图工具**，看图这件事一直是顺带的。

相册把这些数据重新组织成「按角色、按月份」的浏览体验：

- **角色墙**：每个角色一张封面 + 张数，点一下只看她/他。
- **时间轴**：自动读侧写里的 `createdAt`，按月分组，像翻手机相册。
- **灯箱**：原图、提示词（英文主体 + 中文设定分开）、种子、模型、尺寸、采样、画师串、负面词，一键复制。
- **收藏**：按图片路径记在本机，跨聊天保留。
- **重生成**：直接调柏宝绘公开 API `STBaiBaiImage.generate()`，带上原种子复现。
- **删除**：只删图片文件，不动聊天记录；确认后从相册移除。

## 安装（一次性）

### 方式 A：导入 loader（推荐）

1. 打开 SillyTavern → **酒馆助手（JS-Slash-Runner）** → **脚本** → **全局脚本**。
2. 点「导入脚本」，选择本仓库的 [`loader/album-loader.json`](loader/album-loader.json)。
3. 启用即可。首次会从 GitHub 拉取 `dist/st-baibai-album.js`，之后每次启动自动检查更新。

### 方式 B：粘贴 loader 代码

新建一个全局脚本，把 [`loader/loader.js`](loader/loader.js) 的全部内容粘进去，保存并启用。

### 打开

- 输入框左侧 **魔法棒菜单 → 相册**；
- 或在控制台执行 `STBaiBaiAlbum.open()`；
- 也可以从其它脚本调用：

```js
window.STBaiBaiAlbum.open();            // 打开
window.STBaiBaiAlbum.open({ character: '周宁祟' }); // 打开并只看某个角色
window.STBaiBaiAlbum.close();
window.STBaiBaiAlbum.refresh();         // 重新读磁盘
window.STBaiBaiAlbum.checkUpdate();     // 手动热更新
```

## 界面

| 灯箱 | 手机 |
| --- | --- |
| ![灯箱](shots/lightbox.png) | ![手机](shots/mobile.png) |

- 深色玻璃面板 + 暖色高光，桌面是 1180px 浮层，手机全屏。
- 方块 / 瀑布两种布局；时间轴、动效、缩略图宽度都能在设置里关。
- 所有图标是内联 SVG，不依赖 Font Awesome；配色不跟酒馆主题打架。

## 性能设计

- **缩略图流水线**：原图 200KB+，一屏几十张会拖死手机。相册在浏览器里用 `createImageBitmap` +
  `OffscreenCanvas` 生成 480px WebP，存进 IndexedDB；之后打开同一张图几乎零网络、零解码成本。
- **只读最少的数据**：目录用 `/api/images/folders`，文件用 `/api/images/list`（服务端已按日期倒序），
  提示词优先从**当前聊天**的 `extra` 直接拿（零请求）；不在当前聊天的图才去取侧写 JSON。
- **负结果也缓存**：老图没有侧写是常态，扫描过的 item 会打上 `sidecarTried`，不会每次打开都刷 404。
- **分页渲染**：一次最多挂 240 张卡片，底部「加载更多」递增；1000 张的库也不会一次性铺满 DOM。
- **iframe 安全**：脚本跑在酒馆助手的 iframe 里时，`IntersectionObserver` / `MutationObserver` 都用宿主
  `window` 的构造器，元素挂在宿主 `document` 上——这正是它能在真实酒馆里正常懒加载的原因。

## 热更新机制

`loader/loader.js` 只做四件事：

1. 从 IndexedDB 取上一份好 bundle，`new Function` 立即执行（0ms 启动、离线可用）；
2. 解析最新 commit SHA：先 GitHub API，被限流时自动退到 ungh 镜像；再按 SHA 从
   fastly/gcore/testingcf/jsDelivr/raw 多镜像竞速拉 `dist/version.json` 与 `dist/st-baibai-album.js`。
   **必须用 SHA 固定地址**——实测 jsDelivr 的 `@main` 分支地址会缓存 12 小时、raw 也会滞后数分钟；
3. 校验 bundle 首行 `// ST-BaiBai-Album Bundle | build <hash>` 与 version.json 的 `buildHash` **完全一致**，
   不一致直接拒绝执行；
4. 新 bundle 成功运行后才写缓存；旧实例由新 bundle 自己 dispose，面板开着也会自动恢复。

## 数据与隐私

- 只读：`/api/images/folders`、`/api/images/list`、`/user/files/*.json`、当前聊天的 `message.extra.bbiImage`。
- 只写两处：删除时调 `/api/images/delete`（用户明确确认）；缩略图/设置/收藏写本机 IndexedDB。
- 不往聊天里写任何东西，不改柏宝绘的设置，不发外部请求（除了热更新拉 GitHub）。

## 对外 API

```ts
window.STBaiBaiAlbum = {
  apiVersion: 1,
  version: string,
  build: string,
  open(opts?: { character?: string }): void,
  close(): void,
  toggle(): void,
  refresh(): Promise<void>,
  checkUpdate(): Promise<{ checked, updated, message }>,
  count(): number,
  settings(): void,   // 打开设置
  dispose(): void,
};
```

另有 DOM 事件 `st-baibai-album:ready`（`detail: { version, build }`）。

## 开发

```bash
pnpm install
pnpm dev        # http://localhost:5173 假数据预览
pnpm build      # 产出 dist/st-baibai-album.js + dist/version.json + loader/album-loader.json
pnpm typecheck
```

- `st-mock.html`：伪造 ST 上下文 + `/api/images`，加载**构建产物**做集成自测。
- `st-iframe.html`：把 bundle 放进 iframe，验证跨 document 挂载与懒加载。
- `public/mock/` 是本地预览图，未入库。

构建把 CSS 内联进 JS，产物是**单文件**；`buildHash` 会同时写进 bundle 首行和 `version.json`。

## 目录

```
src/
  main.ts              启动、dispose、菜单入口、window API
  core/                宿主环境 / IndexedDB / 图片接口 / 缩略图 / 提示词 / 设置 / 热更新桥
  state/album.ts       相册索引、侧写补全、收藏、筛选、排序
  ui/                  App / 灯箱 / 卡片 / 角色封面 / 设置 / 图标
loader/                热更新 loader + 可导入 JSON
dist/                  单文件产物（入库，供 CDN 拉取）
```

## 已知限制

- 每张图的真实生成时间依赖侧写 JSON；极老的图没有侧写时归入「日期未知」，且没有提示词。
- `/api/images/list` 不返回体积/修改时间，因此相册不显示文件大小（避免几千个 HEAD 请求）。
- 重生成对 ComfyUI 渠道只传正向词与种子，工作流内的其它参数由柏宝绘按当前设置套用。
- 目前是「看 / 整理」，不做参考图、局部重绘——那些属于柏宝绘本体。
