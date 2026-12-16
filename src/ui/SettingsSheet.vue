<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BUILD_HASH, VERSION } from '@/core/build';
import { buildDiagnostics, copyDiagnostics } from '@/core/diag';
import { currentChatId } from '@/core/env';
import { settings, settingsSource } from '@/core/settings';
import { listStApiProfiles, selectedStApiLabel, type StApiProfile } from '@/core/stapi';
import { checkForUpdate, forceUpdate as runForceUpdate } from '@/core/update';
import { album, refreshAlbum } from '@/state/album';
import { scroll } from '@/state/scroll';
import { voice } from '@/state/voice';
import { allSkins } from '@/theme/skins';
import { showToast, ui } from './uiState';
import Icon from './Icon.vue';
import SelectMenu from './SelectMenu.vue';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const checking = ref(false);
const skins = computed(() => allSkins());
const stApiProfiles = ref<StApiProfile[]>([]);

function refreshStApiProfiles(): void {
  stApiProfiles.value = listStApiProfiles();
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) refreshStApiProfiles();
  },
  { immediate: true },
);

const stApiOptions = computed(() => [
  { value: '', label: '跟随柏宝绘默认', hint: '使用柏宝绘的副 API 设置' },
  ...stApiProfiles.value.map((p) => ({
    value: p.id,
    label: p.name,
    hint: p.model || '未设默认模型',
  })),
]);

const activeStApiProfile = computed(
  () => stApiProfiles.value.find((p) => p.id === settings.stApiProfileId) ?? null,
);

const stApiModelOptions = computed(() => {
  const p = activeStApiProfile.value;
  if (!p) return [];
  const defModel = p.model || p.models[0] || '';
  const list = p.models.length ? p.models : defModel ? [defModel] : [];
  return [
    { value: '', label: defModel ? `跟随该配置默认（${defModel}）` : '跟随该配置默认' },
    ...list.map((m) => ({ value: m, label: m })),
  ];
});

function chooseStApiProfile(id: string): void {
  settings.stApiProfileId = id;
  settings.stApiModel = '';
}

const stApiSummary = computed(() => {
  void stApiProfiles.value;
  return selectedStApiLabel();
});

const buildLabel = computed(() => (/^[0-9a-f]{8,16}$/.test(BUILD_HASH) ? BUILD_HASH : 'dev'));
const versionLabel = computed(() => (/^\d+\.\d+/.test(VERSION) ? VERSION : '0.3.0-dev'));

const diagBusy = ref(false);
/** 写盘到底有没有生效：设置改一下、localStorage 立刻能读回来才算通。 */
const persistOk = computed(() => {
  try {
    const probe = JSON.stringify({ v: Date.now() });
    const store = window.localStorage;
    store.setItem('__bba_write_probe__', probe);
    const back = store.getItem('__bba_write_probe__');
    store.removeItem('__bba_write_probe__');
    return back === probe;
  } catch {
    return false;
  }
});

async function copyDiag(): Promise<void> {
  if (diagBusy.value) return;
  diagBusy.value = true;
  try {
    const text = buildDiagnostics({
      version: versionLabel.value,
      build: buildLabel.value,
      settingsSource,
      counts: { album: album.items.length, scroll: scroll.works.length, voice: voice.works.length },
      settings: {
        ...settings,
        // LogManager 没有 debugSwitch 这个方法（写进去永远拿到 null），改读它真正暴露的只读接口。
        __logManager: (() => {
          const lm = (window.parent as any)?.STLogManager;
          if (!lm) return null;
          try {
            return {
              version: lm.version ?? '',
              isOpen: typeof lm.isOpen === 'function' ? lm.isOpen() : null,
              currentChat: typeof lm.currentChat === 'function' ? lm.currentChat() : null,
              hasJumpToChat: typeof lm.jumpToChat === 'function',
            };
          } catch {
            return { error: 'read failed' };
          }
        })(),
        __catalogPresent: Boolean((window.parent as any)?.STCatalog?.jumpTo),
        __albumChatId: currentChatId(),
        __albumJumping: ui.jumping,
      },
    });
    const ok = await copyDiagnostics(text);
    showToast(ok ? '诊断信息已复制，粘贴发我就行' : '复制失败：请长按设置页截图发我', ok ? 'success' : 'warning', 6000);
  } finally {
    diagBusy.value = false;
  }
}

