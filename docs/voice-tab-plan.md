# 第三个页签 · 留声：文本 → 配音 → 背景 → 互动

> 状态：第一版已实现（2026-12-11），并按 0.15.20–0.15.41 的迭代补齐了背景互动与作品页。
> 已完成：留声页、柏宝绘「文字预设」编辑器、`generateText`、`generateFromRecipe` 的 `text` 入口、作品库、逐句配音播放器；
> 背景互动：毛玻璃擦拭、雾面、冷凝水珠（四档）、整幅果冻摇、局部摇 + 画笔选区遮罩、电话/心声音效链；
> 背景分段与单张重画、自动切图、字幕、台本面板、4.5s 无操作收起。
> 已补：柏宝绘文字预设增删改查接口（`getTextPreset` / `saveTextPreset` / `createTextPreset` / `deleteTextPreset` / `resetTextPreset`），留声新建页里的「编辑预设」可直接改，数据仍存在柏宝绘。
> 未完成：触摸热点（`VoiceStyle` 的 `touch`）、弹性涂抹（`elastic`）——两者只有类型占位，界面无入口；留声作品库的备份/恢复；逐句台词的音色手动指定；逐句改文字/情绪；作品封面缩略图。
> 已定：页签名 **留声**；首个背景样式 **A 毛玻璃擦拭**；文稿默认走 **柏宝绘副 API**，可切 **酒馆主 API**；结果 **进作品库并保存**；两次调用、故事模板归柏宝绘文字预设、图片预设归柏宝绘图片预设。

---

## 0. 一句话

输入一句需求或选一个内置模板 → 柏宝绘生成一篇带说话人的短篇稿 → 小手机逐句配音 → 柏宝绘用「提示词预设 + 画师串」从稿子里提炼 2–3 张背景图 → 留声负责播放、擦拭和触摸。

**分工原则：谁已经有这套轮子，就放在谁那里。留声不碰 LLM 渠道，不碰图片 tag 组装，不碰 API Key。**

---

## 1. 流程

### 1.1 文本生成（地基）

- 入口：临时需求输入框 + 内置模板（睡前故事 / 深夜电台 / 电话独白 / 双人访谈 / 天气播报 / 悬疑旁白……）。
- 模板定「结构 + 语气」，题材、场景、人物关系、篇幅、视角由随机种子决定。
- 输出是结构化文稿，不是散文：

```json
{
  "title": "雨夜来电",
  "summary": "一句话梗概",
  "layout": "right-third",
  "speakers": [
    { "name": "林夏", "voiceRole": "林夏" },
    { "name": "旁白", "voiceRole": "旁白" }
  ],
  "lines": [
    { "speaker": "旁白", "text": "雨敲在窗上。", "emotion": "平静", "pauseAfter": 500 },
    { "speaker": "林夏", "text": "你终于接了。", "emotion": "低语", "pauseAfter": 700 }
  ]
}
```

- `layout` 是构图模板 id（人物在右三分之一 / 左三分之一 / 中央背影 / 俯视桌面），留给背景和触摸热区用。
- 背景 tag **不在这里生成**，交给柏宝绘的提示词预设（§3.2）。

### 1.2 语音生成

- 调小手机（ST-iPhonie）公开接口，不自己接 TTS、不配 key。
- 留声负责：逐句提交、顺序播放、预取 2–3 句、高亮、暂停/继续/跳句、失败重试。
- **不复制音频**：小手机自带缓存（`fromCache`）；留声只在内存里预取，不落第二份。

### 1.3 背景图生成

- 用柏宝绘的「提示词预设」从文稿里提炼 2–3 张画面，预设输出 `<image>` tag；画师串、正负词、渠道画质由柏宝绘照常套。
- 落盘到 `user/images/柏宝绘_留声_<标题>/`，留声只存路径，不复制图。
- 需要知道每张图对应文稿的哪一段（热区/自动切图要用），所以公开计划里要带 `position`（P1/P2…）。
- 画幅默认横图；用户在柏宝绘渠道锁了方向时以渠道为准，UI 要提示。

### 1.4 三种背景互动

**A. 毛玻璃擦拭（先做）**

- 两层同一张图：上层 `blur + 压暗`，下层清晰；指针轨迹写进 canvas 或 CSS mask，擦过处露出清晰图。
- 点击扩散擦开一小块，拖动连续擦；轨迹可累积，也可随播放进度自动擦。

