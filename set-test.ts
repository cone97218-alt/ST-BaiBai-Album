import { loadSettings, settings } from '@/core/settings';

const out = document.getElementById('out')!;
const phase = new URLSearchParams(location.search).get('phase') || 'read';

async function main() {
  await loadSettings();
  if (phase === 'save') {
    settings.voiceBgCount = 9;
    settings.voiceBgWidth = 1024;
    settings.voiceBgHeight = 1024;
    settings.voiceBgNote = '测试备注';
    await new Promise(r => setTimeout(r, 900));
    out.textContent = 'SAVED ' + JSON.stringify({
      count: settings.voiceBgCount,
      w: settings.voiceBgWidth,
      h: settings.voiceBgHeight,
      note: settings.voiceBgNote,
    });
    return;
  }
  out.textContent = 'READ ' + JSON.stringify({
    count: settings.voiceBgCount,
    w: settings.voiceBgWidth,
    h: settings.voiceBgHeight,
    note: settings.voiceBgNote,
  });
}
void main();
