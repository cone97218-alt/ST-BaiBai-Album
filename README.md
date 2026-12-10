# 相册 · ST-BaiBai-Album

> 给 [柏宝绘（ST-BaiBai-Image）](https://github.com/cone97218-alt/ST-BaiBai-Image) 配一个**独立的相册 App**。
> 不修改插件本体；图片、路径、时间、提示词全部用柏宝绘已有的数据，**本地不建第二份图库/索引**。

SillyTavern 酒馆助手（TavernHelper / JS-Slash-Runner）全局脚本，支持 **0ms 本地缓存启动 + GitHub Commit SHA 精确热更新**。

## 它解决什么

柏宝绘的图其实一直都在：每张图写进楼层 `extra.bbiImage`，落到 `user/images/柏宝绘_<角色>/`，旁边有一份
`user/files/bbi_*.json` 侧写（提示词 / 种子 / 时间 / 配方）。但插件本身是一个**出图工具**，看图这件事一直是顺带的。

相册把这些原数据重新组织成「按角色」的浏览体验：

- **角色分组**：按 `柏宝绘_<角色>` 目录分组，角色栏点一下只看她/他。
- **大图**：打开时才按需读这张图的 sidecar，展示提示词、种子、时间、模型、尺寸、采样、画师串。
- **收藏**：只记图片路径，跨聊天保留（这是相册自己的数据）。
- **重生成**：调柏宝绘公开 API `STBaiBaiImage.generate()`，带原种子复现。
- **删除**：确认后删磁盘文件（柏宝绘里的同图也会失效），并有明确提示。

## 画卷

「画卷」是相册里的独立创作区，不是第四套皮肤。它把「选楼层 → 用柏宝绘的预设写 tag → 用指定画师串出图」串成一条按需链路。

- **层级**：系列（角色）→ 作品（聊天档）→ 第 N 话（一次生成）→ 页（图片）。
- **两套版式**：**书架**（哔咔式：先作品、再话、再阅读）与 **画集**（Pixiv 式：把每一话当作品铺开）。它们是结构不同的 UI，不是日夜配色；明暗仍然独立设置。
- **入口**：每个 AI 剧情楼的 `⋯` 按钮区多一个「画卷」印章按钮；点开后确认作品、配方、页数，再开始。
- **配方**：作品绑定一套「预设 + 画师串」，可单独设画幅、每话页数、携带最近 AI 楼数。
- **本作临时设定**：例如固定服装；只进本次提示词，不写角色库、不写正文。
- **重画 / 版本**：同一话可以保存多个版本，话标题旁用下拉框切换。「换画师串」保留原提示词和分镜，只换画风；「重写提示词」清空旧 tag，重新读来源楼层让 AI 重写。两种都不覆盖原版。
- **已画楼层**：同一楼层再点「画卷」不再提供“新增一话”，只给「重新生成」和「换画师」两个入口。
- **找回图片**：如果目录丢失但图还在 `柏宝绘_画卷_<作品名>` 文件夹，作品页的「找回图片」会把未收录的图接回画卷；已经手动删掉的话会记入忽略表，不会又被找回来。
- **防灾提示**：同一楼层再点「画卷」会提示已经画过，只给「重新生成」和「换画师」，不会再新增一话；目录写入失败会显示「重新保存」，不会只丢一句「画完了」。
- **图在哪里**：画卷生成的图只进「画卷」，不会出现在相册的图片网格里；相册网格仍然只列聊天里已有的图。
- **存储**：图片仍然落在 `user/images/柏宝绘_画卷_<作品名>/`，侧写由柏宝绘照常写；相册只记路径、话序和配方，不复制图片、不复制提示词。
- **阅读器**：全屏沉浸式，预加载前后页，支持滑动/键盘/左右点击、左右阅读方向、按需读取侧写提示词。
- **皮肤扩展**：画卷外观跟随当前相册皮肤；第三方用 `registerSkin({ css })` 注入样式，在 CSS 里以 `.bba-root[data-skin="<id>"] .bba-scroll-view` 开头即可，不另设自定义 CSS 输入框。

> 画卷需要柏宝绘 **v0.4.0+**（`listPromptPresets` / `listArtists` / `generateFromRecipe`）；「重画 / 版本」需要 **v0.4.1+**（`regeneratePage`）。

## 三种版式 + 昼夜配色

「明暗」只负责配色；「皮肤」是**完全不同的版式**，不是同一套 UI 换色。

- **画廊**：Hero 轮播 + 圆形角色栏 + 方形网格。
- **杂志**：大衬线标题、380px 头条、12 栏拼贴（大图/竖图/斜切角/旋转错落）、角色改为下拉。
- **印样**：无 Hero、无分节、角色下拉、全部图片连续密铺，无圆角/无标题。

顶部大图是**角色洗牌随机**：一轮内不重复角色，轮到某角色时从该角色里随机抽一张；点「查看大图」直接从当前这张开始。

明暗独立：`自动 / 浅色 / 深色`，顶部一键切换；`自动` 读酒馆正文颜色判断，不只是 `prefers-color-scheme`。

## 大图

- 默认**精简**：底部一条 44px 悬浮条，只有「提示词 / 计数 / 收藏 / 下载」，不挡图。
- **隐藏**：纯大图，顶部栏和翻页提示 3.4s 后自动淡出，轻触恢复。
- **完整**：右侧常驻抽屉（手机底部抽屉），完整提示词、参数、复制、重生成、删除。
- 翻页：左右键、滑动（触摸/鼠标都支持）、双击放大；三张并排的横向轨道，整页跟手滑动，不做缩放淡入。

## 安装（一次性）

0. **先把柏宝绘更新到 `v0.4.1+`**：相册通过它的公开接口列图、读侧写、删图；画卷需要 `generateFromRecipe`，重画版本还需要 `regeneratePage`。旧版仍能看相册，但画卷会提示先更新。
1. 打开 SillyTavern → **酒馆助手（JS-Slash-Runner）** → **脚本** → **全局脚本**。
2. 点「导入脚本」，选择 [`loader/album-loader.json`](loader/album-loader.json)。
3. 启用即可。首次会从 GitHub 拉取 `dist/st-baibai-album.js`，之后每次启动自动检查更新。

如果从 **0.2.x 或更早**升级：loader 本身不会热更新，请把旧的「柏宝绘相册（远程热更新）」删掉，
重新导入一次最新的 `loader/album-loader.json`。

### 打开

- 输入框左侧 **魔法棒菜单 → 相册**（与原生扩展入口同一套 `.extension_container > .list-group-item` 结构）；
- 或控制台 `STBaiBaiAlbum.open()`。

## 数据关系（不重复造轮子）

| 数据 | 来源 | 相册做什么 |
| --- | --- | --- |
| 角色目录 / 文件 | 柏宝绘公开接口 `listGallery()` | 直接读，**不在本地另存路径** |
| 当前聊天提示词/种子/楼层 | `message.extra.bbiImage` | 直接读（零请求） |
| 其它图的时间/提示词/配方 | 柏宝绘公开接口 `getImageMeta(path)` | **滚到可见 / 打开大图时按需读**，不预扫、不落库 |
| 图片本身 | `/user/images/…` | 直接用同一个地址，共享浏览器缓存 |

所以网格里的时间不是打开就全有：滚到哪张、点开哪张，才去读那张的 sidecar，读到后日期会补上。
没有全库时间轴——那需要预扫所有 sidecar，等于又造一份索引，违背“能复用就不做”。
相册删图 = 删柏宝绘同一份磁盘文件；柏宝绘那边删了，相册重新聚焦/打开时重读目录同步。

## 性能

- 列表一次最多 240 张，`loading="lazy"`，不预生成缩略图。
- 刷新去抖：聊天事件先比对当前聊天里的图片条目指纹，内容没变不重洗列表。
- 同 build 重复执行直接复用实例，不卸载重挂。
- 同 id 的 item 原地更新，图片不会因为一次刷新重新挂载。
- 大图是三张并排的横向轨道：拖动 1:1 跟手，松手按距离/速度决定翻页或回弹，不做缩放淡入。
- 触屏设备关闭大面积 `backdrop-filter`，设置抽屉带淡入淡出，避免合成层屏闪。

## 热更新

1. 从 IndexedDB 取上一份好 bundle，`new Function` 立即执行；
2. 并行读取 **bootstrap 固定 commit、main 分支** 的 `version.json`，每个 ref 又同时问 jsDelivr 多家镜像、raw、raw.githack、statically、ghfast、gh-proxy；3.5 秒收集窗口内回来的，按「版本号最高、同版本取 builtAt 最新」选，**不是谁先回信用谁**；
3. 下载 bundle 时所有镜像并行校验 buildHash，谁先给出正确字节就用谁；失败会调用 jsDelivr purge 再试；
4. 校验 bundle 首行 buildHash 与 `version.json` 一致，不一致拒绝执行；
5. 新 bundle 成功运行后才写缓存；面板状态保留；
6. loader 内置 `v0.6.5` 的固定 commit bootstrap：即使所有分支镜像都停在旧版，也能先救回这一版；
7. 仍然拒绝降级。设置里新增「强制更新」，绕过普通等待重新找所有镜像。

> 如果相册卡在很旧的版本（例如 v0.1.1），说明当前运行的 loader 本身太旧，无法远程修正自己。
> 需要在「酒馆助手 → 脚本 → 全局脚本」里删除旧的「柏宝绘相册（远程热更新）」，重新导入一次
> [`loader/album-loader.json`](loader/album-loader.json)。之后 loader 会自己更新，不必再导。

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

## 开发

```bash
pnpm install
pnpm dev        # http://localhost:5173 假数据预览
pnpm build      # dist/st-baibai-album.js + version.json + loader/album-loader.json
pnpm typecheck
```

- `st-mock.html`：伪造 ST 上下文 + `/api/images`，加载构建产物做集成自测。
- `st-iframe.html`：把 bundle 放进 iframe，验证跨 document 挂载。
- `st-loader.html`：从真实 GitHub 拉 bundle，验证热更新。
- `?slow=1` 可模拟侧写延迟。

## 目录

```
src/
  main.ts              启动、dispose、菜单入口、window API
  core/                宿主环境 / IndexedDB（仅设置收藏）/ 图片接口 / 提示词 / 设置 / 热更新桥
  theme/skins.ts       版式皮肤注册表
  state/album.ts       目录扫描、按需 sidecar、收藏、筛选
  ui/                  App / 灯箱 / 卡片 / 角色封面 / 设置 / 图标
  styles/main.css      明暗调色板 + 三套版式
loader/                热更新 loader + 可导入 JSON
dist/                  单文件产物
```

## 已知限制

- 没有全局时间轴：时间散在每张图的 sidecar 里，做全库时间排序必须预扫所有 sidecar，违背“不建索引”。
- 搜索只搜角色名/文件名；提示词按需加载后才能匹配到当前已打开过的图。
- 「去楼层」只在当前打开的聊天里有效：跨角色卡/跨聊天不会显示，也不会自动切聊天。
- 删除会调柏宝绘的接口，删掉图片和侧写；聊天里的 extra 指针不会自动清（和柏宝绘图库删除的行为一致）。
- 参考图、局部重绘属于柏宝绘本体，相册不做。
