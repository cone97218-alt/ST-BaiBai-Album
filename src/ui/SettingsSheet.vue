<script setup lang="ts">
import { computed, ref } from 'vue';
import { BUILD_HASH, VERSION } from '@/core/build';
import { thumbsClear, thumbsCount } from '@/core/db';
import { settings } from '@/core/settings';
import { releaseThumbs } from '@/core/thumbs';
import { checkForUpdate } from '@/core/update';
import { album, refreshAlbum } from '@/state/album';
import { showToast } from './uiState';
import Icon from './Icon.vue';

defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const checking = ref(false);
const cacheCount = ref<number | null>(null);

void thumbsCount().then((n) => (cacheCount.value = n));

const buildLabel = computed(() => (BUILD_HASH === '__ALBUM_BUILD_HASH__' ? 'dev' : BUILD_HASH));
const versionLabel = computed(() => (VERSION === '__ALBUM_VERSION__' ? '0.1.0-dev' : VERSION));

async function checkUpdate(): Promise<void> {
  if (checking.value) return;
  checking.value = true;
  const result = await checkForUpdate();
  checking.value = false;
  showToast(result.message, result.updated ? 'success' : result.checked ? 'info' : 'warning');
}

async function clearThumbs(): Promise<void> {
  await thumbsClear();
  releaseThumbs();
  cacheCount.value = 0;
  showToast('缩略图缓存已清空', 'success');
}

async function rebuild(): Promise<void> {
  releaseThumbs();
  await thumbsClear();
  cacheCount.value = 0;
  await refreshAlbum(true);
  showToast('正在重建相册索引', 'info');
}

function formatCount(n: number | null): string {
  if (n == null) return '—';
  if (n < 1024) return `${n} 项`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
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
              <div class="bba-set-text"><span>布局</span><small>方格更像相册，瀑布保留原比例</small></div>
              <div class="bba-seg">
                <button type="button" :class="{ 'is-on': settings.layout === 'grid' }" @click="settings.layout = 'grid'">
                  <Icon name="grid" :size="14" /> 方格
                </button>
                <button type="button" :class="{ 'is-on': settings.layout === 'masonry' }" @click="settings.layout = 'masonry'">
                  <Icon name="masonry" :size="14" /> 瀑布
                </button>
              </div>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>时间轴</span><small>按月份分组，像翻相册一样</small></div>
              <button class="bba-switch" :class="{ 'is-on': settings.timeline }" type="button" @click="settings.timeline = !settings.timeline">
                <span />
              </button>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>动效</span><small>关闭后更省电，也更克制</small></div>
              <button class="bba-switch" :class="{ 'is-on': settings.motion }" type="button" @click="settings.motion = !settings.motion">
                <span />
              </button>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>缩略图宽度</span><small>越大越清晰，占用也越多</small></div>
              <div class="bba-seg">
                <button v-for="w in [320, 480, 640]" :key="w" type="button" :class="{ 'is-on': settings.thumbWidth === w }" @click="settings.thumbWidth = w">
                  {{ w }}
                </button>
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
              <button class="bba-btn" type="button" :disabled="checking" @click="checkUpdate">
                <Icon name="refresh" :size="14" /> {{ checking ? '检查中…' : '检查更新' }}
              </button>
            </div>
          </section>

          <section class="bba-set-group">
            <h3>数据</h3>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>缩略图缓存</span><small>{{ formatCount(cacheCount) }} · 存在本机 IndexedDB</small></div>
              <div class="bba-set-actions">
                <button class="bba-btn" type="button" @click="clearThumbs">清空</button>
                <button class="bba-btn" type="button" @click="rebuild">重建索引</button>
              </div>
            </div>
            <div class="bba-set-row">
              <div class="bba-set-text"><span>相册图片</span><small>共 {{ album.items.length }} 张 · 收藏 {{ album.favorites.length }} 张</small></div>
            </div>
          </section>

          <footer class="bba-sheet-foot">
            <span>柏宝绘相册 · 独立脚本，不修改插件本体</span>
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
  background: rgba(4, 4, 7, 0.5);
  backdrop-filter: blur(4px);
}
.bba-sheet {
  width: min(420px, 100%);
  height: 100%;
  display: flex;
  flex-direction: column;
  color: #f4f2ef;
  background: rgba(18, 18, 24, 0.96);
  border-left: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: -30px 0 80px -30px rgba(0, 0, 0, 0.8);
  animation: bba-sheet-in 0.34s var(--bba-ease, cubic-bezier(0.22, 1, 0.36, 1));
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
  color: rgba(255, 255, 255, 0.8);
  background: rgba(255, 255, 255, 0.07);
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
  color: rgba(255, 255, 255, 0.36);
}
.bba-set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 0;
  border-bottom: 1px solid rgba(255, 255, 255, 0.055);
}
.bba-set-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bba-set-text span {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.88);
}
.bba-set-text small {
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.36);
  line-height: 1.5;
}
.bba-seg {
  display: inline-flex;
  padding: 3px;
  gap: 2px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.06);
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
  color: rgba(255, 255, 255, 0.5);
  font-size: 11px;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}
.bba-seg button.is-on {
  background: rgba(255, 255, 255, 0.13);
  color: #fff;
}
.bba-switch {
  position: relative;
  width: 42px;
  height: 24px;
  flex: none;
  border: 0;
  border-radius: 20px;
  background: rgba(255, 255, 255, 0.12);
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
  background: #ff9d7a;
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
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(255, 255, 255, 0.82);
  font-size: 11.5px;
  cursor: pointer;
  white-space: nowrap;
}
.bba-btn:hover {
  background: rgba(255, 255, 255, 0.1);
}
.bba-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.bba-set-actions {
  display: flex;
  gap: 6px;
}
.bba-sheet-foot {
  padding-top: 8px;
  font-size: 10.5px;
  color: rgba(255, 255, 255, 0.26);
  letter-spacing: 0.04em;
}
@media (max-width: 640px) {
  .bba-sheet {
    width: 100%;
    border-left: 0;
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
