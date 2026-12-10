# 皮肤与可自定义性

两个维度彻底分开：

```
.bba-root[data-skin="magazine"][data-mode="dark"]
         └ 版式（结构）        └ 配色（明暗）
```

- **明暗**：`settings.appearance` = `auto | light | dark`。只换调色板，不改结构。
- **皮肤**：`settings.skin` = 版式 id。内置 `gallery` / `magazine` / `sheet`，结构完全不同。

## 内置版式

| id | 名称 | 结构 |
| --- | --- | --- |
| `gallery` | 画廊 | Hero 轮播 + 圆形角色栏 + 方形网格 |
| `magazine` | 杂志 | 大衬线标题 + 380px 头条 + 12 栏拼贴（大图/竖图/斜切/旋转）+ 角色下拉 |
| `sheet` | 印样 | 无 Hero、无分节、角色下拉、连续密铺接触印样、无圆角/无标题 |

角色筛选：`gallery` 用圆形角色栏，`magazine`/`sheet` 用筛选条里的角色下拉（避免一长排角色名）。

想加“第 4 套完全不同的版式”，优先用 `registerSkin` 注入 CSS；如果结构差异大到 CSS 装不下，
再加一个布局组件（见 `SKINS` 末尾）。

## 可自定义的变量

定义在 `src/styles/main.css` 的 `.bba-root`：

| 变量 | 作用 |
| --- | --- |
| `--bba-ink-rgb` | 表面/描边/次要文字的基础墨色 |
| `--bba-text` / `--bba-text-strong` / `--bba-dim` | 正文 / 强调 / 弱化 |
| `--bba-panel-bg` / `--bba-panel-solid` / `--bba-panel-border` / `--bba-scrim` | 面板、实底、边框、遮罩 |
| `--bba-accent` / `--bba-accent-rgb` / `--bba-accent-soft` / `--bba-accent-line` | 主色 |
| `--bba-bar-bg` / `--bba-toast-bg` / `--bba-strong-bg` / `--bba-strong-text` | 吸顶栏、提示、实心按钮 |
| `--bba-lb-bg` / `--bba-lb-panel` / `--bba-lb-ink-rgb` / `--bba-lb-text` | 灯箱独立调色板 |
| `--bba-radius-panel` / `--bba-radius-card` / `--bba-radius-btn` | 圆角 |
| `--bba-gap` / `--bba-tile-min` / `--bba-hero-h` | 间距、网格密度、Hero 高度 |
| `--bba-blur` / `--bba-ease` | 背景模糊、动效曲线 |
| `--bba-font` / `--bba-serif` | 字体 |

## 注册皮肤

```js
window.STBaiBaiAlbum.registerSkin({
  id: 'my-layout',
  name: '我的版式',
  hint: '一句说明',
  css: `
    .bba-root[data-skin="my-layout"] {
      --bba-radius-panel: 4px;
      --bba-tile-min: 180px;
    }
    .bba-root[data-skin="my-layout"] .bba-hero { display: none; }
    .bba-root[data-skin="my-layout"] .bba-grid { gap: 2px; }
  `,
});
```

注册后立刻出现在「设置 → 皮肤」。颜色请只改 `[data-mode]` 的变量，结构再改 `[data-skin]`，
这样任意皮肤都能自由切浅色/深色。

## 稳定锚点

组件类名是给皮肤用的稳定锚点：

```
.bba-panel .bba-head .bba-scroll
.bba-hero .bba-rail .bba-filterbar
.bba-grid .bba-tile .bba-section .bba-section-head
.bba-lb .bba-lb-bar .bba-lb-stage .bba-lb-dock .bba-lb-drawer
```

## 更复杂的版式

如果需要“杂志/印样”那种级别的结构差异，CSS 不够时可以在 `src/ui/` 里加布局组件，
按 `settings.skin` 切换；数据仍从 `state/album.ts` 拿。当前 `magazine` 和 `sheet` 已示范了：
一个靠 CSS 重排，一个靠 App 里单独渲染连续网格。