**B. 涂抹笔 / 弹性**

- 涂过的地方局部形变、可拖拽、弹簧回弹。
- Canvas 2D 网格变形（简单）或 WebGL 位移贴图（更顺滑）。
- 需要你确认参考的开源效果/库。

**C. 触摸热点**

- 生图前用 `layout` 约定构图；图上叠归一化坐标热区，点热区弹出语音条并播该句。
- 热区从 `layout` 模板来，生成后可进「编辑热区」微调。
- 依赖 §1.3 的 `position` 映射：一张图对应哪几句，决定热区绑哪句。

---

## 2. 已核实的 TTS 接口（ST-iPhonie）

本机路径：`C:\Users\dday9\AppData\Roaming\com.tauritavern.client\data\extensions\third-party\ST-iPhonie`

说明文档《使用说明 → 给插件作者：角色语音接口》，`apiVersion >= 4`：

```js
const phone = window.stIphonie;
if (!phone || phone.apiVersion < 4) throw new Error('请启用或更新 ST-iPhonie');

const state = phone.voiceStatus('林夏');   // 同步，不发请求
// { ready, missing, role, engine }
if (!state.ready) throw new Error(state.missing);

const result = await phone.synthesize({
  role: '林夏',
  text: '你终于接了。',
  emotion: '低语',
  from: '留声',
  signal,
});
// { blob, role, engine, fromCache }
```

| 事项 | 说明 |
| --- | --- |
| 角色必须先存在 | `role` 必须是角色 App 里的人；没有列表接口，只能按名字检测 |
| 首次授权 | 每个 `from` 本次启用期间问一次；拒绝时 `error.cancelled === true` |
| 单次长度 | 最多 20000 字；按台词提交 |
| 并发 | 最多同时等 16 个不同任务；相同请求会合并 |
| 播放 | 不负责播放，只给 `blob`；自动播放/ObjectURL 清理归留声 |
| 文字生成 | 明确不开放 |
| 缓存 | 插件内部有缓存，`fromCache` 可判断是否花额度 |

---

## 3. 文字与 tag 放哪（核心）

### 3.0 先把「谁发哪次请求、提示词谁写」说清楚

不是留声去连一个新的 AI 服务。是**柏宝绘对象上多两个方法**，它们跑在柏宝绘里，用柏宝绘已经配好的那条 API——和它现在「AI 写 tag」用的是同一条。留声调用它们，跟现在调用 `STBaiBaiImage.generate()` 没有区别。

一篇作品一共 **两次模型请求 + 一次出图**：

**第 1 次：写故事**

- 谁发：柏宝绘（留声调用 `STBaiBaiImage.generateText`）
- 提示词 = **留声的「故事模板」** + **柏宝绘的「上下文块」**
  - 故事模板：留声内置，例如「你是深夜电台编剧……只输出 JSON」；
  - 上下文块：柏宝绘自己拼，角色卡、人设、世界书、最近 N 楼、柏宝书记忆；
- 输入：用户需求 + 随机种子；
- 输出：JSON 文稿（title / speakers / lines / layout）。

**第 2 次：从文稿提炼画面**

- 谁发：柏宝绘（留声调用 `STBaiBaiImage.generateFromRecipe({ text })`）
- 提示词 = **柏宝绘的「图片 tag 预设」原文**——就是画卷现在用的那套，留声一个字不写；
- 输入：第 1 次得到的文稿正文；
- 输出：2–3 组图片 tag（带 P1/P2 位置）。

**第 3 步：出图**

- 不走模型。柏宝绘拿 tag + 画师串 + 正负词 + 渠道设置出图、落盘。

所以顺序是：

```
用户需求
   │
   ▼
[留声] 选模板 + 随机种子
   │  system = 故事模板（留声写）, prompt = 用户需求
   ▼
[柏宝绘 generateText] ── 拼上下文（角色卡/人设/世界书/最近楼层）
   │  默认柏宝绘副 API，可切酒馆主 API
   ▼
JSON 文稿（title / speakers / lines / layout）
   │
   ├──► [留声] 逐句调小手机 synthesize → 播放 / 擦拭
   │
   ▼  text = 文稿正文, presetId = 图片预设, artistId = 画师串
[柏宝绘 generateFromRecipe({ text })] ── 复用现有 tag 流水线
   │
   ▼
2–3 张背景 + P1/P2 位置
```

