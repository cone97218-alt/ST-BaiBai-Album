import { watchEffect } from 'vue';
import { getSTContext, hostDocument, hostWindow } from '@/core/env';
import { scrollGen } from '@/state/scroll';
import { openScroll } from './uiState';

/**
 * 楼层「画卷」按钮：
 * 只放在 AI 剧情楼的 .extraMesButtons 里，和百宝汇的调色板按钮并排。
 * 点击后打开画卷确认面板，不直接开画；生图花钱，先让用户确认。
 */

const BUTTON_CLASS = 'bba-scroll-action';
const STYLE_ID = 'bba-scroll-action-style';
const ICON = `
<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
  stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M7 3h10v4H7z" />
  <path d="M5 7h14v14H5z" />
  <path d="M9 12h6" />
  <path d="M9 16h4" />
</svg>`;

function ensureStyle(): void {
  if (hostDocument.getElementById(STYLE_ID)) return;
  const style = hostDocument.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .${BUTTON_CLASS} { display: inline-flex; align-items: center; justify-content: center; }
    .${BUTTON_CLASS} svg { width: 14px; height: 14px; display: block; }
    .${BUTTON_CLASS}[data-running="1"] svg { animation: bba-seal-pulse 1s ease-in-out infinite; }
    @keyframes bba-seal-pulse { 50% { opacity: .35; transform: scale(.92); } }
  `;
  hostDocument.head.appendChild(style);
}

function isAiStory(floor: number): boolean {
  const message = getSTContext()?.chat?.[floor];
  if (!message || typeof message.mes !== 'string' || !message.mes.trim()) return false;
  // 与柏宝绘同一个判据：隐藏的普通楼仍是剧情楼；带 extra.type 的 ST 系统楼不算。
  return !message.is_user && !(message.is_system && typeof message.extra?.type === 'string');
}

function createButton(floor: number): HTMLDivElement {
  const button = hostDocument.createElement('div');
  button.className = `mes_button ${BUTTON_CLASS}`;
  button.title = '画卷：把这一楼画成一话';
  button.setAttribute('role', 'button');
  button.setAttribute('tabindex', '0');
  button.dataset.floor = String(floor);
  button.innerHTML = ICON;

  const activate = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    if (scrollGen.running) return;
    openScroll(floor);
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
  for (const mesEl of hostDocument.querySelectorAll<HTMLElement>('#chat .mes')) {
    const extra = mesEl.querySelector('.extraMesButtons');
    if (!extra) continue;
    const floor = Number(mesEl.getAttribute('mesid'));
    const wanted = Number.isInteger(floor) && isAiStory(floor);
    const existing = extra.querySelector<HTMLElement>(`.${BUTTON_CLASS}`);
    if (wanted && !existing) extra.appendChild(createButton(floor));
    else if (!wanted && existing && existing.dataset.running !== '1') existing.remove();
  }
}

export function bindScrollFloorButtons(): () => void {
  ensureStyle();
  let observer: MutationObserver | null = null;
  let retry: ReturnType<typeof setInterval> | null = null;
  let stopWatch: (() => void) | null = null;

  const attach = (): boolean => {
    const chat = hostDocument.getElementById('chat');
    if (!chat) return false;
    observer = new hostWindow.MutationObserver(() => sync());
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

  stopWatch = watchEffect(() => {
    const running = scrollGen.running ? '1' : '';
    for (const button of hostDocument.querySelectorAll<HTMLElement>(`.${BUTTON_CLASS}`)) {
      button.dataset.running = running;
      button.title = running ? '画卷正在生成…' : '画卷：把这一楼画成一话';
    }
  });

  return () => {
    observer?.disconnect();
    observer = null;
    if (retry) clearInterval(retry);
    retry = null;
    stopWatch?.();
    stopWatch = null;
    for (const button of hostDocument.querySelectorAll(`.${BUTTON_CLASS}`)) button.remove();
    hostDocument.getElementById(STYLE_ID)?.remove();
  };
}
