# 相册 · ST-BaiBai-Album

> 给 [柏宝绘（ST-BaiBai-Image）](https://github.com/cone97218-alt/ST-BaiBai-Image) 配一个**独立的相册 App**。
> 不修改插件本体、不加重它的体积；只读取它已经写在 `message.extra.bbiImage` 与 `/user/images/柏宝绘_*` 里的图，
> 用一套自己的索引和灯箱把它展示出来，**图片本身直接复用柏宝绘的原图与浏览器缓存**。

SillyTavern 酒馆助手（TavernHelper / JS-Slash-Runner）全局脚本，支持 **0ms 本地缓存启动 + GitHub Commit SHA 精确热更新**。

![相册主界面 · 暖夜](shots/desktop.png)

## 它解决什么

柏宝绘的图其实一直都在：每张图都会写进楼层 `extra.bbiImage`，同时落到 `user/images/柏宝绘_<角色>/`，旁边还有一份
`user/files/bbi_*.json` 侧写（提示词 / 种子 / 配方）。但插件本身是一个**出图工具**，看图这件事一直是顺带的。

相册把这些数据重新组织成「按角色、按月份」的浏览体验：

- **角色墙**：每个角色一张封面 + 张数，点一下只看她/他。
- **时间轴**：自动读侧写里的 `createdAt`，按月分组，像翻手机相册。
- **大图**：原图、提示词（英文主体 + 中文设定分开）、种子、模型、尺寸、采样、画师串、负面词。
- **收藏**：按图片路径记在本机，跨聊天保留。
- **重生成**：直接调柏宝绘公开 API `STBaiBaiImage.generate()`，带上原种子复现。
- **删除**：确认后删磁盘文件（柏宝绘里的同图也会失效），并提示这一点。

## 界面

| 浅色 | 暗房皮肤 |
| --- | --- |
| ![浅色](shots/light.png) | ![暗房](shots/noir.png) |

| 精简大图 | 完整侧栏 |
| --- | --- |
| ![精简大图](shots/lightbox-compact.png) | ![完整侧栏](shots/lightbox-panel.png) |

| 手机 | 手机浅色 |
| --- | --- |
| ![手机](shots/mobile.png) | ![手机浅色](shots/mobile-light.png) |

- **日夜切换**：顶部一键切换；也可以在设置里「跟随酒馆 / 浅色 / 深色」。`auto` 会读酒馆正文颜色，
  不只是 `prefers-color-scheme`。
- **皮肤系统**：颜色、圆角、密度、字体、模糊、Hero 高度全是 CSS 变量；版式差异由皮肤 CSS 覆盖。
  内置「暖夜 / 日光 / 暗房」，第三方可 `registerSkin()` 注入，详见 [SKINS.md](SKINS.md)。
- **大图信息三档**：`精简`（默认，只有一条小悬浮条）/ `隐藏`（纯大图，工具栏自动淡出）/ `完整`（常驻侧栏）。
- **隐藏滚动条**：设置里独立开关，只影响相册内部。
- **翻页**：左右键、滑动、双击放大；切图是交叉淡入 + 方向位移，并预载相邻两张。

![设置](shots/settings.png)

## 安装（一次性）

### 方式 A：导入 loader（推荐）

1. 打开 SillyTavern → **酒馆助手（JS-Slash-Runner）** → **脚本** → **全局脚本**。
2. 点「导入脚本」，选择本仓库的 [`loader/album-loader.json`](loader/album-loader.json)。
3. 启用即可。首次会从 GitHub 拉取 `dist/st-baibai-album.js`，之后每次启动自动检查更新。

### 方式 B：粘贴 loader 代码

新建一个全局脚本，把 [`loader/loader.js`](loader/loader.js) 的全部内容粘进去，保存并启用。

### 打开

- 输入框左侧 **魔法棒菜单 → 相册**（与原生扩展入口同一套 `.extension_container > .list-group-item` 结构，字号一致）；
- 或在控制台执行 `STBaiBaiAlbum.open()`。

## 与柏宝绘共用图片

柏宝绘没有对外的缩略图接口，它自己的图库也是直接加载 `/user/images/…` 原图。所以相册**不生成、不复制**任何图片：

- `<img src>` 用柏宝绘写入的同一个地址，浏览器 HTTP 缓存天然复用；
- IndexedDB 只存路径/时间/提示词/收藏这类轻量索引，不含图片副本；
- 你删掉或新增图片后，相册下次重读目录就会同步，不会出现“两套图库”。

## 性能与缓存

- **不复制图片**：见上一节。
- **只存轻量索引**：路径、时间、提示词、种子，约几百 KB；删除图片后索引下次打开自动收敛。
- **不再“弹”**：首次打开如果没有索引，先显示「正在整理相册」并补全侧写，再一次性有序渲染；
  已有缓存时直接出图。每张卡的排序时间会冻结，补全提示词不会让它换月份、跳位置。
  瀑布流从侧写 `width/height` 取固定比例，图片加载不再撑高列表。
- **刷新去抖**：聊天事件会先比对「当前聊天里的图片条目指纹」，内容没变就不重洗列表。
- **重挂保护**：全局脚本被酒馆助手重复执行时，同 build 直接复用已有实例，不再卸载重挂整页。
- **分页渲染**：一次最多挂 240 张，底部「加载更多」递增；图片 `loading="lazy"`。
- **iframe 安全**：脚本跑在酒馆助手的 iframe 里时，`IntersectionObserver` / `MutationObserver` 都用宿主
  `window` 的构造器，元素挂在宿主 `document` 上。

## 与柏宝绘的数据关系

- 读：`/api/images/folders`、`/api/images/list`、`/user/files/*.json`、当前聊天 `extra.bbiImage`。
- 删：确认后调用 `/api/images/delete`，**删的是同一份磁盘文件**，所以柏宝绘里也会失去这张图；
  相册会在切回窗口/重新打开时重读目录，柏宝绘那边删掉的图也会同步消失。
- 不写聊天、不改柏宝绘设置、不上传任何图片。

## 热更新机制

1. 从 IndexedDB 取上一份好 bundle，`new Function` 立即执行（0ms 启动、离线可用）；
2. 解析最新 commit SHA：先 GitHub API，被限流时自动退到 ungh 镜像；再按 SHA 从多镜像竞速拉版本与 bundle。
   **必须用 SHA 固定地址**——实测 jsDelivr 的 `@main` 会缓存 12 小时、raw 也会滞后；
3. 校验 bundle 首行 buildHash 与 `version.json` 完全一致，不一致拒绝执行；
4. 新 bundle 成功运行后才写缓存；面板开着也会保留状态、自动换载。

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
  favorites(): string[],
  skins(): AlbumSkin[],
  registerSkin(skin: { id, name, hint?, css? }): boolean,
  settings(): void,
  dispose(): void,
};
```

另有 DOM 事件 `st-baibai-album:ready`。

## 开发

```bash
pnpm install
pnpm dev        # http://localhost:5173 假数据预览
pnpm build      # 产出 dist/st-baibai-album.js + version.json + loader/album-loader.json
pnpm typecheck
```

- `st-mock.html`：伪造 ST 上下文 + `/api/images`，加载**构建产物**做集成自测。
- `st-iframe.html`：把 bundle 放进 iframe，验证跨 document 挂载与懒加载。
- `st-loader.html`：从真实 GitHub 拉 bundle，验证热更新链路。
- `?slow=1` 可模拟“首次打开、元数据未补全”的整理过程。

## 目录

```
src/
  main.ts              启动、dispose、菜单入口、window API
  core/                宿主环境 / IndexedDB / 图片接口 / 提示词 / 设置 / 热更新桥
  theme/skins.ts       皮肤注册表
  state/album.ts       相册索引、侧写补全、冻结排序、收藏、筛选
  ui/                  App / 灯箱 / 卡片 / 角色封面 / 设置 / 图标
  styles/main.css      CSS 变量、明暗调色板、内置皮肤
loader/                热更新 loader + 可导入 JSON
dist/                  单文件产物（入库，供 CDN 拉取）
```

## 已知限制

- 每张图的真实生成时间依赖侧写 JSON；极老的图没有侧写时归入「日期未知」，且没有提示词。
- 删除是物理删除，没有回收站；这是与柏宝绘共用文件系统的必然结果。
- 重生成对 ComfyUI 渠道只传正向词与种子，其余参数由柏宝绘按当前设置套用。
- 参考图、局部重绘属于柏宝绘本体，相册不做。
