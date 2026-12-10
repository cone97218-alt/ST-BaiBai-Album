# 设计取舍

## 为什么是独立脚本，不是给柏宝绘加一个页面

柏宝绘已经是一个 3 万行的出图插件（渠道、提示词、角色库、楼层卡片、自动打标）。图库页只是它众多页面里的一个，
而这个相册要的是「大图、瀑布、灯箱、跨聊天索引」——这些是**另一个产品**的重心。

- 不 import 柏宝绘任何源码，只依赖两类稳定契约：公开 API v1（重生成）与磁盘/extra 数据（读图）。
- 柏宝绘换内部实现、换 UI、甚至重构页面，相册都不需要跟着动。
- 热更新只更新相册自己的 bundle，不会把柏宝绘一起「顺带升级」。

## 数据从哪来

| 数据 | 来源 | 成本 |
| --- | --- | --- |
| 角色目录 | `POST /api/images/folders` | 1 次 |
| 目录内文件（日期倒序） | `POST /api/images/list` | 每个角色 1 次 |
| 当前聊天提示词/种子/楼层 | `message.extra.bbiImage`（内存） | 0 次 |
| 其它图的提示词/时间/配方 | `GET /user/files/bbi_*.json` | 1 次/图，可缓存 |
| 重生成 | `window.STBaiBaiImage.generate()` | 用户主动触发 |

**关键取舍**：没有为了「按时间排序」去 HEAD 每张图，也没有扫全库聊天 JSONL。前者是几百个请求，后者实测单角色
就能到 GB 级且 `/api/chats` 无分页。时间只认侧写里的 `createdAt`；拿不到就归「日期未知」，诚实且便宜。

## 图片：不复制，直接复用

第一版做过「自己生成 480px WebP 缩略图存 IndexedDB」，后来删掉了：

- 柏宝绘没有可复用的缩略图接口，它的图库也是直接加载 `/user/images/…` 原图；
- 相册再生成一套，等于同一批图在磁盘/浏览器里存两遍，用户越用越占空间；
- 生成是异步的，卡片会先骨架、再换成 blob URL，看起来就是「图片一直在变」；滚动越深越明显。

现在 `src` 就是柏宝绘写进 extra 的原图地址，浏览器 HTTP 缓存天然复用，相册只在 IndexedDB 里存
路径/时间/提示词这类轻量索引。大列表靠 `loading="lazy"` + 240 张分页控制首屏成本。

## 渲染

- 一次最多 240 张，底部加载更多；避免 1000+ 个节点影响滚动。
- 时间轴按月分组；搜索/筛选改变时自动重置分页。
- 动效只做 opacity/transform，尊重 `prefers-reduced-motion`，并提供全局「动效」开关。

## 排序稳定：不再「刷新时图片乱弹」

侧写是异步补全的，如果每补一张就按 `createdAt` 重排，已经渲染的卡片会不断换位置。现在：

- 每张图有一个**冻结的 `sortAt`**，只在建索引时确定；补全只更新展示用的 `createdAt`。
- 没有索引缓存的首次打开，先显示「正在整理相册」，等侧写补完再有序渲染；
  之后从 IndexedDB 缓存直接出图，不闪、不跳。
- 瀑布流从侧写 `width/height` 取固定比例，图片加载不会改变卡片高度。
- 索引 schema 升到 v3；旧缓存作废，只影响升级后的第一次打开。
- 刷新不再整表替换：同 id 的 item 原地更新，DOM/图片不会因为一次 `refresh` 重新挂载。
- 聊天事件先比对图片条目指纹，内容没变就跳过；全局脚本被重复执行时同 build 直接复用实例。

## 主题与皮肤

- 明暗：`data-mode=light|dark`，只切换调色板；`auto` 读酒馆正文颜色的相对亮度，
  再用 MutationObserver 跟酒馆换主题。
- 皮肤：`data-skin=<id>` 控制结构变量与额外 CSS；颜色/圆角/密度/字体全是变量。
- 第三方 `registerSkin({ id, name, css })` 注入，CSS 作用域约定为 `.bba-root[data-skin="id"]`，
  可以隐藏 Hero、重排网格、改灯箱位置——不只是换色。
- 组件类名是稳定锚点，皮肤文档见 `SKINS.md`。

## 灯箱的三档信息

- `compact`（默认）：底部一条 44px 悬浮条，只有「提示词 / 计数 / 收藏 / 下载」。
- `hidden`：纯大图；顶部栏与翻页提示 3.4s 后淡出，轻触恢复。
- `panel`：右侧常驻抽屉（手机底部抽屉），完整提示词、参数、复制、重生成、删除。

抽屉本身是同一个组件，避免三套布局漂移。

## 删除与柏宝绘的同步

- 删除按钮会说明「会同时移除磁盘文件」，确认后才调 `/api/images/delete`。
- 反方向（柏宝绘里删了）：相册在窗口重新获得焦点、或超过 20s 后再次打开时重读目录，
  不维护不可信的反向索引。


## iframe 与跨 document

酒馆助手把脚本放在 iframe 里执行，真正的 UI 要挂到 `window.parent`。Vue 运行时是在 iframe 里初始化的，
因此：

- 元素由 iframe 的 `document.createElement` 创建，再 append 到宿主 body（DOM 会自动 adopt）；
- `IntersectionObserver` / `MutationObserver` 显式使用 `hostWindow` 的构造器，否则观察的是 iframe 的 1×1 视口，
  懒加载永远不触发；
- 剪贴板、`toastr`、`matchMedia` 全部走宿主对象。

`st-iframe.html` 就是这条路径的回归测试。

## 热更新

- loader 在 bundle 之外，bundle 坏了也还能救。
- 先缓存启动、后检查更新；SHA 固定 URL 保证拿到的就是那一个 commit。
- 双层哈希校验（首行 buildHash / version.json）+ 成功后才写缓存。
- 新 bundle 覆盖旧实例：`window.__ST_BAI_BAI_ALBUM_DISPOSE__` 由新 bundle 调用，面板状态（是否打开）由调用方恢复。