async function checkUpdate(): Promise<void> {
  if (checking.value) return;
  checking.value = true;
  const result = await checkForUpdate();
  checking.value = false;
  showToast(result.message, result.updated ? 'success' : result.checked ? 'info' : 'warning');
}

async function forceUpdate(): Promise<void> {
  if (checking.value) return;
  checking.value = true;
  const result = await runForceUpdate();
  checking.value = false;
  showToast(result.message, result.updated ? 'success' : 'warning', 6000);
}

async function rebuild(): Promise<void> {
  await refreshAlbum(true);
  showToast('已重新读取柏宝绘的图片目录', 'info');
}

function chooseSkin(id: string, name: string): void {
  settings.skin = id;
  showToast(`皮肤：${name}`, 'info');
}

/** 条漫页间留白：滑块只写 0~24 的整数，其它一律按 6 收口。 */
function onGapInput(event: Event): void {
  const raw = Number((event.target as HTMLInputElement).value);
  settings.stripGap = Number.isFinite(raw) ? Math.min(24, Math.max(0, Math.round(raw))) : 6;
}
</script>

<template>
  <Transition name="bba-sheet">
    <div v-if="open" class="bba-sheet-root" @click.self="emit('close')">
      <section class="bba-sheet" role="dialog" aria-label="相册设置">
        <header class="bba-sheet-head">
          <h2>相册设置</h2>
          <button class="bba-round" type="button" aria-label="关闭" @click="emit('close')">
            <Icon name="close" :size="18" />
          </button>
        </header>

        <div class="bba-sheet-body">
          <section class="bba-set-group">
            <h3>外观</h3>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>明暗</span><small>跟随酒馆主题，或固定为浅色 / 深色</small></div>
              <div class="bba-seg">
                <button type="button" :class="{ 'is-on': settings.appearance === 'auto' }" @click="settings.appearance = 'auto'">自动</button>
                <button type="button" :class="{ 'is-on': settings.appearance === 'light' }" @click="settings.appearance = 'light'">浅色</button>
                <button type="button" :class="{ 'is-on': settings.appearance === 'dark' }" @click="settings.appearance = 'dark'">深色</button>
              </div>
            </div>
            <div class="bba-set-row is-column">
              <div class="bba-set-text"><span>皮肤</span><small>颜色与版式一起换；第三方可用 registerSkin() 扩展</small></div>
              <div class="bba-skins">
                <button
                  v-for="s in skins"
                  :key="s.id"
                  type="button"
                  class="bba-skin"
                  :class="{ 'is-on': settings.skin === s.id }"
                  :data-preview="s.id"
                  @click="chooseSkin(s.id, s.name)"
                >
                  <i class="bba-swatch"><b /><b /><b /></i>
                  <span>{{ s.name }}</span>
                </button>
              </div>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>隐藏滚动条</span><small>只影响相册内部，不改变酒馆其它区域</small></div>
              <button class="bba-switch" :class="{ 'is-on': settings.hideScrollbar }" type="button" @click="settings.hideScrollbar = !settings.hideScrollbar">
                <span />
              </button>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>动效</span><small>关闭后更省电，也更克制</small></div>
              <button class="bba-switch" :class="{ 'is-on': settings.motion }" type="button" @click="settings.motion = !settings.motion">
                <span />
              </button>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>画卷</h3>
            <div class="bba-set-row is-column">
              <div class="bba-set-text">
                <span>作品列表</span>
                <small>两套共用「系列 → 作品 → 话」层级，只改作品列表的排布：网格或列表。</small>
              </div>
              <div class="bba-layouts">
                <button
                  class="bba-layout"
                  type="button"
                  :class="{ 'is-on': settings.scrollSkin === 'grid' }"
                  @click="settings.scrollSkin = 'grid'"
                >
                  <i class="bba-layout-preview is-shelf"><b /><b /><b /></i>
                  <span><strong>网格</strong><small>封面卡片铺开</small></span>
                </button>
                <button
                  class="bba-layout"
                  type="button"
                  :class="{ 'is-on': settings.scrollSkin === 'list' }"
                  @click="settings.scrollSkin = 'list'"
                >
                  <i class="bba-layout-preview is-gallery"><b /><b /><b /><b /></i>
                  <span><strong>列表</strong><small>一行一本作品</small></span>
                </button>
              </div>
            </div>
            <div class="bba-set-row is-column">
              <div class="bba-set-text">
                <span>阅读方式</span>
                <small>翻页：一次一页，左右翻；条漫：全部页上下连续滑动，一屏可跨两页。</small>
              </div>
              <div class="bba-layouts">
                <button
                  class="bba-layout"
                  type="button"
                  :class="{ 'is-on': settings.readerMode === 'flip' }"
                  @click="settings.readerMode = 'flip'"
                >
                  <i class="bba-layout-preview is-page"><b /></i>
                  <span><strong>翻页</strong><small>单页阅读</small></span>
                </button>
                <button
                  class="bba-layout"
                  type="button"
                  :class="{ 'is-on': settings.readerMode === 'strip' }"
                  @click="settings.readerMode = 'strip'"
                >
                  <i class="bba-layout-preview is-strip"><b /><b /><b /></i>
                  <span><strong>条漫</strong><small>上下滑动</small></span>
                </button>
              </div>
            </div>
            <div class="bba-set-row is-column">
              <div class="bba-set-text">
                <span>条漫留白</span>
                <small>页与页之间的缝，0 = 完全接缝连成一条；只对条漫生效。</small>
              </div>
              <div class="bba-gap">
                <input
                  type="range"
                  min="0"
                  max="24"
                  step="2"
                  :value="settings.stripGap"
                  aria-label="条漫页间留白"
                  @input="onGapInput"
                />
                <span>{{ settings.stripGap }}px</span>
              </div>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>阅读方向</span><small>只对翻页模式生效：日漫从右往左，国漫从左往右</small></div>
              <div class="bba-seg">
                <button type="button" :class="{ 'is-on': !settings.scrollRtl }" @click="settings.scrollRtl = false">左 → 右</button>
                <button type="button" :class="{ 'is-on': settings.scrollRtl }" @click="settings.scrollRtl = true">右 → 左</button>
              </div>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>阅读器</span><small>深色沉浸式阅读，单击左右或滑动翻页；提示词按需读取侧写</small></div>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>LLM API 渠道（画卷与留声）</h3>
            <div class="bba-set-row is-column">
              <div class="bba-set-text">
                <span>接口来源</span>
                <small>
                  画卷写分镜/tag 与留声写文稿共用；当前生效：{{ stApiSummary }}
                </small>
              </div>
              <div class="bba-stapi-row">
                <SelectMenu
                  :model-value="settings.stApiProfileId"
                  :options="stApiOptions"
                  @update:model-value="chooseStApiProfile"
                />
                <button
                  class="bba-btn"
                  type="button"
                  title="重新读取 ST-API 中的配置列表"
                  @click="refreshStApiProfiles"
                >
                  <Icon name="refresh" :size="14" />
                </button>
              </div>
            </div>
            <div v-if="activeStApiProfile" class="bba-set-row is-column">
              <div class="bba-set-text">
                <span>模型</span>
                <small>留空则跟随 ST-API 里这条配置当前选中的模型</small>
              </div>
              <SelectMenu
                v-if="stApiModelOptions.length > 1"
                :model-value="settings.stApiModel"
                :options="stApiModelOptions"
                @update:model-value="settings.stApiModel = $event"
              />
              <input
                v-else
                v-model="settings.stApiModel"
                class="bba-stapi-input"
                type="text"
                :placeholder="activeStApiProfile.model || '填写模型名'"
              />
            </div>
            <div v-else-if="settings.stApiProfileId" class="bba-set-row">
              <div class="bba-set-text">
                <span>配置未找到</span>
                <small>原选中的 ST-API 配置已删除或未加载，当前自动回落「跟随柏宝绘默认」</small>
              </div>
            </div>
            <div v-else-if="!stApiProfiles.length" class="bba-set-row">
              <div class="bba-set-text">
                <span>未检测到 ST-API 配置</span>
                <small>在 ST-API（API 管理器）里添加渠道后，点右侧刷新按钮即可直接选用</small>
              </div>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>大图</h3>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>信息呈现</span><small>精简：底部一条；隐藏：纯大图；完整：常驻侧栏</small></div>
              <div class="bba-seg">
                <button type="button" :class="{ 'is-on': settings.lightboxMeta === 'compact' }" @click="settings.lightboxMeta = 'compact'">精简</button>
                <button type="button" :class="{ 'is-on': settings.lightboxMeta === 'hidden' }" @click="settings.lightboxMeta = 'hidden'">隐藏</button>
                <button type="button" :class="{ 'is-on': settings.lightboxMeta === 'panel' }" @click="settings.lightboxMeta = 'panel'">完整</button>
              </div>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>入口</h3>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>魔法棒菜单入口</span><small>在输入框左侧的扩展菜单里显示「相册」</small></div>
              <button class="bba-switch" :class="{ 'is-on': settings.entryMenu }" type="button" @click="settings.entryMenu = !settings.entryMenu">
                <span />
              </button>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>更新</h3>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>自动检查更新</span><small>打开相册时在后台静默检查</small></div>
              <button class="bba-switch" :class="{ 'is-on': settings.autoUpdate }" type="button" @click="settings.autoUpdate = !settings.autoUpdate">
                <span />
              </button>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>当前版本</span><small>v{{ versionLabel }} · build {{ buildLabel }}</small></div>
              <div class="bba-set-actions">
                <button class="bba-btn" type="button" :disabled="checking" @click="checkUpdate">
                  <Icon name="refresh" :size="14" /> {{ checking ? '检查中…' : '检查更新' }}
                </button>
                <button class="bba-btn" type="button" :disabled="checking" title="绕过缓存逐个镜像重找，仍不会降级" @click="forceUpdate">
                  强制更新
                </button>
              </div>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>数据</h3>
            <div class="bba-set-row">
              <div class="bba-set-text">
                <span>图片缓存</span>
                <small>直接复用柏宝绘的原图地址与浏览器缓存，相册不另存缩略图</small>
              </div>
              <button class="bba-btn" type="button" @click="rebuild">重新读取</button>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text">
                <span>本地只存收藏与设置</span>
                <small>图片路径、时间、提示词都在柏宝绘那边，打开大图时按需读取</small>
              </div>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>相册图片</span><small>共 {{ album.items.length }} 张 · 收藏 {{ album.favorites.length }} 张</small></div>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>诊断</h3>
            <div class="bba-set-row">
              <div class="bba-set-text">
                <span>设置来自哪里</span>
                <small>{{ settingsSource }}<template v-if="!persistOk"> · 写入可能没生效</template></small>
              </div>
              <button class="bba-btn" type="button" :disabled="diagBusy" @click="copyDiag">
                {{ diagBusy ? '复制中…' : '复制诊断信息' }}
              </button>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text">
                <span>手机上没有控制台</span>
                <small>点「复制诊断信息」后直接粘贴到聊天里发我，包含版本、存储状态、设置快照和最近日志</small>
              </div>
            </div>
          </section>

          <footer class="bba-sheet-foot">
            <span>相册 · 独立脚本，不修改柏宝绘本体</span>
          </footer>
        </div>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.bba-sheet-root {
  position: fixed;
  inset: 0;
  z-index: 100003;
  display: flex;
  justify-content: flex-end;
  align-items: flex-end;
  background: rgba(0, 0, 0, 0.42);
}
/* 根层淡入淡出：之前 v-if 直接挂载，遮罩是一瞬间出现的，看起来就是“闪一下” */
.bba-sheet-enter-active,
.bba-sheet-leave-active {
  transition: opacity 0.22s ease;
}
.bba-sheet-enter-from,
.bba-sheet-leave-to {
  opacity: 0;
}
.bba-sheet {
  width: min(420px, 100%);
  height: 100%;
  display: flex;
  flex-direction: column;
  color: var(--bba-text);
  background: var(--bba-panel-solid);
  border-left: 1px solid var(--bba-panel-border);
  box-shadow: var(--bba-shadow-panel);
  animation: bba-sheet-in 0.34s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
  will-change: transform;
}
@keyframes bba-sheet-in {
  from {
    opacity: 0;
    transform: translateX(30px);
  }
}
.bba-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: max(20px, env(safe-area-inset-top)) 22px 14px;
}
.bba-sheet-head h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: 0.02em;
}
.bba-round {
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 50%;
  color: rgba(var(--bba-ink-rgb), 0.8);
  background: rgba(var(--bba-ink-rgb), 0.07);
  cursor: pointer;
}
.bba-sheet-body {
  flex: 1;
  overflow: auto;
  padding: 4px 22px max(24px, env(safe-area-inset-bottom));
}
.bba-set-group {
  margin-bottom: 22px;
}
.bba-set-group h3 {
  margin: 0 0 8px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: rgba(var(--bba-ink-rgb), 0.36);
}
.bba-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(var(--bba-ink-rgb), 0.055);
}
.bba-set-row.is-column {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
}
.bba-skins {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.bba-skin {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 12px 0 9px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.1);
  border-radius: 10px;
  background: rgba(var(--bba-ink-rgb), 0.04);
  color: rgba(var(--bba-ink-rgb), 0.62);
  font-size: 11.5px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.bba-skin i {
  width: 26px;
  height: 18px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 3px;
  border-radius: 5px;
  background: #17171e;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
}
.bba-skin i b {
  display: block;
  height: 4px;
  border-radius: 2px;
  background: #ffb08f;
}
.bba-skin i b:nth-child(2) {
  width: 58%;
  background: rgba(255, 255, 255, 0.45);
}
.bba-skin i b:nth-child(3) {
  flex: 1;
  background: linear-gradient(90deg, #ff9d7a, #7e8cff);
  opacity: 0.7;
}
.bba-skin[data-preview='magazine'] i {
  background: #f7f1e8;
  border-radius: 6px;
}
.bba-skin[data-preview='magazine'] i b {
  border-radius: 3px;
  background: #c99a72;
}
.bba-skin[data-preview='magazine'] i b:nth-child(1) {
  height: 7px;
  background: #e0b792;
}
.bba-skin[data-preview='magazine'] i b:nth-child(2) {
  width: 100%;
  background: rgba(201, 154, 114, 0.5);
}
.bba-skin[data-preview='magazine'] i b:nth-child(3) {
  background: linear-gradient(90deg, #d9b596, #e8d3bd);
}
.bba-skin[data-preview='sheet'] i {
  background: #101014;
  border-radius: 2px;
  padding: 2px;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(2, 1fr);
  gap: 1px;
}
.bba-skin[data-preview='sheet'] i b {
  height: auto;
  border-radius: 0;
  background: #8f8f98;
}
.bba-skin[data-preview='sheet'] i b:nth-child(1) {
  display: block;
}
.bba-skin[data-preview='sheet'] i b:nth-child(2) {
  width: auto;
  background: #6d6d76;
}
.bba-skin[data-preview='sheet'] i b:nth-child(3) {
  background: #b9b9c2;
}
.bba-skin.is-on {
  color: var(--bba-text-strong);
  border-color: var(--bba-accent-line);
  background: var(--bba-accent-soft);
}
.bba-skin:hover {
  border-color: rgba(var(--bba-ink-rgb), 0.2);
}
.bba-set-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bba-set-text span {
  font-size: 13px;
  color: rgba(var(--bba-ink-rgb), 0.88);
}
.bba-set-text small {
  font-size: 10.5px;
  color: rgba(var(--bba-ink-rgb), 0.36);
  line-height: 1.5;
}
.bba-layouts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.bba-layout {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.1);
  border-radius: 10px;
  background: rgba(var(--bba-ink-rgb), 0.035);
  color: var(--bba-text);
  text-align: left;
  cursor: pointer;
}
.bba-layout:hover {
  border-color: rgba(var(--bba-ink-rgb), 0.2);
}
.bba-layout.is-on {
  border-color: var(--bba-accent-line);
  background: var(--bba-accent-soft);
}
.bba-layout-preview {
  width: 34px;
  height: 40px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 4px;
  border-radius: 5px;
  background: #17171e;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
}
.bba-layout-preview b {
  display: block;
  border-radius: 2px;
  background: #ffb08f;
}
.bba-layout-preview.is-shelf b:nth-child(1) {
  height: 10px;
  background: linear-gradient(90deg, #ff9d7a, #7e8cff);
}
.bba-layout-preview.is-shelf b:nth-child(2),
.bba-layout-preview.is-shelf b:nth-child(3) {
  flex: 1;
  background: rgba(255, 255, 255, 0.32);
}
.bba-layout-preview.is-gallery {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
}
.bba-layout-preview.is-gallery b {
  aspect-ratio: 3 / 4;
  background: linear-gradient(140deg, #ffb08f, #7e8cff);
  opacity: 0.9;
}
/* 阅读方式预览：单页 = 一整块竖版；条漫 = 三条横条叠起来 */
.bba-layout-preview.is-page b {
  flex: 1;
  background: linear-gradient(160deg, #ffb08f, #7e8cff);
}
.bba-layout-preview.is-strip b {
  flex: 1;
  background: linear-gradient(90deg, #ffb08f, #7e8cff);
  opacity: 0.9;
}
.bba-layout-preview.is-strip b:nth-child(2) {
  opacity: 0.68;
}
.bba-layout-preview.is-strip b:nth-child(3) {
  opacity: 0.46;
}
.bba-layout span {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bba-layout strong {
  font-size: 11.5px;
  font-weight: 600;
}
.bba-layout small {
  font-size: 9px;
  color: var(--bba-dim);
  line-height: 1.4;
}
/* 条漫页间留白滑块：跟着明暗走，滑轨用墨色、滑块用强调色 */
.bba-gap {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
}
.bba-gap input[type='range'] {
  flex: 1;
  min-width: 0;
  height: 20px;
  margin: 0;
  padding: 0;
  background: transparent;
  appearance: none;
  -webkit-appearance: none;
  cursor: pointer;
}
.bba-gap input[type='range']::-webkit-slider-runnable-track {
  height: 3px;
  border-radius: 2px;
  background: rgba(var(--bba-ink-rgb), 0.16);
}
.bba-gap input[type='range']::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5.5px;
  border: 0;
  border-radius: 50%;
  background: var(--bba-accent);
  box-shadow: 0 1px 5px rgba(0, 0, 0, 0.28);
}
.bba-gap input[type='range']::-moz-range-track {
  height: 3px;
  border-radius: 2px;
  background: rgba(var(--bba-ink-rgb), 0.16);
}
.bba-gap input[type='range']::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 50%;
  background: var(--bba-accent);
}
.bba-gap > span {
  min-width: 38px;
  text-align: right;
  font-size: 10.5px;
  color: var(--bba-dim);
  font-variant-numeric: tabular-nums;
}
.bba-seg {
  display: inline-flex;
  padding: 3px;
  gap: 2px;
  border-radius: 11px;
  background: rgba(var(--bba-ink-rgb), 0.06);
  flex: none;
}
.bba-seg button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: rgba(var(--bba-ink-rgb), 0.5);
  font-size: 11px;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}
.bba-seg button.is-on {
  background: rgba(var(--bba-ink-rgb), 0.13);
  color: var(--bba-text-strong);
}
.bba-switch {
  position: relative;
  width: 42px;
  height: 24px;
  flex: none;
  border: 0;
  border-radius: 20px;
  background: rgba(var(--bba-ink-rgb), 0.12);
  cursor: pointer;
  transition: background 0.24s ease;
}
.bba-switch span {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.26s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
}
.bba-switch.is-on {
  background: var(--bba-accent);
}
.bba-switch.is-on span {
  transform: translateX(18px);
}
.bba-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.12);
  border-radius: 10px;
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: rgba(var(--bba-ink-rgb), 0.82);
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.bba-btn:hover {
  background: rgba(var(--bba-ink-rgb), 0.1);
}
.bba-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.bba-stapi-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.bba-stapi-row > :first-child {
  flex: 1;
  min-width: 0;
}
.bba-stapi-input {
  width: 100%;
  box-sizing: border-box;
  height: 36px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid rgba(var(--bba-ink-rgb), 0.14);
  background: rgba(var(--bba-ink-rgb), 0.05);
  color: rgba(var(--bba-ink-rgb), 0.9);
  font: inherit;
  font-size: 12px;
  outline: none;
}
.bba-stapi-input:focus {
  border-color: var(--bba-accent, #ff9d7a);
}
.bba-set-actions {
  display: flex;
  gap: 6px;
}
.bba-sheet-foot {
  padding-top: 8px;
  font-size: 10.5px;
  color: rgba(var(--bba-ink-rgb), 0.26);
  letter-spacing: 0.04em;
}
@media (max-width: 640px) {
  .bba-layouts {
    grid-template-columns: 1fr;
  }
  .bba-sheet {
    width: 100%;
    height: min(82vh, 760px);
    border-left: 0;
    border-top: 1px solid var(--bba-panel-border);
    border-radius: 20px 20px 0 0;
    animation: bba-sheet-up 0.34s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
  }
  @keyframes bba-sheet-up {
    from {
      opacity: 0;
      transform: translateY(28px);
    }
  }
}
</style>
