# 皮肤与可自定义性

相册的界面不是写死的一套配色。所有「外观旋钮」都是 CSS 变量，版式差异由皮肤自己的
CSS 覆盖；第三方脚本还能直接注册皮肤，不需要改相册源码、更不用重新构建。

## 两层结构

```
.bba-root[data-skin="warm"][data-mode="dark"]   ← 皮肤（版式）+ 明暗（调色板）
```

- **明暗**：`settings.appearance` = `auto | light | dark`。`auto` 会读酒馆正文颜色自动判断。
- **皮肤**：`settings.skin` = 皮肤 id。内置 `warm` / `daylight` / `noir`。
- 组合是自由的：同一个皮肤可以切浅色/深色；同一个明暗下可以换版式。

## 内置皮肤

| id | 名称 | 结构差异 |
| --- | --- | --- |
| `warm` | 暖夜 | 默认：暖橙玻璃、大圆角、居中 Hero |
| `daylight` | 日光 | 隐藏 Hero、角色头像变圆角方形、网格更疏、搜索/收藏变胶囊 |
| `noir` | 暗房 | 隐藏 Hero、近黑背景、方角、无环境光斑、衬线标题、更密网格 |

## 可自定义的旋钮

定义在 `src/styles/main.css` 的 `.bba-root` 上，皮肤只需覆盖变量：

| 变量 | 作用 |
| --- | --- |
| `--bba-ink-rgb` | 所有表面/描边/次要文字的基础墨色（`r, g, b`） |
| `--bba-text` / `--bba-text-strong` / `--bba-dim` | 正文 / 强调 / 弱化文字 |
| `--bba-panel-bg` / `--bba-panel-border` / `--bba-scrim` | 面板、边框、遮罩 |
| `--bba-accent` / `--bba-accent-rgb` / `--bba-accent-soft` / `--bba-accent-line` | 主色及其透明层 |
| `--bba-bar-bg` / `--bba-toast-bg` | 吸顶栏 / 提示条 |
| `--bba-strong-bg` / `--bba-strong-text` | 实心按钮 |
| `--bba-lb-bg` / `--bba-lb-panel` / `--bba-lb-ink-rgb` / `--bba-lb-text` | 灯箱独立调色板 |
| `--bba-radius-panel` / `--bba-radius-card` / `--bba-radius-btn` | 圆角 |
| `--bba-gap` / `--bba-tile-min` / `--bba-hero-h` | 间距、网格密度、Hero 高度 |
| `--bba-blur` / `--bba-ease` | 背景模糊、动效曲线 |
| `--bba-font` / `--bba-serif` | 无衬线 / 标题字体 |

## 注册一个第三方皮肤

```js
window.STBaiBaiAlbum.registerSkin({
  id: 'my-skin',
  name: '我的皮肤',
  hint: '一句说明',
  css: `
    .bba-root[data-skin="my-skin"] {
      --bba-radius-panel: 10px;
      --bba-tile-min: 160px;
      --bba-accent: #7cc7ff;
      --bba-accent-rgb: 124, 199, 255;
    }
    .bba-root[data-skin="my-skin"] .bba-hero { display: none; }
    .bba-root[data-skin="my-skin"] .bba-grid { gap: 4px; }
  `,
});
```

注册后立刻出现在「设置 → 皮肤」里，选择会持久化。`css` 里可以改结构，不只改颜色：

- 隐藏 Hero / 角色条 / 页脚；
- 把 `.bba-grid` 改成横向滚动；
- 给 `.bba-lb-drawer` 换位置；
- 用 `[data-mode="light"]` 写该皮肤的浅色特例。

如果要做**更深的结构差异**（例如完全不同的信息层级），可以在注册的 CSS 里隐藏默认组件、
用 `::before/::after` 或绝对定位重排；但请不要修改组件类名，后续版本会保持这些锚点稳定：

```
.bba-panel .bba-head .bba-scroll
.bba-hero .bba-rail .bba-filterbar
.bba-grid .bba-tile
.bba-lb .bba-lb-bar .bba-lb-stage .bba-lb-dock .bba-lb-drawer
```

## 自定义入口

```js
window.STBaiBaiAlbum.skins();          // 当前全部皮肤
window.STBaiBaiAlbum.registerSkin({}); // 注册
window.STBaiBaiAlbum.open({ character: '角色名' });
```

设置面板里的「皮肤」列表会实时读取注册结果，不需要刷新。