两个提示词各归各的：**故事模板是留声的，图片 tag 预设是柏宝绘的**。改文风不会碰出图规则，改画风也不会碰故事。

### 3.1 先把两个 API 的名字对齐

- **柏宝绘副 API**：柏宝绘设置里单独配的那条文字 API，现在用来给正文写 tag。
- **主 API**：酒馆正在用的聊天 API，`generateRaw` 借它的模型和代理，但**不套聊天预设的提示词**。

`generateText` 放在柏宝绘里，默认走副 API，可选走酒馆主 API；留声不另配 key、不做模型选择界面。

### 3.2 酒馆主 API 不会带状态栏

`generateRaw` 内部（`public/script.js` 的 `createRawPrompt`）只做三件事：

1. 把你给的 prompt 转成 messages；
2. 如果你给了 `systemPrompt`，把它 unshift 到最前面；
3. 替换 `{{char}}` / `{{user}}` 这类宏。

它**不会**加载聊天预设的 prompt 条目、角色卡、世界书、状态栏、越狱词、正则。后面的 `sendOpenAIRequest('quiet', messages)` 也只收这份 messages，只借用当前 API 的模型和采样参数。

所以「调用酒馆文字预设」如果指的是「把那套预设里的状态栏也带进来」，不会发生——`generateRaw` 拿到的就是你写的那几段。真正要权衡的是另外两条：

- 用的是主 API 的模型，可能贵；
- 其他插件可能监听 `CHAT_COMPLETION_PROMPT_READY` 改写我们的消息（少见，但柏宝绘源码里也提醒过）。

这两条才是「文稿默认走柏宝绘副 API」的理由，不是状态栏。

### 3.3 提示词复杂怎么办：先做「数据模板」，不造预设引擎

故事模板不是引擎，是内容：一份模板 = 几段 system/user 文本 + 几个变量（`{{char}}`、`{{user}}`、`{{context}}`、`{{request}}`、`{{seed}}`）。

- 留声内置 2–4 份，代码只做字符串替换；上下文块由柏宝绘填进 `{{context}}`。
- 图片 tag 预设继续用柏宝绘现有的（复杂、成熟的那套），一个字不重写。
- 只有当你确实需要「用户自己增删条目、排序、开关、变体」时，再把模板格式升级成柏宝绘的 `PromptEntry`：它已经有 `text / marker / variant` 三种条目、启用开关和顺序。到那时在柏宝绘里加一个 `mode: 'text'` 的预设页即可，**复用同一套数据模型和编辑器**，不是第二套系统。

现在不做的原因：故事模板的复杂度主要在文案本身，不在条目编排。先把文案跑通，再决定要不要那套编辑器——这是增量升级，不是推倒重来。

### 3.4 柏宝绘已有的轮子

不造轮子。**柏宝绘已经有这套轮子**：

- LLM 渠道：主 API（`generateRaw`）+ 独立的「副 API」渠道（`getTagGenChannel`）；
- 重试、取消、请求历史、token 估算、JSON 校验；
- 上下文：角色卡、用户人设、世界书、最近 N 楼、柏宝书记忆、角色外貌库；
- 提示词预设、画师串、正负词、出图队列、落盘、侧写。

在这之上给柏宝绘加两个**公开接口**，留声只出模板和消费结果：

```ts
// 1) 生成文稿（一次调用，不写聊天记录）
generateText(request: {
  system: string;              // 留声的模板：体裁、篇幅、POV、输出 JSON 契约
  prompt: string;              // 本次需求 + 随机种子
  context?: {
    character?: boolean;       // 角色卡
    persona?: boolean;         // 用户人设
    worldInfo?: boolean;       // 世界书
    recentFloors?: number;     // 0 = 不带
    bookMemory?: boolean;      // 柏宝书记忆
    anchorFloor?: number;      // 缺省当前最后一条
  };
  /** 'sub' = 柏宝绘副 API（默认）；'main' = 酒馆主 API（generateRaw）。 */
  channel?: 'sub' | 'main';
  maxTokens?: number;
  /** 可选：酒馆主 API 支持 jsonSchema，能显著提高结构稳定性。 */
  jsonSchema?: object;
}, options?: { signal?: AbortSignal }): Promise<{
  text: string;
  channel: 'sub' | 'main';
  model?: string;
}>;
```

