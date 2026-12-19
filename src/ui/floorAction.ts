import { getSTContext, hostDocument, hostWindow } from '@/core/env';
import { getFloorTask, onFloorTasksChange, type ScrollFloorTask } from '@/state/scroll';
import { promptFloor } from './uiState';

/**
 * 楼层「画卷」按钮：
 * 只放在 AI 剧情楼的 .extraMesButtons 里，和百宝汇的调色板按钮并排。
 * 点击后打开画卷确认面板（如果本楼正在生成，点开可直接看到进度与阶段）。
 */

const BUTTON_CLASS = 'bba-scroll-action';

function isAiStory(floor: number): boolean {
  const message = getSTContext()?.chat?.[floor];
  if (!message || typeof message.mes !== 'string' || !message.mes.trim()) return false;
  // 与柏宝绘同一个判据：隐藏的普通楼仍是剧情楼；带 extra.type 的 ST 系统楼不算。
  return !message.is_user && !(message.is_system && typeof message.extra?.type === 'string');
}

function applyButtonState(button: HTMLElement, task: ScrollFloorTask | null): void {
  const running = Boolean(task?.running);
  const failed = !running && Boolean(task?.error);
  const nextRunning = running ? '1' : '';
  const nextStage = running ? task!.stage : failed ? 'error' : '';
  const nextTitle = running
    ? `画卷生成中：${task!.phase || '正在处理…'}（点开查看）`
    : failed
      ? `上次生成失败：${task!.error}（点开查看）`
      : '画卷：把这一楼画成一话';
  // 未变化时直接跳过 DOM 写入，避免频繁重绘和样式重算。
  if (
    button.dataset.running === nextRunning &&
    button.dataset.stage === nextStage &&
    button.title === nextTitle
  ) {
    return;
  }
  button.dataset.running = nextRunning;
  button.dataset.stage = nextStage;
  button.title = nextTitle;
  button.classList.toggle('fa-stamp', !running);
  button.classList.toggle('fa-spinner', running);
  button.classList.toggle('fa-spin', running);
}

function applyAllButtons(): void {
  for (const button of hostDocument.querySelectorAll<HTMLElement>(`.${BUTTON_CLASS}`)) {
    const floor = Number(button.dataset.floor);
    applyButtonState(button, Number.isInteger(floor) ? getFloorTask(floor) : null);
  }
}

function createButton(floor: number): HTMLDivElement {
  const button = hostDocument.createElement('div');
  // 和酒馆原生按钮一样用 Font Awesome，避免自绘 SVG 和宿主图标风格不一致。
  button.className = `mes_button fa-solid fa-stamp ${BUTTON_CLASS}`;
  button.setAttribute('role', 'button');
  button.setAttribute('tabindex', '0');
  button.dataset.floor = String(floor);
  applyButtonState(button, getFloorTask(floor));

  const activate = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    promptFloor(floor);
  };
  button.addEventListener('click', activate);
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') activate(event);
  });
  return button;
}

function sync(): void {
  const chat = getSTContext()?.chat;
  if (!Array.isArray(chat)) return;
  const seen = new Set<number>();
  // 隐藏楼（/hide）可能不在 #chat 里面，或没有 .extraMesButtons；两种都兜一下（与 voice 对齐）
  const list = hostDocument.querySelectorAll<HTMLElement>('#chat .mes, .mes[is_system="true"], .mes.is_system');
  for (const mesEl of list) {
    const mesidAttr = mesEl.getAttribute('mesid');
    if (mesidAttr === null || mesidAttr.trim() === '') continue;
    const floor = Number(mesidAttr);
    if (!Number.isInteger(floor) || floor < 0 || seen.has(floor)) continue;
    seen.add(floor);
    const wanted = isAiStory(floor);
    const existing = mesEl.querySelector<HTMLElement>(`.${BUTTON_CLASS}`);
    if (!wanted) {
      if (existing && existing.dataset.running !== '1') existing.remove();
      continue;
    }
    const isHiddenFloor =
      mesEl.getAttribute('is_system') === 'true' ||
      mesEl.classList.contains('is_system') ||
      chat[floor]?.is_system === true;
    const extra = mesEl.querySelector('.extraMesButtons');
    const visibleBar = mesEl.querySelector('.mes_buttons');
    // 普通楼固定只挂 .extraMesButtons（与 voice / 柏宝绘一致）；隐藏楼优先挂 .mes_buttons（否则 .extraMesButtons 默认被酒馆隐藏）
    const desiredHolder = isHiddenFloor ? visibleBar || extra : extra;
    if (!desiredHolder) continue;
    if (!existing) {
      desiredHolder.appendChild(createButton(floor));
    } else {
      if (existing.parentElement !== desiredHolder) desiredHolder.appendChild(existing);
      applyButtonState(existing, getFloorTask(floor));
    }
  }
}

export function bindScrollFloorButtons(): () => void {
  let observer: MutationObserver | null = null;
  let retry: ReturnType<typeof setInterval> | null = null;
  let stopTaskSub: (() => void) | null = null;
  let syncRaf: number | null = null;

  const scheduleSync = (): void => {
    if (syncRaf !== null) return;
    syncRaf = hostWindow.requestAnimationFrame(() => {
      syncRaf = null;
      sync();
    });
  };

  const attach = (): boolean => {
    const chat = hostDocument.getElementById('chat');
    if (!chat) return false;
    observer = new hostWindow.MutationObserver(() => scheduleSync());
    observer.observe(chat, { childList: true, subtree: true });
    sync();
    return true;
  };

  if (!attach()) {
    let tries = 0;
    retry = setInterval(() => {
      if (attach() || ++tries > 40) {
        if (retry) clearInterval(retry);
        retry = null;
      }
    }, 500);
  }

  stopTaskSub = onFloorTasksChange(() => applyAllButtons());
  applyAllButtons();

  return () => {
    observer?.disconnect();
    observer = null;
    if (syncRaf !== null) {
      hostWindow.cancelAnimationFrame(syncRaf);
      syncRaf = null;
    }
    if (retry) clearInterval(retry);
    retry = null;
    stopTaskSub?.();
    stopTaskSub = null;
    for (const button of hostDocument.querySelectorAll(`.${BUTTON_CLASS}`)) button.remove();
  };
}