// 2) 从一段现成文字出图（和 generateFromRecipe 同一条流水线，只是正文不用读楼层）
generateFromRecipe({ text })(request: {
  text: string;                // §1.1 的文稿正文
  presetId: string;            // 提炼图片 tag 的提示词预设
  artistId?: string;           // 画师串；省略 = 用户当前，空串 = 不用
  minPages?: number;           // 背景 2–3 张
  maxPages?: number;
  size?: 'portrait' | 'landscape';
  width?: number;
  height?: number;
  group?: string;              // 落盘目录：柏宝绘_留声_<标题>
  note?: string;               // 本作临时设定（构图、服装）
  save?: boolean;
  anchorFloor?: number;        // 角色库/世界书锚点，缺省最后一条
}, options?: GenerateOptions): Promise<PublicRecipeResult>;
```

`generateFromRecipe({ text })` 内部**不复制** `generateFromRecipe` 的逻辑：把现有的
`buildTarget(floors)` 拆成 `buildTarget(floors)` 与 `buildTargetFromText(text, anchorFloor)`，
两者产出同一个 `RecipeTarget { prepared, first, sourceText, label }`，之后共用
`runRecipe(target, request, options)`。`buildAutoTagMessages`、解析、出图、落盘全部原样复用。

`generateText` 复用 `requestCompletion(channel, messages)` / `requestViaMainApi(messages)`，
上下文块由现有的 `fetchCharCard` / `fetchUserPersona` / `fetchWorldInfo` / `readBookMemory` /
`recentFloors` 拼成，**不新写一套上下文引擎**。

### 3.5 成本

- 一篇作品只花 **1 次文稿 + 1 次 tag + 2–3 张图**，不是每句一次。
- 默认走副 API（`channel: 'sub'`）；要更好的模型可在设置里切 `'main'`，UI 明确写「本次用酒馆主 API」。
- 副 API 的 key/地址/模型继续在柏宝绘现有设置里配，留声不新增一套 Key 界面。
- 生成前显示「将调用：柏宝绘副 API / 酒馆主 API」和预计张数；生成后可取消。

### 3.6 如果不想动柏宝绘的公开接口（备选）

留声直接用 `ctx.generateRaw`，自己拼「角色卡 + 人设 + 最近 N 楼」三块上下文（约 40 行）。
代价：渠道选择、重试、请求历史、上下文口径会和柏宝绘各有一套，正是你说要避免的重复。
所以只作为「柏宝绘接口一时上不了」的降级，不作为默认。

### 3.7 预设与文稿的关系

- 文稿的「体裁/结构」是留声的模板，不是柏宝绘的图片预设；
- 背景的「tag 提炼」是柏宝绘的提示词预设；
- 两者不要混成一套，否则改文风会牵动出图规则。

---

## 4. 名字与图标

页签名：**留声**。

- 与「相册 / 画卷」并列：相册留影，画卷留白，留声留音。
- 图标建议：留声机喇叭 + 一道声波，做成和「画卷」印章同线宽的 `SealIcon`；不要直接用 FontAwesome 实心图标。
- 备选图标语义：唱片 `fa-record-vinyl`（如果暂时不想画自定义）。

---

## 5. 数据放哪（延续「不建第二份」）

| 数据 | 放哪 | 说明 |
| --- | --- | --- |
| 作品（标题、模板、文稿、角色表、背景路径、进度） | 新 IndexedDB store `voiceWorks` | 留声自己的新内容 |
| 背景图 | 柏宝绘图库，留声只存路径 | 删除作品可选「连图一起删」，复用 `deleteImage` |
| 音频 | 不持久化 | 小手机已有缓存；留声只预取内存 blob |
| 设置 | 现有 `album:settings` 增加字段 | 默认模板、背景张数、默认预设/画师串、呈现样式、自动朗读 |

```ts
interface VoiceWork {
  id: string;
  title: string;
  templateId: string;
  promptSeed: number;
  createdAt: number;
  script: VoiceScript;          // §1.1
  backgrounds: Array<{
    path: string | null;
    seed: number;
    width: number;
    height: number;
    position?: string;          // P1/P2…，来自柏宝绘计划
    hotspots: Array<{ x: number; y: number; line: number; label: string }>;
  }>;
  style: 'wipe' | 'elastic' | 'touch';
  progress: { line: number; playedAt: number };
}
```

---

## 6. 页面结构

- **空态**：模板卡片网格 + 一句话输入框 + 「生成」。
- **生成中**：写稿 → 提炼画面 → 出图 三步进度，可取消；出图失败不阻塞播放。
- **作品页**：全屏背景舞台 + 底部播放条 + 「台词」抽屉（逐句跳转、改说话人/情绪、重配）+ 「背景」抽屉（缩略图、换一张、重画、编辑热区）。
- **作品库**：和画卷并列的列表/网格，显示标题、时长、封面、进度。

---

## 7. 分期

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| P0 | 柏宝绘 `generateText` + `generateFromRecipe({ text })`；留声模板 → 文稿 → 逐句配音 → 顺序播放 | 能听完一篇 |
| P1 | 背景 2–3 张 + 交叉淡入/缓慢推近 | 图和段落对得上 |
| P2 | 样式 A：毛玻璃擦拭 | 手机上可擦、不卡 |
| P3 | 样式 C：触摸热点（layout + position 映射 + 热区编辑） | 点哪句出哪句 |
| P4 | 样式 B：弹性涂抹 | 依赖你确认参考效果 |
| P5 | 编辑、作品库、备份、缓存策略、失败重试 | 可长期用 |

---

## 8. 风险与坑

1. **`generateText` 的 JSON 遵循度**：模板里给契约 + 宽容解析 + 一次重试 + 手动改稿。
2. **副 API 未配置**：回主 API 前明确提示；不要在用户不知情时用贵渠道。
3. **小手机首次授权**：UI 提前说明「留声想使用小手机配音」。
4. **角色音色缺失**：生成前用 `voiceStatus` 预检，不 ready 就直接提示。
5. **旁白**：小手机旁白要么「旁白」角色，要么系统朗读；默认要求角色存在。
6. **iOS 自动播放限制**：必须点击开始；切后台暂停，回来续播。
7. **画幅锁定**：柏宝绘渠道锁方向时横图会被改成竖图。
8. **长文本**：按句提交 TTS，预取 2–3 句。
9. **两张仓库的兼容**：`generateFromRecipe({ text })` / `generateText` 是新接口，旧版柏宝绘要明确提示「先更新」。

---

## 9. 已实现与后续

**已实现**

- 柏宝绘：`TextPromptPreset` 数据模型、4 套内置文字预设、设置持久化、`PromptManager` 的「图片 / 文字」切换、`listTextPresets()`、`generateText()`；`generateFromRecipe({ text })` 与 `pages[].position`；文稿契约带 `scene` 场景编号，背景可按场景分段。
- 相册·骨架：第三个页签「留声」、模板选择、临时需求、种子、渠道切换、文稿生成与 JSON 宽容解析、作品库（IndexedDB）、逐句配音播放器（Web Audio / iOS 手势解锁）、2–3 张背景生成（可绑图片预设 / 画师串 / 张数）。
- 相册·背景互动（0.15.13–0.15.24）：毛玻璃擦拭与「重擦」、雾面、冷凝水珠（四档大小、大颗下滑擦雾）、整幅果冻摇（WebGL 顶点网格）、局部摇 + 画笔选区遮罩。
- 相册·作品页（0.15.25–0.15.41）：背景按场景分段与台词范围切图、单张背景重画、自动切图、字幕、台本面板、4.5s 无操作收起、沉浸播放、设置立即落盘。
- 预览：`pnpm dev` 后 `?view=voice`（作品页）、`?view=voice&reader=1`（新建页）、`&menu=1`、`&bg=1`、`&wipe=1`、`&autogen=1`。

**还没做**

1. **触摸热点**：`VoiceStyle` 里有 `'touch'`，但全项目没有任何地方写入这个值，界面无入口。数据已有 `layout` 与 `backgrounds[].position`，下一步是热区编辑与点击弹语音条。
2. **弹性涂抹**：`'elastic'` 同样是类型占位。需要先确认参考的开源效果/库。（`VoiceLocalStage` 里的 `smear()` 是画笔选区涂抹，属于局部摇，不是这个样式。）
3. **备份/恢复**：`state/backup.ts` 只导出画卷作品 + 收藏，`voice:works:v1` 还没纳入。
4. **说话人映射**：`VoiceView.vue` 里只有只读 chip（`speaker → voiceRole`），`voiceRole` 恒等于稿子里写的名字；还没做手动映射 / 系统朗读旁白。
5. **逐句重配 / 改情绪**：台词列表只能点播（`@click="playLine(index)"`），不能编辑文字或情绪。
6. **作品封面**：作品库按角色分组、组内按创建时间倒序（排序已有），但没有封面缩略图，列表是纯文字行。
